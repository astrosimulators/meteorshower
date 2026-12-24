/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#ifndef SKYBRIGHTNESS_H
#define SKYBRIGHTNESS_H

#include "night_sky.h"
#include "scattering.h"
#include "celestial.h"

// Modified 2026-12-13 for a common physical sky and visibility model.
// Angles are in radians. Heights are measured in metres above sea level.
// Keep the site profile alive for the duration of the sample batch.

typedef struct {
    const night_sky_t *night;
    float solar_scale;      // relative to a Sun of V = −26.74
    scattering_t daylight, moonlight;
    float sun_zenith;
    const celestial_field_t *celestial;
} skybrightness_t;

// Artificial zenith luminance in cd/m², independent of time and site.
float skybrightness_artificial(int bortle);

void skybrightness_prepare(skybrightness_t *sb,
        const night_sky_t *night,
        float moon_mag, float moon_altitude, double phase,
        float sun_mag, float sun_altitude);

// V-band illuminance of a zero-magnitude point, in lux (Crumey 2014).
#define SKY_V_ZERO_LUX 2.54e-6

// Reference background used to normalize contrast in the engine (cd/m²).
#define SKY_DARK_REFERENCE 0.00025

// Fixed allocation at the reference site, independent of the view.
// See docs/zodiacal-light.md for the normalization sightline.
#define SKY_DUST_REFERENCE 50.64e-6
#define SKY_NIGHT_REFERENCE (SKY_DARK_REFERENCE - SKY_DUST_REFERENCE)

// Luminance contributions along one line of sight, in cd/m².
typedef struct {
    double night[3];     // airglow, fixed reference remainder and artificial skyglow
    double moon, solar;
    double celestial[3]; // zodiacal light + differential Galactic scatter
    double solar_xz[2], moon_xz[2];  // X/Y and Z/Y of each scattered field
} sky_light_t;

static inline double sky_total(const sky_light_t *light)
{
    return light->night[1] + light->solar + light->moon + light->celestial[1];
}

// The vertex mesh contains only the azimuth-independent base. The
// angular texture carries the difference of the two observer responses.
static inline void sky_background_only(sky_light_t *light)
{
    light->solar = light->moon = 0;
    for (int i = 0; i < 3; ++i) light->celestial[i] = 0;
}

// All physical contributions in the apparent direction, before glare.
double skybrightness_sample(const skybrightness_t *sky, const double ray[3],
                            double moon_dot, double sun_dot, sky_light_t *light);

// Components independent of the celestial field. The planner adds its zenith
// sample without building a directional field.
float skybrightness_base(
        const skybrightness_t *sb,
        float cos_moon_dist, float cos_sun_dist, float cos_zenith_dist,
        sky_light_t *light);

#endif // SKYBRIGHTNESS_H
