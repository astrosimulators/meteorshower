/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Renderer for the cached sky field, its horizon and transient illumination.
#include "swe.h"
#include "visibility.h"
#include "prototype.h"

/*
 * Type: atmosphere_t
 * Atmosphere module struct.
 */
typedef struct atmosphere {
    obj_t           obj;
    fader_t         visible;
} atmosphere_t;

enum { SKY_SPLIT = 4, SKY_VERTICES = (SKY_SPLIT + 1) * (SKY_SPLIT + 1) };

// Equatorial HEALPix rows are uniformly spaced in sine altitude.
enum { SKY_ORDER = 1 };
static const double horizon_width = .01;
#define SKY_TILES (12 << (2 * SKY_ORDER))

typedef struct {
    double physical, floor;
    float display, diffuse_gain, color[2];
} sky_sample_t;

static struct {
    uint64_t revision;
    bool valid[SKY_TILES];
    sky_sample_t samples[SKY_TILES][SKY_VERTICES];
    double maximum[SKY_TILES];
} sky_mesh;

// Scratch state for the visible portion of the cached atmosphere mesh.
typedef struct {
    const skybrightness_t *sky;
    const disk_views_t *disks;
    const surface_illumination_t *surfaces;
    double landscape_lum;
    sky_sample_t *samples;
    bool reuse_samples;
    const meteor_illumination_t *flash;
    int vertex;
    double max_lum;
} render_data_t;

// Rebuild only for a change of observing conditions. Camera motion,
// resolution and transient meteor flashes are independent of this field.
const sky_dome_t *prototype_scattering_dome(float *azimuth, const sky_dome_t **incident)
{
    const skybrightness_t *sky = prototype_sky_brightness();
    const sky_exposure_t *meter = &prototype_surface_illumination()->meter;
    const uint64_t current = prototype_field_revision();
    static sky_dome_t pixels, daylight;
    static float phase;
    static uint64_t revision;
    *incident = meter->daylight_weight > 0 ? &daylight : NULL;
    if (!sky->celestial && !sky->daylight.scale && !sky->moonlight.scale) return NULL;
    if (revision != current) {
        const disk_views_t *disks = prototype_disk_views();
        phase = sky_dome_build(sky, meter, disks->sun, disks->moon, horizon_width,
                               pixels, *incident ? daylight : NULL);
        revision = current;
    }
    *azimuth = phase;
    return &pixels;
}

// The dome mirrors the sky below horizontal for water. A direct
// view below horizontal follows a different optical path. Sample the two
// branches once per sky revision, leaving their mapping to the actual
// view ray (and pixel footprint) to the compositor.
const horizon_field_t *prototype_horizon(void)
{
    const skybrightness_t *sky = prototype_sky_brightness();
    if (!sky->celestial) return NULL; // No terrestrial horizon in space.
    enum { COLUMNS = 72 };
    static horizon_field_t field;
    static uint64_t revision;
    static float pixels[SKY_LIMB_ROWS * COLUMNS * 4];
    const uint64_t current = prototype_field_revision();
    if (revision == current && field.pixels) return &field;

    const disk_views_t *disks = prototype_disk_views();
    const sky_exposure_t *meter = &prototype_surface_illumination()->meter;
    const scattering_t *day = &sky->daylight, *moon = &sky->moonlight;
    const scattering_limb_t limb = scattering_limb(day, sky->night->elevation_m);
    const scattering_limb_t lunar_limb = scattering_limb(moon, sky->night->elevation_m);
    const double sun = atan2(disks->sun[1], disks->sun[0]);
    const double moon_az = atan2(disks->moon[1], disks->moon[0]);
    for (int i = 0; i < COLUMNS; i++) {
        const double az = i * (2 * M_PI / COLUMNS);
        const double separation = acos(cos(az - sun)) / DD2R;
        const double p[] = {cos(az), sin(az), 0};
        const double moon_separation = acos(cos(az - moon_az)) / DD2R;
        sky_light_t light;
        skybrightness_sample(sky, p, vec3_dot(p, disks->moon), vec3_dot(p, disks->sun), &light);
        const float *natural = sky->night->natural_limb_y;
        const double incident = sky_total(&light) - natural[0];
        for (int j = 0; j < SKY_LIMB_ROWS; j++) {
            vec3_copy(sky->night->limb[j], light.night);
            celestial_limb(sky->celestial, az, j, light.celestial);
            light.solar = scattering_limb_radiance(day, &limb, j, separation, light.solar_xz);
            light.moon = scattering_limb_radiance(moon, &lunar_limb, j, moon_separation,
                                                  light.moon_xz);
            double rgb[3];
            skycolor_observe(meter, &light, rgb, NULL);
            float *rgba = pixels + (j * COLUMNS + i) * 4;
            for (int c = 0; c < 3; c++) rgba[c] = rgb[c];
            const double local = natural[j];
            const double scattered = fmax(incident, sky_total(&light) - local);
            rgba[3] = scattered / (scattered + local);
        }
    }
    field = (horizon_field_t){
        .columns = COLUMNS, .rows = SKY_LIMB_ROWS, .tangent_row = SKY_TANGENT,
        .dip_sine = -sky->night->limb_z, .nadir_distance = limb.nadir_distance,
        .mesh_step = 2.0 / (3 * (1 << SKY_ORDER) * SKY_SPLIT),
        .horizon_width = horizon_width, .pixels = pixels,
    };
    revision = current;
    return &field;
}

static void compute_sky(void *user, const float pos[3], float luminance[3], float color[4])
{
    render_data_t *d = user;
    assert(d->vertex < SKY_VERTICES);
    sky_sample_t *sample = &d->samples[d->vertex++];
    if (!d->reuse_samples) {
        // Smooth the reflected sky across the geometric horizon.
        const double z2 = (double)pos[2] * pos[2];
        const double height = sqrt(z2 + horizon_width * horizon_width * fmax(0.0, 1.0 - z2));
        const double direction[3] = {pos[0], pos[1], height};
        sky_light_t light;
        double xz[2];
        const double moon_dot = vec3_dot(direction, d->disks->moon);
        sample->physical = skybrightness_sample(d->sky, direction, moon_dot,
                                                vec3_dot(direction, d->disks->sun), &light);
        // The angular field carries the combined scattering increment.
        // Keep the physical total for contrast, metering and meteor flashes.
        const double background = light.night[1];
        sky_background_only(&light);
        skycolor_mix(&light, xz);
        sample->display = skycolor_display(&d->surfaces->meter, background,
                                           xz, sample->color);

        // Both Milky Way shaders square the diffuse response interpolated
        // from the atmosphere alpha channel. Meteor trains use their own
        // finite-area contrast table.
        const double background_y = skycolor_masked_background(&d->surfaces->disk,
            sample->physical, moon_dot);
        const double diffuse = visibility_diffuse_threshold(background_y);
        sample->diffuse_gain = sqrt(fmin(1, visibility_diffuse_threshold(SKY_DARK_REFERENCE) / diffuse));
        // Brief flashes are exposed against the surrounding sky.
        sample->floor = skycolor_flash_floor(sample->physical);
        const double metered = pos[2] > 0 ? sample->physical : d->landscape_lum;
        d->max_lum = fmax(d->max_lum, metered);
    }

    double meteor = 0;
    color[2] = color[3] = 0;
    if (d->flash->count) {
        double rgb[3];
        meteor_scatter(d->flash, VEC(pos[0], pos[1], fabs(pos[2])), rgb);
        meteor = skycolor_flash(rgb, sample->physical, color + 2);
    }
    color[0] = sample->color[0];
    color[1] = sample->color[1];
    luminance[0] = sample->display;
    luminance[1] = skycolor_flash_signal(meteor, sample->physical, sample->floor);
    luminance[2] = sample->diffuse_gain;
}

static int atmosphere_update(obj_t *obj, double dt)
{
    atmosphere_t *atm = (atmosphere_t*)obj;
    return fader_update(&atm->visible, dt);
}

static void render_tile(render_data_t *data, const painter_t *painter,
                        int order, int pix)
{
    int i;
    uv_map_t map;

    if (painter_is_healpix_clipped(painter, FRAME_OBSERVED, order, pix))
        return;
    if (order < SKY_ORDER) {
        for (i = 0; i < 4; i++)
            render_tile(data, painter, order + 1, pix * 4 + i);
        return;
    }
    data->samples = sky_mesh.samples[pix];
    data->reuse_samples = sky_mesh.valid[pix];
    data->vertex = 0;
    const double maximum = data->max_lum;
    if (!data->reuse_samples) data->max_lum = 0;
    uv_map_init_healpix(&map, order, pix, true, true);
    paint_quad(painter, FRAME_OBSERVED, &map, SKY_SPLIT);
    if (!data->reuse_samples) {
        sky_mesh.valid[pix] = data->vertex == SKY_VERTICES;
        sky_mesh.maximum[pix] = data->max_lum;
    }
    data->max_lum = fmax(maximum, sky_mesh.maximum[pix]);
}

static int atmosphere_render(obj_t *obj, const painter_t *painter_)
{
    const atmosphere_t *atm = (const atmosphere_t*)obj;
    render_data_t data = {};
    int i;
    painter_t painter = *painter_;
    if (atm->visible.value == 0.0) return 0;
    const uint64_t current = prototype_field_revision();
    const disk_views_t *disks = prototype_disk_views();
    data.disks = disks;
    data.sky = prototype_sky_brightness();
    data.surfaces = prototype_surface_illumination();
    if (sky_mesh.revision != current) {
        sky_mesh.revision = current;
        memset(sky_mesh.valid, 0, sizeof(sky_mesh.valid));
    }
    data.landscape_lum = field_landscape(disks->sun[2],
        data.sky->solar_scale, prototype_sun_beam()->transmission);
    data.flash = prototype_meteor_illumination();

    vec3_to_float(disks->centroid, painter.atm.moon);
    painter.atm.moon[3] = data.surfaces->disk.broad;
    painter.atm.compute_sky = compute_sky;
    painter.atm.user = &data;
    painter.flags |= PAINTER_ADD | PAINTER_ATMOSPHERE_SHADER;
    // Keep the lower hemisphere populated for the direct horizon join
    // and antialiased daylight terrain edges.
    if (data.surfaces->meter.daylight_weight > 0)
        painter.flags &= ~PAINTER_HIDE_BELOW_HORIZON;
    painter.color[3] = atm->visible.value;

    for (i = 0; i < 12; i++) {
        render_tile(&data, &painter, 0, i);
    }

    core->field.extended = data.max_lum;
    return 0;
}

static int atmosphere_init(obj_t *obj, json_value *args)
{
    atmosphere_t *atm = (void*)obj;
    fader_init(&atm->visible, true);
    return 0;
}

/*
 * Meta class declarations.
 */

static obj_klass_t atmosphere_klass = {
    .id     = "atmosphere",
    .size   = sizeof(atmosphere_t),
    .flags = OBJ_EXPOSE_CHILD | OBJ_MODULE,
    .init = atmosphere_init,
    .render = atmosphere_render,
    .update = atmosphere_update,
    .render_order = 35,
    .attributes = (attribute_t[]) {
        PROPERTY(visible, TYPE_BOOL, MEMBER(atmosphere_t, visible.target)),
        {}
    },
};
OBJ_REGISTER(atmosphere_klass)
