/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#include <math.h>
#include "skybrightness.h"
#include "utils/utils.h"

// Modified 2026-12-13. All sky contributions are in cd/m², before
// contrast or display mapping. Sun and Moon use separate source terms.
static const float DEG = M_PI / 180.0f;

static float flux(float magnitude)
{
    return expf(-0.4f * (float)M_LN10 * magnitude);
}

static float surface_luminance(float mag_arcsec2)
{
    return 108000.f * flux(mag_arcsec2);
}

float skybrightness_artificial(int bortle)
{
    // Bortle is a visual classification. Representative SQM values
    // within the ranges in the Stellarium Guide §11.3 and Appendix B.
    // Only the excess over class 1 is artificial, in linear luminance.
    static const float sqm[] = {21.85f, 21.6f, 21.4f, 20.85f, 19.75f,
                                18.8f, 18.25f, 17.4f, 16.35f};
    const int i = clamp(bortle, 1, ARRAY_SIZE(sqm)) - 1;
    return surface_luminance(sqm[i]) - surface_luminance(sqm[0]);
}

void skybrightness_prepare(skybrightness_t *sb,
        const night_sky_t *night,
        float moon_mag, float moon_altitude, double phase,
        float sun_mag, float sun_altitude)
{
    sb->celestial = NULL;
    sb->night = night;
    const double elevation = night->elevation_m;

    prepare_moonlight(&sb->moonlight, elevation, moon_altitude, flux(moon_mag + 26.74f), phase);
    sb->solar_scale = flux(sun_mag + 26.74f);
    sb->sun_zenith = 90.f - sun_altitude / DEG;
    prepare_sunlight(&sb->daylight, elevation, sun_altitude, sb->solar_scale);
}

float skybrightness_base(
        const skybrightness_t *sb,
        float cos_moon_dist, float cos_sun_dist, float cos_zenith_dist,
        sky_light_t *light)
{
    const float height = clamp(cos_zenith_dist, 0.f, 1.f);
    if (light) *light = (sky_light_t){0};
    const float night = night_sky_sample(sb->night, cos_zenith_dist,
                                         light ? light->night : NULL);
    const float solar = scattering_radiance(&sb->daylight, height, cos_sun_dist,
                                          light ? light->solar_xz : NULL);
    const float moon = scattering_radiance(&sb->moonlight, height, cos_moon_dist,
                                            light ? light->moon_xz : NULL);
    if (light) {
        light->moon = moon;
        light->solar = solar;
    }
    return night + moon + solar;
}

double skybrightness_sample(const skybrightness_t *sky, const double ray[3],
                            double moon_dot, double sun_dot, sky_light_t *light)
{
    const double base = skybrightness_base(sky, moon_dot, sun_dot, ray[2], light);
    if (!sky->celestial) return base;
    return base + celestial_sample(sky->celestial, ray, light ? light->celestial : NULL);
}
