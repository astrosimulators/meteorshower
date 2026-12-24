/* SPDX-License-Identifier: AGPL-3.0-only */

#include "swe.h"
#include "algos/photometry.h"
#include "prototype.h"
#include "skycolor.h"

// Float64 records from MeteorSimulation. Both endpoints are topocentric km.
typedef struct {
    double position[3], flux, lux, color[3], exposure_start[3], interval;
    double incident_color[3], has_wing, vacuum[3];
    // Returned to the overlay in this same frame, including off-screen wings.
    double contrast, gain, chroma;
} meteor_light_record_t;

typedef struct meteor_light {
    double direction[3];
    double magnitude, sky_lux, inverse_time2;
    double color[3];
    double exposure_start[3];
    meteor_light_record_t *record;
} meteor_light_t;

static meteor_light_t *lights;
static int light_capacity;
static int light_count;
static meteor_illumination_t illumination;

static void add_light(meteor_light_record_t *record)
{
    record->contrast = record->gain = record->chroma = 0;
    const double lux = record->lux;
    meteor_light_t *light = &lights[light_count];
    vec3_normalize(record->position, light->direction);
    if (light->direction[2] < core->observer->limb.geometric_z) return;
    // Exclude the head's own contribution from its contrast response.
    light->sky_lux = meteor_illumination_add(&illumination, light->direction, record->position,
                                            lux, record->incident_color, record->vacuum);
    light_count++;
    light->record = record;
    if (record->flux <= 0.0) return;
    const double dt = record->interval;
    light->inverse_time2 = dt > 0 ? 1 / (dt * dt) : 0;
    light->magnitude = -2.5 * log10(record->flux);
    vec3_copy(record->color, light->color);
    vec3_normalize(record->exposure_start, light->exposure_start);
}

EMSCRIPTEN_KEEPALIVE
int prototype_set_meteor_lights(meteor_light_record_t *records, int count)
{
    if (count > light_capacity) {
        int capacity = (int)fmax(count, fmax(128, light_capacity * 2));
        meteor_light_t *heads = realloc(lights, capacity * sizeof(*heads));
        if (!heads) return 0;
        lights = heads;
        light_capacity = capacity;
    }
    light_count = 0;
    meteor_illumination_begin(&illumination, core->observer->hm * .001);
    for (int i = 0; i < count; i++) add_light(&records[i]);
    meteor_illumination_finish(&illumination);
    return 1;
}

const meteor_illumination_t *prototype_meteor_illumination(void)
{
    return &illumination;
}

double prototype_background_contrast(void)
{
    return skycolor_transient_contrast(light_luminance(illumination.horizontal), 0);
}

static void head_motion(const painter_t *painter, const meteor_light_t *light,
                        const double pos[2], double radius, float motion[2])
{
    motion[0] = motion[1] = 0;
    // Project both endpoints in the current view, even across a viewport edge.
    // Camera motion must not contribute to the exposure.
    double view[3], win[3];
    convert_frame(painter->obs, FRAME_OBSERVED_GEOM, FRAME_VIEW, true,
                  light->exposure_start, view);
    if (!project_to_win(painter->proj, view, win)) return;
    motion[0] = (pos[0] - win[0]) / radius;
    motion[1] = (pos[1] - win[1]) / radius;
}

static int render_meteor_heads(obj_t *obj, const painter_t *painter_)
{
    painter_t painter = *painter_;
    painter.flags |= PAINTER_STELLAR_PSF;
    point_t points[512];
    float motion[ARRAY_SIZE(points)][2];
    painter.point_motion = motion;
    int count = 0;
    for (int i = 0; i < light_count; i++) {
        const meteor_light_t *light = &lights[i];
        meteor_light_record_t *record = light->record;
        record->contrast = skycolor_transient_contrast(light_luminance(illumination.horizontal), light->sky_lux);
        if (record->flux <= 0) continue;
        double pos[2], rgb[3], observed[3];
        convert_frame(painter.obs, FRAME_OBSERVED_GEOM, FRAME_OBSERVED, true,
                      light->direction, observed);
        const bool in_view = painter_project(&painter, FRAME_OBSERVED, observed, true, true, pos);
        if (!in_view && !record->has_wing) continue;
        // The flight integral already included range and atmospheric loss.
        const double speed2 = vec3_dist2(light->direction, light->exposure_start)
                            * light->inverse_time2;
        const double display_mag = core_point_response(light->magnitude, observed, speed2,
                                                        &record->chroma, &record->gain);
        if (!in_view) continue;
        double size = core_stellar_radius(display_mag);
        if (!size) continue;

        vec3_copy(light->color, rgb);
        skycolor_tint(rgb, record->chroma);
        head_motion(&painter, light, pos, size, motion[count]);
        // The path renderer already exposes the traversed line. Reserve
        // only its local peak for the point at the leading end. A box
        // exposure of length L adds L²/12 to the axial PSF variance.
        // Approximate the resolved core by sigma = 0.23 point radii.
        // Ease out the correction below the two CSS pixel sampling
        // scale. The adjusted area stays monotone at fixed displacement.
        const double travel2 = motion[count][0] * motion[count][0]
                             + motion[count][1] * motion[count][1];
        const double peak = 1 / sqrt(1 + travel2 / (12 * 0.23 * 0.23));
        const double resolved = size * size / (size * size + 2.0 * 2.0);
        size *= sqrt(1.0 - resolved * (1.0 - peak));
        points[count++] = (point_t) {
            .pos = {pos[0], pos[1]}, .size = size,
            .color = {rgb[0] * 255, rgb[1] * 255, rgb[2] * 255, record->contrast * 255},
        };
        if (count == ARRAY_SIZE(points)) {
            paint_2d_points(&painter, count, points);
            count = 0;
        }
    }
    if (count) paint_2d_points(&painter, count, points);
    return 0;
}

static obj_klass_t meteor_light_klass = {
    .id = "prototype_meteor_light",
    .size = sizeof(obj_t),
    .flags = OBJ_MODULE,
    .render = render_meteor_heads,
    .render_order = 21,
};
OBJ_REGISTER(meteor_light_klass)

/* Rotate an already refracted direction into the camera and project it. */
static int project_observed(const double dir[3], double out[2])
{
    static projection_t proj;
    static double fov;
    double view[3], clip[4];
    // Many samples share a lens, even while the camera is rotating.
    if (core->fov != fov ||
        core->win_size[0] != proj.window_size[0] ||
        core->win_size[1] != proj.window_size[1]) {
        core_get_proj(&proj);
        fov = core->fov;
    }
    convert_frame(core->observer, FRAME_OBSERVED, FRAME_VIEW, true, dir, view);
    if (!project_to_clip(&proj, view, clip) || clip[3] <= 0.0) return 0;
    out[0] = (1.0 + clip[0] / clip[3]) * proj.window_size[0] / 2.0;
    out[1] = (1.0 - clip[1] / clip[3]) * proj.window_size[1] / 2.0;
    return isfinite(out[0]) && isfinite(out[1]);
}

static int refract_meteor(double x, double y, double z, double out[3])
{
    double dir[3] = {x, y, z};
    if (!vec3_norm2(dir)) return 0;
    vec3_normalize(dir, dir);
    convert_frame(core->observer, FRAME_OBSERVED_GEOM, FRAME_OBSERVED, true, dir, out);
    return 1;
}

// Tabulate the local change in display magnitude on a zenith-centred
// stereographic disk. Pad outside the horizon for bilinear filtering.
// Use apparent directions so the screen, cached trains and point samples
// all see the same background after refraction.
EMSCRIPTEN_KEEPALIVE
void prototype_visibility_sky(float *out, int side, double cx, double cy, double radius)
{
    for (int row = 0; row < side; row++) {
        const double y = cy + radius * (2.0 * row / (side - 1) - 1.0);
        for (int col = 0; col < side; col++) {
            const double x = cx + radius * (2.0 * col / (side - 1) - 1.0);
            const double r2 = x * x + y * y;
            const double limb = core->observer->limb.apparent_z;
            const double z = fmax(limb, (1 - r2) / (1 + r2));
            const double scale = r2 > 0 ? sqrt((1 - z * z) / r2) : 0;
            double dir[3] = {x * scale, y * scale, z};
            out[row * side + col] = core_stellar_display_mag(0, dir, 0, NULL);
        }
    }
}

// The field integral uses the same immutable panorama as this camera sample.
// Keep the native pointer on this side of the WebAssembly boundary.
static const terrain_mask_t *field_foreground;

static uint64_t visibility_sky_revision(const observer_t *obs)
{
    // At a running clock the sky moves only ~0.004 degrees per second.
    // Avoid resampling the whole hemisphere at animation frequency.
    static uint64_t revision, location;
    static int bortle;
    static double tt;
    const terrain_mask_t *current = prototype_foreground();
    if (!revision || current != field_foreground || location != obs->hash_partial || bortle != core->bortle_index ||
        fabs(tt - obs->tt) >= 1.0 / 86400 || (!core->time_speed && tt != obs->tt)) {
        tt = obs->tt;
        field_foreground = current;
        location = obs->hash_partial;
        bortle = core->bortle_index;
        revision++;
    }
    return revision;
}

EMSCRIPTEN_KEEPALIVE
int prototype_field_blocked(double azimuth, double up)
{
    return terrain_blocked(field_foreground, core->observer->limb.apparent_z, azimuth, up);
}

EMSCRIPTEN_KEEPALIVE
int prototype_meteor_camera(double out[17])
{
    const observer_t *obs = core->observer;
    projection_t projection;
    core_get_proj(&projection);
    for (int col = 0; col < 3; col++)
        for (int row = 0; row < 3; row++)
            out[col * 3 + row] = obs->ro2v[col][row];
    out[9] = projection.mat[0][0];
    out[10] = projection.mat[1][1];
    out[11] = refraction_scale(obs->refa, obs->refb);
    out[12] = core_stellar_revision();
    out[13] = visibility_sky_revision(obs);
    out[14] = obs->limb.apparent_z;
    out[15] = prototype_background_contrast();
    out[16] = field_foreground != NULL;
    return 1;
}

EMSCRIPTEN_KEEPALIVE
double prototype_horizon_height(void)
{
    return core->observer->limb.geometric_z;
}

EMSCRIPTEN_KEEPALIVE
int prototype_project(double x, double y, double z, double out[2])
{
    double dir[3];
    return refract_meteor(x, y, z, dir) &&
           dir[2] >= core->observer->limb.apparent_z && project_observed(dir, out);
}

static double scintillation_time;
static bool scintillation_enabled;

enum { SCINTILLATION_PHASES = 997, SCINTILLATION_SPEEDS = 29, SCINTILLATION_WAVES = 5 };
typedef struct {
    double sine[SCINTILLATION_WAVES], cosine[SCINTILLATION_WAVES];
} wave_components_t;

static const double wave_frequency[] = {17.3, 29.9, 43.2, 6.8, 21.3};
static const double phase_multiplier[] = {1.0, -0.73, 0.41, 1.41, 1.0};
static wave_components_t catalog_waves[SCINTILLATION_PHASES];
static bool catalog_waves_ready[SCINTILLATION_PHASES];
static wave_components_t frame_waves[SCINTILLATION_SPEEDS];
static bool frame_waves_ready[SCINTILLATION_SPEEDS];

EMSCRIPTEN_KEEPALIVE
void prototype_set_scintillation(double time, bool enabled)
{
    if (time != scintillation_time)
        memset(frame_waves_ready, 0, sizeof(frame_waves_ready));
    scintillation_time = time;
    scintillation_enabled = enabled;
}

double prototype_spike_time(void)
{
    // Keep uniform precision independent of the length of the session.
    return scintillation_enabled ? fmod(scintillation_time, 64.0) : -1.0;
}

static void scintillation_waves(unsigned int catalog_id, double waves[SCINTILLATION_WAVES])
{
    const int phase_index = catalog_id % SCINTILLATION_PHASES;
    const int speed_index = catalog_id % SCINTILLATION_SPEEDS;
    const double phase = phase_index * 2.39996323;
    const double time = scintillation_time * (0.85 + speed_index * 0.019);
    wave_components_t *stationary = &catalog_waves[phase_index];
    wave_components_t *moving = &frame_waves[speed_index];
    if (!catalog_waves_ready[phase_index]) {
        for (int i = 0; i < SCINTILLATION_WAVES; i++) {
            stationary->sine[i] = sin(phase_multiplier[i] * phase);
            stationary->cosine[i] = cos(phase_multiplier[i] * phase);
        }
        catalog_waves_ready[phase_index] = true;
    }
    if (!frame_waves_ready[speed_index]) {
        for (int i = 0; i < SCINTILLATION_WAVES; i++) {
            moving->sine[i] = sin(wave_frequency[i] * time);
            moving->cosine[i] = cos(wave_frequency[i] * time);
        }
        frame_waves_ready[speed_index] = true;
    }
    // sin(a + b), with the time-dependent part shared by stars with the same rate.
    for (int i = 0; i < SCINTILLATION_WAVES; i++)
        waves[i] = moving->sine[i] * stationary->cosine[i] + moving->cosine[i] * stationary->sine[i];
}

double prototype_star_scintillation(double airmass, double magnitude,
                                   unsigned int catalog_id, double color[3])
{
    if (!scintillation_enabled || airmass <= 0 || magnitude >= 4.4) return 0.0;
    double waves[SCINTILLATION_WAVES];
    scintillation_waves(catalog_id, waves);
    // Airmass controls the strength; the spectrum and amplitudes are
    // representative display settings for unaided, unresolved point sources.
    const double altitude_gain = smoothstep(1.0, 4.6, airmass);
    const double brightness_gain = smoothstep(4.4, 1.2, magnitude);
    // Keep mid-altitude twinkle subtle. The extra intensity modulation
    // fades into the same near-horizon limit without affecting color.
    const double mid = smoothstep(1.0, 2.0, airmass);
    const double amplitude = brightness_gain * mix(0.047 + 0.078 * mid, 0.73, altitude_gain);
    const double ripple = 0.48 * waves[0] + 0.27 * waves[1] + 0.16 * waves[2] + 0.09 * waves[3];
    const double chroma = brightness_gain * mix(0.047, 0.73, altitude_gain)
                        * altitude_gain * 0.63 * waves[4];
    color[0] *= 1.0 - fmax(0.0, chroma);
    color[1] *= 1.0 - 0.22 * fabs(chroma);
    color[2] *= 1.0 + fmin(0.0, chroma);
    // Preserve mean squared display amplitude as the air mass rises. Each
    // sinusoid has variance 1/2. The frequencies are distinct within a star.
    const double variance = 0.5 * (0.48 * 0.48 + 0.27 * 0.27 + 0.16 * 0.16 + 0.09 * 0.09);
    return (1.0 + amplitude * ripple) / sqrt(1.0 + variance * amplitude * amplitude) - 1.0;
}
