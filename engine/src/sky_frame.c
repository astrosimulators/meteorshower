/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Live atmosphere state. Only this translation unit mutates the cache.
// Geometry and physical sources are shared with the independent planner.
#include "swe.h"
#include "visibility.h"
#include "prototype.h"
#include "sky_sources.h"
#include "algos/photometry.h"

static struct {
    const observer_t *observer;
    uint64_t observer_hash;
    // The mesh and both angular textures sample the same sky clock.
    uint64_t field_revision;
    double field_tt;
    uint64_t revision;
    double tt;
    int bortle;
    disk_views_t disks;
    double moon_direct_lux, moon_clear;
    const terrain_mask_t *foreground;
    double illuminant_offset[3]; // incident color relative to neutral lux
    surface_illumination_t surfaces;
    double diffuse_chroma;
    double zenith_luminance, population_luminance;
    celestial_beam_t lunar, solar;
    double zenith_loss;
    double stellar_reference_threshold;
    skybrightness_t ambient;
    night_sky_t night;
    celestial_field_t celestial;
    double celestial_tt;
} sky_frame;

EMSCRIPTEN_KEEPALIVE
double prototype_skyglow(void)
{
    return skybrightness_artificial(core->bortle_index);
}

// Integrate horizontal occultation of the illuminated part of the disk.
// Chords run along the projected solar axis. On the Moon the terminator
// truncates each chord at cos(elongation) times the outer half-width.
// This is a projected-area estimate for glare, not a second disk mask.
static double exposed_area(double clearance, double cosine, double axis_z)
{
    if (clearance >= 1) return 1;
    if (clearance <= -1 || cosine >= 1) return 0;
    if (cosine <= -1)
        return (acos(-clearance) + clearance * sqrt(1 - clearance*clearance)) / M_PI;
    const double cross_z = sqrt(fmax(0, 1 - axis_z*axis_z));
    double area = 0, visible = 0;
    for (int i = 0; i < 64; i++) {
        const double y = (i + .5) / 32 - 1;
        const double half = sqrt(1 - y*y);
        const double width = (1 - cosine) * half;
        const double z = clearance + cross_z*y;
        const double top = z + axis_z * (axis_z >= 0 ? half : cosine * half);
        area += width;
        if (top > 0)
            visible += fabs(axis_z) > 1e-10 ? fmin(width, top / fabs(axis_z)) : width;
    }
    return visible / area;
}

// Sample the direct beam once per sky revision. Interpolate log transmission
// over the resolved surface, in apparent coordinates after differential
// refraction. No atmospheric integration runs in the fragment shader.
static celestial_beam_t incoming_beam(const observer_t *obs, double geometric_z,
                                     double z, double radius, bool solar)
{
    const optical_path_t path = scattering_path(obs->extinction, obs->hm, geometric_z);
    celestial_beam_t beam = {.center_z = z, .radius = radius, .visible = 1};
    beam.loss = visual_loss(path);
    beam.transmission = direct_beam(path, beam.rgb);
    if (obs->space) return beam;
    const double clearance = (geometric_z - obs->limb.geometric_z) / radius;
    if (clearance < 1) {
        const double cosine = solar ? -1 : vec3_dot(sky_frame.disks.sun, sky_frame.disks.moon);
        const double axis = solar ? 0 : (sky_frame.disks.sun[2] - cosine*z)
                          / sqrt(fmax(1e-20, (1-cosine*cosine)*(1-z*z)));
        beam.visible = exposed_area(clearance, cosine, clamp(axis, -1, 1));
    }
    if (clearance <= -1 || z >= 1 - radius || z <= radius - 1) return beam;
    for (int sign = -1; sign <= 1; sign += 2) {
        const double dz = sign * radius;
        const double h = z + dz;
        const double apparent[3] = {sqrt(1-h*h), 0, h};
        double ray[3], rgb[3];
        refraction_inv(apparent, obs->refa, obs->refb, ray);
        direct_beam(scattering_path(obs->extinction, obs->hm, ray[2]), rgb);
        for (int i = 0; i < 3; i++) {
            const double slope = .5 * log(rgb[i] / beam.rgb[i]) / dz;
            beam.gradient[0][i] += slope;
            beam.gradient[1][i] += slope / dz;
        }
    }
    return beam;
}

static void prepare_sky_frame(const observer_t *obs, bool refresh)
{
    obj_t *sun = core_get_planet(PLANET_SUN);
    obj_t *moon = core_get_planet(PLANET_MOON);
    sky_sources_t sources;
    if (refresh) sky_site_prepare(obs, &sky_frame.night, prototype_skyglow());
    sky_sources_prepare(obs, sun, moon, &sky_frame.night, &sources);
    double solar_radius, lunar_radius;
    obj_get_info(sun, obs, INFO_RADIUS, &solar_radius);
    obj_get_info(moon, obs, INFO_RADIUS, &lunar_radius);
    obj_release(sun);
    obj_release(moon);
    vec3_copy(sources.sun, sky_frame.disks.sun);
    vec3_copy(sources.moon, sky_frame.disks.moon);
    vec3_copy(sources.moon, sky_frame.disks.centroid);
    sky_frame.ambient = sources.ambient;
    if (!obs->space) {
        // At sidereal speed two seconds move the field by < 0.009 degrees.
        // Scrubbing and site changes must never reuse a different sky.
        if (refresh || fabs(obs->tt - sky_frame.celestial_tt) >= 2.0 / 86400 ||
            (!core->time_speed && obs->tt != sky_frame.celestial_tt)) {
            celestial_build(&sources.celestial, &sky_frame.celestial);
            sky_frame.celestial_tt = obs->tt;
        }
        sky_frame.ambient.celestial = &sky_frame.celestial;
    }
    sky_frame.lunar = incoming_beam(obs, sources.moon_z, sources.moon[2], lunar_radius, false);
    sky_frame.solar = incoming_beam(obs, sources.sun_z, sources.sun[2], solar_radius, true);
    optical_path_t zenith = obs->extinction.vertical;
    if (sources.ambient.daylight.scale && !obs->space)
        scattering_aerosol(&sources.ambient.daylight, &zenith.aerosol);
    sky_frame.zenith_loss = visual_loss(zenith);
    sky_frame.stellar_reference_threshold = visibility_point_source_threshold(SKY_DARK_REFERENCE);
    const double solar_clear = terrain_clear_fraction(sky_frame.foreground,
        obs->limb.apparent_z, sky_frame.disks.sun, solar_radius, NULL);
    sky_frame.disks.solar_core = 1.75 * sources.ambient.solar_scale * sky_frame.solar.transmission
        * sky_frame.solar.visible * solar_clear
        * smoothstep(obs->limb.apparent_z - solar_radius, .1, sources.sun[2]);
    sky_frame.moon_direct_lux = 0;
    sky_frame.moon_clear = 0;
    if (obs->space || sky_frame.lunar.visible <= 0) return;
    sky_frame.moon_direct_lux = core_mag_to_illuminance(sources.moon_vmag)
                             * sky_frame.lunar.transmission * sky_frame.lunar.visible;
    sky_frame.moon_clear = terrain_clear_fraction(sky_frame.foreground,
        obs->limb.apparent_z, sky_frame.disks.moon, lunar_radius, sky_frame.disks.sun);

    // Put the glow on the sunlit part of the Moon. The area centroid of
    // the illuminated projection is 4 (1 - cos(phase)) / (3 pi) radii
    // toward the Sun. This keeps a crescent's shadowed limb free of a ring.
    const double elongation_cos = vec3_dot(sky_frame.disks.sun, sky_frame.disks.moon);
    double sunward[3];
    vec3_addk(sky_frame.disks.sun, sky_frame.disks.moon, -elongation_cos, sunward);
    const double tangent_length = vec3_norm(sunward);
    if (tangent_length > 1e-6) {
        const double offset = (4.0 / (3.0 * M_PI)) * (1.0 + elongation_cos) * lunar_radius;
        vec3_addk(sky_frame.disks.moon, sunward, offset / tangent_length, sky_frame.disks.centroid);
        vec3_normalize(sky_frame.disks.centroid, sky_frame.disks.centroid);
    }
}

// Commit before the first frame. Invalidate dependent sky, ground and
// point colors together if the presentation changes during a session.
EMSCRIPTEN_KEEPALIVE
float *prototype_set_observer(int count, double point_lux, double motion_scale,
                              double surface_light, double dark_chroma)
{
    if (count != COLOR_RESPONSE_SIZE) return NULL;
    observer_response_t *eye = skycolor_observer();
    eye->point_lux = point_lux;
    eye->motion_scale = motion_scale;
    eye->surface_light = surface_light;
    eye->dark_chroma = dark_chroma;
    sky_frame.observer = NULL;
    return eye->samples;
}

double prototype_diffuse_chroma(void)
{
    return sky_frame.diffuse_chroma;
}

static disk_response_t observe_disk(void)
{
    if (sky_frame.moon_direct_lux <= 0) return (disk_response_t){0};
    const double cosine = vec3_dot(sky_frame.disks.sun, sky_frame.disks.moon);
    const double radius = sky_frame.lunar.radius;
    const double clearance = smoothstep(sky_frame.observer->limb.apparent_z - radius,
                                         .052, sky_frame.disks.moon[2]);
    sky_light_t light;
    skybrightness_sample(&sky_frame.ambient, sky_frame.disks.moon, 1, cosine, &light);
    return skycolor_disk(&light, sky_frame.moon_direct_lux * sky_frame.moon_clear,
                         radius, clamp(.5 * (1 - cosine), 0, 1), clearance, sky_frame.disks.sun[2]);
}

double prototype_disk_visibility(void)
{
    return sky_frame.lunar.visible * sky_frame.moon_clear;
}

static void prepare_surface_response(void)
{
    // Keep direct beams separate from light scattered over the hemisphere.
    sky_light_t light;
    const double zenith = skybrightness_sample(&sky_frame.ambient, VEC(0,0,1),
        sky_frame.disks.moon[2], sky_frame.disks.sun[2], &light);
    sky_frame.zenith_luminance = zenith;
    // The population cutoff represents the whole sky. Preserve its fixed
    // dark reference as the ecliptic crosses the zenith. The observer
    // and the rate estimator use the full directional background.
    sky_frame.population_luminance = (float)SKY_DARK_REFERENCE + (float)light.moon
                                  + (float)light.solar + sky_frame.night.artificial_zenith;
    sky_frame.diffuse_chroma = skycolor_surface(zenith);
    const double lunar = sky_frame.moon_direct_lux * fmax(0, sky_frame.disks.moon[2]);
    const double solar = core_mag_to_illuminance(-26.74) * sky_frame.ambient.solar_scale
                       * fmax(0, sky_frame.disks.sun[2]) * sky_frame.solar.transmission;
    double moon_xz[2] = {0}, moon_offset[3];
    const double moon_diffuse = scattering_irradiance(&sky_frame.ambient.moonlight, moon_xz);
    skycolor_diffuse_offset(moon_diffuse, moon_xz, moon_offset);
    double celestial_offset[3] = {0}, celestial_lux = 0;
    if (sky_frame.ambient.celestial) {
        const double *xyz = sky_frame.celestial.irradiance;
        celestial_lux = xyz[1];
        skycolor_xyz_offset(xyz, celestial_offset);
    }
    // Photographic terrain is calibrated to a neutral reference night.
    // Apply only changes in hemisphere-integrated emission to that exposure.
    double delta[3];
    for (int i = 0; i < 3; ++i)
        delta[i] = sky_frame.night.emission_delta[i] + sky_frame.night.artificial_xyz[i];
    double emission_offset[3];
    skycolor_xyz_offset(delta, emission_offset);
    const double night = M_PI * SKY_NIGHT_REFERENCE + delta[1]
                       + lunar + moon_diffuse + celestial_lux;
    // Integrate the same diffuse field as the sky, separate from direct beams.
    double xz[2] = {0}, diffuse_offset[3];
    const double diffuse = scattering_irradiance(&sky_frame.ambient.daylight, xz);
    skycolor_diffuse_offset(diffuse, xz, diffuse_offset);
    for (int i = 0; i < 3; ++i) {
        sky_frame.illuminant_offset[i] = diffuse_offset[i] + moon_offset[i] + celestial_offset[i]
          + emission_offset[i]
          + lunar * (sky_frame.lunar.rgb[i] / sky_frame.lunar.transmission - 1)
          + solar * (sky_frame.solar.rgb[i] / sky_frame.solar.transmission - 1);
    }
    // Keep the calibrated twilight curve below sunrise. Only the daylight
    // increment is subject to direct loss relative to a clear zenith.
    const double sun = asin(clamp(sky_frame.disks.sun[2], -1, 1));
    const double daylight = fmax(0, 1.5 * sin(fmin(M_PI / 2, sun + 8 * DD2R)) + 0.1);
    const double sunrise = 1.5 * sin(8 * DD2R) + 0.1;
    const double relative = sky_frame.solar.transmission * exp(0.4 * M_LN10 * sky_frame.zenith_loss);
    const sky_exposure_t meter = skycolor_exposure(&sky_frame.ambient, diffuse, night, solar);
    sky_frame.surfaces = (surface_illumination_t) {
        .daylight = fmin(sunrise, daylight) + fmax(0, daylight - sunrise) * relative,
        .night_lux = night,
        .meter = meter,
    };
    skycolor_incident(meter.ambient_lux, sky_frame.illuminant_offset,
                      sky_frame.surfaces.illuminant);

    surface_illumination_t *field = &sky_frame.surfaces;
    vec3_copy(sky_frame.disks.sun, field->sun_dir);
    scattering_local_extinction(sky_frame.observer->hm, field->depth_per_km);
    for (int i = 0; i < 3; i++) {
        field->beam[i] = solar * sky_frame.solar.rgb[i] / (M_PI * sky_frame.solar.transmission);
        field->sky[i] = fmax(0, field->illuminant[i] / M_PI - field->beam[i]);
    }
    field->disk = observe_disk();
}

void prototype_prepare_atmosphere(const observer_t *obs)
{
    // The ground-based observed frame is independent of the camera.
    const uint64_t hash = obs->space ? obs->hash : obs->hash_partial;
    const terrain_mask_t *foreground = prototype_foreground();
    const bool landscape_changed = foreground != sky_frame.foreground;
    const bool refresh = sky_frame.observer != obs || sky_frame.observer_hash != hash ||
                         sky_frame.bortle != core->bortle_index;
    const bool changed = landscape_changed || refresh || sky_frame.tt != obs->tt;
    const bool settle = !obs->space && !core->time_speed && sky_frame.celestial_tt != obs->tt;
    if (changed || settle) {
        const bool incident = sky_frame.surfaces.meter.daylight_weight > 0;
        const bool solar = sky_frame.ambient.daylight.scale > 0;
        const bool lunar = sky_frame.ambient.moonlight.scale > 0;
        sky_frame.foreground = foreground;
        sky_frame.observer = obs;
        sky_frame.observer_hash = hash;
        sky_frame.tt = obs->tt;
        sky_frame.bortle = core->bortle_index;
        sky_frame.revision++;
        const double last_celestial = sky_frame.celestial_tt;
        prepare_sky_frame(obs, refresh);
        prepare_surface_response();
        // Keep the faster sampling for compact illumination. In its
        // absence only the slowly evolving celestial field needs an upload.
        if (landscape_changed || refresh || last_celestial != sky_frame.celestial_tt ||
            incident != (sky_frame.surfaces.meter.daylight_weight > 0) ||
            solar != (sky_frame.ambient.daylight.scale > 0) ||
            lunar != (sky_frame.ambient.moonlight.scale > 0) ||
            fabs(obs->tt - sky_frame.field_tt) >= (solar || lunar ? .25 : 2.) / 86400) {
            sky_frame.field_tt = obs->tt;
            sky_frame.field_revision++;
        }
    }
    // Pausing can leave the observer exactly on the previous frame.
    if (!core->time_speed && sky_frame.field_tt != obs->tt) {
        sky_frame.field_tt = obs->tt;
        sky_frame.field_revision++;
    }
    // Refresh transient colors without invalidating sky or stellar caches.
    // The first quiet frame also clears the last flash.
    surface_illumination_t *ground = &sky_frame.surfaces;
    const double *flash = prototype_meteor_illumination()->horizontal;
    const double lux = light_luminance(flash);
    if (changed || settle || lux > 0 || ground->flash_lux > 0) {
        ground->flash_lux = lux;
        double colored[3];
        vec3_add(sky_frame.illuminant_offset, flash, colored);
        skycolor_terrain(ground->meter.ambient_lux, colored, &ground->terrain);
    }
}

EMSCRIPTEN_KEEPALIVE
double prototype_sky_luminance(void)
{
    return sky_frame.zenith_luminance;
}

EMSCRIPTEN_KEEPALIVE
double prototype_population_luminance(void)
{
    return sky_frame.population_luminance;
}

uint64_t prototype_sky_revision(void)
{
    return sky_frame.revision;
}

double prototype_moon_chroma(void)
{
    return skycolor_point(sky_frame.moon_direct_lux, 1, 0);
}

const celestial_beam_t *prototype_moon_beam(void)
{
    return &sky_frame.lunar;
}

const celestial_beam_t *prototype_sun_beam(void)
{
    return &sky_frame.solar;
}

const surface_illumination_t *prototype_surface_illumination(void)
{
    return &sky_frame.surfaces;
}

// Apparent stereographic coordinates for oversampling lunar glare on
// the meteor visibility map. No extra tile is needed on moonless nights.
EMSCRIPTEN_KEEPALIVE
int prototype_visibility_moon(float out[2])
{
    if (sky_frame.surfaces.disk.mask_lux <= 0) return 0;
    const double *dir = sky_frame.disks.moon;
    out[0] = dir[0] / (1.0 + dir[2]);
    out[1] = dir[1] / (1.0 + dir[2]);
    return 1;
}

static double contrast_background(const double direction[3])
{
    const double cos_sep = clamp(vec3_dot(direction, sky_frame.disks.moon), -1.0, 1.0);
    const double scattered = skybrightness_sample(&sky_frame.ambient, direction,
        cos_sep, vec3_dot(direction, sky_frame.disks.sun), NULL);
    // Work in luminance before the renderer lifts the dark display floor.
    return skycolor_masked_background(&sky_frame.surfaces.disk, scattered, cos_sep);
}

double prototype_stellar_threshold_ratio(const double direction[3])
{
    // Exact horizon directions also pad the visibility map for filtering.
    if (sky_frame.stellar_reference_threshold <= 0) return 1;
    return fmax(1.0, visibility_point_source_threshold(contrast_background(direction))
        / sky_frame.stellar_reference_threshold);
}

uint64_t prototype_field_revision(void)
{
    return sky_frame.field_revision;
}

const disk_views_t *prototype_disk_views(void)
{
    return &sky_frame.disks;
}

const skybrightness_t *prototype_sky_brightness(void)
{
    return &sky_frame.ambient;
}
