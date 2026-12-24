/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Observer geometry and source photometry for live and planned skies.
#include "swe.h"
#include "sky_sources.h"
#include "algos/utctt.h"

// The dust plane is fixed relative to the stars. Rotate its J2000
// basis directly, avoiding a spurious precession of the annual terms.
static celestial_state_t celestial_geometry(const observer_t *obs, const double sun[3])
{
    celestial_state_t s = {
        .pressure = obs->refa, .temperature = obs->refb, .air = obs->extinction,
        .elevation_m = obs->hm, .limb_z = obs->limb.apparent_z,
        .distance_au = vec3_norm(obs->earth_pvh[0]),
    };
    // Galactic illumination rotates with the sky, independently of the Sun.
    for (int i = 0; i < 3; ++i) {
        double axis[3] = {0};
        axis[i] = 1;
        convert_frame(obs, FRAME_OBSERVED_GEOM, FRAME_ICRF, true, axis, s.galaxy.to_icrs[i]);
    }
    s.galaxy.map = galactic_catalog;
    vec3_copy(sun, s.sun);
    const double obliquity = 84381.406 * DD2R / 3600;
    const double c = cos(obliquity), t = sin(obliquity);
    const double *earth = obs->earth_pvh[0];
    const double longitude = atan2(c*earth[1] + t*earth[2], earth[0]);
    s.earth_cos = cos(longitude);
    s.earth_sin = sin(longitude);
    // The solar longitude is opposite Earth’s. Form the tangent in ICRF
    // before rotating into the left-handed horizontal frame.
    double tangent[3] = {s.earth_sin,-c*s.earth_cos,-t*s.earth_cos};
    convert_frame(obs, FRAME_ICRF, FRAME_OBSERVED_GEOM, true, tangent, s.east);
    // Project onto the tangent plane of the actual topocentric Sun.
    vec3_addk(s.east, s.sun, -vec3_dot(s.sun, s.east), s.east);
    vec3_normalize(s.east, s.east);
    vec3_cross(s.east, s.sun, s.pole);
    return s;
}

// One physical state for the live viewer and the private night planner.
// The annual mean is fixed at the site until the observer changes.
void sky_site_prepare(const observer_t *obs, night_sky_t *night, float artificial_zenith)
{
    night_sky_prepare(night, obs->hm, obs->limb.apparent_z, 1.0, artificial_zenith);
}

void sky_sources_prepare(const observer_t *obs, obj_t *sun, obj_t *moon,
                            const night_sky_t *night, sky_sources_t *sources)
{
    double sun_pos[4], moon_pos[4], sun_vmag;
    obj_get_pos(sun, obs, FRAME_OBSERVED_GEOM, sun_pos);
    obj_get_pos(moon, obs, FRAME_OBSERVED_GEOM, moon_pos);
    vec3_normalize(sun_pos, sun_pos);
    vec3_normalize(moon_pos, moon_pos);
    sources->celestial = celestial_geometry(obs, sun_pos);
    sources->sun_z = sun_pos[2];
    sources->moon_z = moon_pos[2];
    convert_frame(obs, FRAME_OBSERVED_GEOM, FRAME_OBSERVED, true, sun_pos, sources->sun);
    convert_frame(obs, FRAME_OBSERVED_GEOM, FRAME_OBSERVED, true, moon_pos, sources->moon);
    obj_get_info(sun, obs, INFO_VMAG, &sun_vmag);
    obj_get_info(moon, obs, INFO_VMAG, &sources->moon_vmag);

    // Shadow paths depend on geometric altitude. Recover relative azimuth
    // in the same apparent frame used by the sky rays and the disks.
    double fraction;
    obj_get_info(moon, obs, INFO_PHASE, &fraction);
    const double phase = acos(clamp(2 * fraction - 1, -1, 1));
    skybrightness_prepare(&sources->ambient,
        night,
        sources->moon_vmag, asin(clamp(sources->moon_z, -1, 1)), phase,
        sun_vmag, asin(clamp(sources->sun_z, -1, 1)));
    sources->ambient.daylight.source_height = sources->sun[2];
    sources->ambient.moonlight.source_height = sources->moon[2];
    if (obs->space) sources->ambient.moonlight.scale = 0;
}

// Planning always supplies a private observer. Keep its ephemeris between
// samples, including across batches, without changing the live sky clock.
static void planning_time(observer_t *obs, double utc, bool fast)
{
    obs->utc = utc;
    obs->tt = utc2tt(utc);
    observer_update(obs, fast);
}

// The horizon search only needs one scalar per probe. Avoid serializing a
// position through the general object inspector for every bisection step.
EMSCRIPTEN_KEEPALIVE
double prototype_sun_altitude(observer_t *obs, obj_t *sun, double utc)
{
    double pos[4];
    planning_time(obs, utc, true);
    obj_get_pos(sun, obs, FRAME_OBSERVED_GEOM, pos);
    return atan2(pos[2], hypot(pos[0], pos[1]));
}

EMSCRIPTEN_KEEPALIVE
double prototype_radiant_height(observer_t *obs, double utc,
                                double x, double y, double z)
{
    double direction[3] = {x, y, z}, horizontal[3];
    planning_time(obs, utc, true);
    convert_frame(obs, FRAME_ICRF, FRAME_OBSERVED_GEOM, true, direction, horizontal);
    return horizontal[2];
}

// Modified 2026-12-21. Keep the expensive diffuse integral independent of
// the chronological ephemeris walk. Each pending sample owns its geometry,
// so resolving the cursor out of order cannot affect any other instant.
typedef struct {
    celestial_state_t sky;
    bool integrated;
} night_sample_t;

EMSCRIPTEN_KEEPALIVE
night_sample_t *prototype_night_alloc(int count)
{
    return calloc(count, sizeof(night_sample_t));
}

// Sample natural zenith light on one uniform grid, including both endpoints.
// The caller can divide the grid into batches without changing sample times.
EMSCRIPTEN_KEEPALIVE
void prototype_night_light(observer_t *obs, double start, double end,
                           int count, int first, int limit, double (*rows)[4],
                           night_sample_t *samples)
{
    if (count < 2 || first >= limit) return;
    night_sky_t night;
    // The chart applies the current slider value to these natural samples once.
    sky_site_prepare(obs, &night, 0);
    obj_t *sun = core_get_planet(PLANET_SUN);
    obj_t *moon = core_get_planet(PLANET_MOON);
    for (int i = first; i < limit; i++) {
        planning_time(obs, start + (end - start) * i / (count - 1), i != 0);
        sky_sources_t sources;
        sky_sources_prepare(obs, sun, moon, &night, &sources);
        sky_light_t light;
        skybrightness_base(&sources.ambient, sources.moon[2],
                           sources.sun[2], 1, &light);
        rows[i][0] = 90 - sources.ambient.sun_zenith;
        samples[i].sky = sources.celestial;
        rows[i][1] = light.night[1];
        rows[i][2] = light.solar;
        rows[i][3] = light.moon;
    }
    obj_release(moon);
    obj_release(sun);
}

// The preview, cursor and background batches can overlap. Add zodiacal
// light and Galactic scattering exactly once to each natural background.
EMSCRIPTEN_KEEPALIVE
void prototype_night_refine(night_sample_t *samples, double (*rows)[4],
                            int first, int limit)
{
    for (int i = first; i < limit; i++) {
        if (samples[i].integrated) continue;
        rows[i][1] += celestial_zenith(&samples[i].sky);
        samples[i].integrated = true;
    }
}
