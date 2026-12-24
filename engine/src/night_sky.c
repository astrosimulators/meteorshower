/* SPDX-License-Identifier: AGPL-3.0-only */
#include <stdbool.h>
#include <stdint.h>
#include "night_sky.h"
#include "algos/interval.h"
#include "algos/airglow-data.h"
#include "algos/skyglow-data.h"

_Static_assert(TANGENT == (int)SKY_TANGENT, "Incompatible tangent row");
_Static_assert(ARRAY_SIZE(reference) == ARRAY_SIZE(site_km), "Missing night profile");
_Static_assert(ARRAY_SIZE(reference[0]) == NIGHT_STEPS + SKY_LIMB_ROWS,
               "Regenerate the night sky grid");

_Static_assert(ARRAY_SIZE(skyglow) == ARRAY_SIZE(skyglow_km) &&
               ARRAY_SIZE(skyglow[0]) == NIGHT_STEPS + 1 + TANGENT &&
               SKY_GLOW_TANGENT == (int)TANGENT, "Regenerate the skyglow grid");
_Static_assert(ARRAY_SIZE(ground_air) == ARRAY_SIZE(ground_air_km) &&
               ARRAY_SIZE(ground_air[0]) == SKY_LIMB_ROWS - 1 - TANGENT,
               "Regenerate the ground-facing skyglow grid");

// Exact horizontal integral of each linear basis function times 2π μ dμ.
static double weight(int i)
{
    return 2 * M_PI / (NIGHT_STEPS * NIGHT_STEPS) *
           (i == 0 ? 1./6 : i == NIGHT_STEPS ? i*.5 - 1./6 : i);
}

// Both sources share one sample at the horizontal. The limb continues
// first towards the tangent, then along paths terminating at the ground.
static float *profile_row(night_sky_t *sky, int i)
{
    return i <= NIGHT_STEPS ? sky->sky[i] : sky->limb[i - NIGHT_STEPS];
}

static void natural_profile(night_sky_t *sky, double km, double emission_scale)
{
    const interval_t h = locate(site_km, ARRAY_SIZE(site_km), km);
    // Interpolate in linear units once per site. Keep the calibrated
    // remainder independent of the state of the emitting layers.
    for (int i = 0; i < ARRAY_SIZE(reference[0]); ++i) {
        const uint16_t *lo = reference[h.lo][i], *hi = reference[h.lo + 1][i];
        const double remainder = unit * mix((double)lo[3], hi[3], h.t);
        float *row = profile_row(sky, i);
        const double w = weight(i);
        for (int c = 0; c < 3; ++c) {
            const double emission = unit * mix((double)lo[c], hi[c], h.t);
            row[c] = emission * emission_scale + remainder * residual_xyz[c];
            if (i <= NIGHT_STEPS) {
                sky->irradiance[c] += w * row[c];
                sky->emission_delta[c] += w * emission * (emission_scale - 1);
            }
        }
    }
}

// Compose in linear XYZ once per site or lighting change. Ground-facing
// rays need finer height sampling but never illuminate a horizontal plane.
static void artificial_profile(night_sky_t *sky, double km)
{
    const interval_t h = locate(skyglow_km, ARRAY_SIZE(skyglow_km), km);
    const double scale = (double)sky->artificial_zenith / SKY_GLOW_SCALE;
    for (int i = 0; i < ARRAY_SIZE(skyglow[0]); ++i) {
        const uint16_t *lo = skyglow[h.lo][i], *hi = skyglow[h.lo + 1][i];
        float *row = profile_row(sky, i);
        const double w = weight(i);
        for (int c = 0; c < 3; ++c) {
            const double radiance = scale * mix((double)lo[c], hi[c], h.t);
            row[c] += radiance;
            if (i <= NIGHT_STEPS) sky->artificial_xyz[c] += w * radiance;
        }
    }
    const interval_t g = locate(ground_air_km, ARRAY_SIZE(ground_air_km), km);
    for (int i = 0; i < ARRAY_SIZE(ground_air[0]); ++i) {
        const float *lo = ground_air[g.lo][i], *hi = ground_air[g.lo + 1][i];
        for (int c = 0; c < 3; ++c)
            sky->limb[TANGENT + 1 + i][c] += sky->artificial_zenith * mix((double)lo[c], hi[c], g.t);
    }
    for (int c = 0; c < 3; ++c) sky->irradiance[c] += sky->artificial_xyz[c];
}

void night_sky_prepare(night_sky_t *sky, double elevation_m,
                       double limb_z, double emission_scale, float artificial_zenith)
{
    *sky = (night_sky_t){.elevation_m = elevation_m, .limb_z = limb_z,
                         .artificial_zenith = artificial_zenith};
    natural_profile(sky, elevation_m * .001, emission_scale);
    // The reflected mesh already includes artificial light. Its direct
    // counterpart may terminate much closer to the observer. Only the
    // natural background is common to both paths in the horizon blend.
    sky->natural_limb_y[0] = sky->sky[0][1];
    for (int i = 1; i < SKY_LIMB_ROWS; ++i)
        sky->natural_limb_y[i] = sky->limb[i][1];
    if (artificial_zenith > 0) artificial_profile(sky, elevation_m * .001);
    for (int c = 0; c < 3; ++c) sky->limb[0][c] = sky->sky[0][c];
}

typedef struct { bool below; int i; float t; } sky_interval_t;

static inline sky_interval_t sample_interval(const night_sky_t *sky, double z)
{
    // Direct visibility probes stop at the tangent. Ground-facing air is
    // sampled separately by the lower-hemisphere compositor.
    const double limb_z = sky->limb_z;
    const bool below = z < 0 && limb_z < 0;
    const int last = below ? TANGENT : NIGHT_STEPS;
    const float index = last * clamp(below ? z / limb_z : z, 0., 1.);
    const int i = index < last ? (int)index : last - 1;
    return (sky_interval_t){below, i, index - i};
}

float night_sky_sample(const night_sky_t *sky, double z, double xyz[3])
{
    const sky_interval_t p = sample_interval(sky, z);
    const float (*rows)[3] = p.below ? sky->limb : sky->sky;
    const int i = p.i;
    const float t = p.t;
    const float *a = rows[i], *b = rows[i + 1];
    const float y = a[1] * (1-t) + b[1] * t;
    if (xyz) {
        xyz[0] = a[0] * (1-t) + b[0] * t;
        xyz[1] = y;
        xyz[2] = a[2] * (1-t) + b[2] * t;
    }
    return y;
}
