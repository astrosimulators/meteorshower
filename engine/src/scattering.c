/* SPDX-License-Identifier: AGPL-3.0-only */
#include <math.h>
#include <stdint.h>
#include "skybrightness.h"
#include "algos/extinction.h"
#include "algos/local-air.h"
#include "algos/interval.h"

typedef struct { uint16_t log_y, x, z; } radiance_t;
#include "algos/daylight-data.h"
#include "algos/horizon-data.h"
#include "algos/lunar-color.h"

_Static_assert(GRAZING_STEPS == (int)SKY_TANGENT &&
               GRAZING_STEPS + GROUND_STEPS + 2 == SKY_LIMB_ROWS &&
               ARRAY_SIZE(horizon_samples[0]) == SKY_LIMB_ROWS * ARRAY_SIZE(horizon_azimuths),
               "Regenerate the horizon transfer on the common limb grid");
_Static_assert(2 * (ARRAY_SIZE(az_axis) - 1) * DOME_SUBDIVISIONS <= DOME_COLUMNS &&
               (ARRAY_SIZE(view_axis) - 1) * DOME_SUBDIVISIONS + 1 <= DOME_ROWS,
               "Scattering profile exceeds the sky dome reconstruction grid");
_Static_assert(ARRAY_SIZE(local_air) == ARRAY_SIZE(site_axis),
               "Regenerate local-air.h alongside daylight-data.h");

enum { AZ = ARRAY_SIZE(az_axis), SUN = ARRAY_SIZE(sun_axis),
       LUX = AZ * ARRAY_SIZE(view_axis), ZENITH = LUX - AZ };
// Patat et al. (2006), Table 1. Anchor only the overall V-band intensity
// at Paranal. Preserve every relative direction, site and spectral ratio.
static double twilight_gain(double depression, interval_t sun)
{
    double log_y;
    if (depression < 5) {
        log_y = dome[PARANAL * SUN + START_OF_FIT][ZENITH].log_y;
    } else if (depression > 15) {
        log_y = dome[PARANAL * SUN + END_OF_FIT][ZENITH].log_y;
    } else {
        int i = PARANAL * SUN + sun.lo;
        log_y = mix((double)dome[i][ZENITH].log_y, dome[i+1][ZENITH].log_y, sun.t);
    }
    const double x = clamp(depression - 5, 0, 10);
    const double v = 11.84 + x * (1.518 - 0.057 * x);
    const double target = 108000 * pow(10, -0.4 * v) - SKY_DARK_REFERENCE;
    const double ratio = target / exp2(log_y / 1024 - 32);
    // Join the uncalibrated day at sunset. Hold the correction after
    // the last measured point, fading residual sunlight at nightfall.
    return pow(ratio, smoothstep(0, 5, depression)) * (1 - smoothstep(15, 18, depression));
}

static scattering_grid_t grid(interval_t h, interval_t s)
{
    const int i = h.lo * SUN + s.lo;
    return (scattering_grid_t){
        .index = {i, i+1, i+SUN, i+SUN+1},
        .weight = {(1-h.t)*(1-s.t), (1-h.t)*s.t, h.t*(1-s.t), h.t*s.t},
    };
}

static void prepare(scattering_t *sky, float elevation, float altitude, float scale,
                    const double *lunar_phase)
{
    const double degrees = altitude * (180 / M_PI);
    *sky = (scattering_t){0};
    if (degrees <= -18 || scale <= 0) return;
    interval_t s = locate(sun_axis, SUN, degrees);
    interval_t h = locate(site_axis, ARRAY_SIZE(site_axis), elevation * .001);
    sky->dome = grid(h, s);
    sky->source_height = sin(altitude);
    if (lunar_phase) {
        // The Patat solar calibration includes a night floor. Use the raw
        // transfer for the Moon, fading only at the table's lower boundary.
        sky->scale = scale * (1 - smoothstep(15, 18, -degrees));
        sky->relight = true;
        interval_t p = locate(phase_axis, ARRAY_SIZE(phase_axis), *lunar_phase * (180 / M_PI));
        for (int i = 0; i < 9; ++i)
            sky->spectrum[i] = mix(lunar_color[p.lo][i], lunar_color[p.lo+1][i], p.t);
    } else {
        sky->scale = scale * (degrees < 0 ? twilight_gain(-degrees, s) : 1);
    }
}

void prepare_sunlight(scattering_t *sky, float elevation, float altitude, float scale)
{
    prepare(sky, elevation, altitude, scale, NULL);
}

void prepare_moonlight(scattering_t *sky, float elevation, float altitude,
                       float scale, double phase)
{
    prepare(sky, elevation, altitude, scale, &phase);
}

double scattering_aerosol(const scattering_t *sky, double *vertical)
{
    double loss = 0, zenith = 0;
    for (int i = 0; i < 4; i++) {
        const int index = sky->dome.index[i];
        loss += sky->dome.weight[i] * solar_aerosol[index];
        zenith += sky->dome.weight[i] * solar_aerosol[index - index % SUN + SUN - 1];
    }
    *vertical = zenith;
    return loss;
}

// Resolved disks and diffuse sky sources see the same aerosol layers.
// A high-altitude sulfate column cannot scale like boundary-layer dust.
optical_path_t scattering_path(extinction_site_t air, double elevation_m, double z)
{
    optical_path_t path = optical_path(z, air, NULL);
    if (air.vertical.gas > 0 && z > sin(-18 * M_PI / 180)) {
        scattering_t day;
        double vertical;
        prepare_sunlight(&day, elevation_m, asin(clamp(z, -1, 1)), 1);
        path.aerosol = scattering_aerosol(&day, &vertical);
        if (z < 0) path.aerosol *= solar_aerosol_ratio(z, air.curvature);
    }
    return path;
}

void scattering_local_extinction(double elevation, double depth[3])
{
    interval_t h = locate(site_axis, ARRAY_SIZE(site_axis), elevation * .001);
    const double gas = GAS_MAG * mix(local_air[h.lo][0], local_air[h.lo + 1][0], h.t);
    const double dust = AEROSOL_MAG * mix(local_air[h.lo][1], local_air[h.lo + 1][1], h.t);
    const optical_path_t k = {gas, dust, 0};
    const double tau = .4 * M_LN10;
    depth[0] = tau * RED_LOSS(k);
    depth[1] = tau * visual_loss(k);
    depth[2] = tau * BLUE_LOSS(k);
}

static double sample(const scattering_t *sky, const scattering_limb_t *limb,
                     int first, int stride, double u, double v, double xz[2])
{
    const scattering_grid_t *field = limb ? &limb->grid : &sky->dome;
    const double w[] = {(1-u)*(1-v), u*(1-v), (1-u)*v, u*v};
    const int offsets[] = {0, 1, stride, stride+1};
    double y = 0, x = 0, z = 0;
    for (int i = 0; i < 4; i++) {
        if (!field->weight[i]) continue;
        const int row = field->index[i];
        const radiance_t *data = (limb ? horizon_samples[row] : dome[row]) + first;
        const int taps = stride == 0 ? 1 : v == 0 ? 2 : 4;
        for (int k = 0; k < taps; k++) {
            const radiance_t *p = data + offsets[k];
            const double weight = field->weight[i] * (double)w[k];
            y += weight * p->log_y;
            if (xz || sky->relight) {
                x += weight * p->x;
                z += weight * p->z;
            }
        }
    }
    x /= 8192;
    z /= 8192;
    const double *m = sky->spectrum;
    double value = sky->scale * exp2(y / 1024 - 32);
    if (sky->relight) {
        // XYZ is stored as Y times (x,1,z). Relight all three channels,
        // including Y when the caller only needs contrast or illuminance.
        const double gain = m[3]*x + m[4] + m[5]*z;
        if (xz) {
            xz[0] = (m[0]*x + m[1] + m[2]*z) / gain;
            xz[1] = (m[6]*x + m[7] + m[8]*z) / gain;
        }
        return value * gain;
    }
    if (xz) { xz[0] = x; xz[1] = z; }
    return value;
}

double scattering_radiance(const scattering_t *sky, double height, double source_dot, double xz[2])
{
    if (!sky->scale) return 0;
    if (height >= 1) return sample(sky, NULL, ZENITH, 0, 0, 0, xz);
    const double s = sky->source_height;
    const double horizontal = sqrt(fmax(0, (1-s*s)*(1-height*height)));
    const double cosine = horizontal > 0 ? (source_dot - s*height) / horizontal : 0;
    interval_t v = locate(view_axis, ARRAY_SIZE(view_axis), asin(height) * (180 / M_PI));
    interval_t a = locate(az_axis, AZ, acos(clamp(cosine, -1, 1)) * (180 / M_PI));
    return sample(sky, NULL, v.lo * AZ + a.lo, AZ, a.t, v.t, xz);
}

int scattering_view_axis(const float **degrees)
{
    *degrees = view_axis;
    return ARRAY_SIZE(view_axis);
}

int scattering_azimuth_axis(const float **degrees)
{
    *degrees = az_axis;
    return AZ;
}

double scattering_irradiance(const scattering_t *sky, double xz[2])
{
    return sky->scale ? sample(sky, NULL, LUX, 0, 0, 0, xz) : 0;
}

_Static_assert(ARRAY_SIZE(horizon_samples) == SUN * ARRAY_SIZE(horizon_heights),
               "Regenerate both fields with matching solar angles");

scattering_limb_t scattering_limb(const scattering_t *sky, double elevation)
{
    const int n = ARRAY_SIZE(horizon_heights);
    const double h = clamp(elevation * .001, horizon_heights[0], horizon_heights[n-1]);
    const interval_t site = locate_limb(horizon_heights, n, h);
    const interval_t sun = {sky->dome.index[0] % SUN, sky->dome.weight[1] + sky->dome.weight[3]};
    const double distance = sqrt(h * (2 * PLANET_KM + h));
    return (scattering_limb_t){
        .grid = grid(site, sun),
        .dip_sine = distance / (PLANET_KM + h),
        .nadir_distance = h / distance,
    };
}

double scattering_limb_radiance(const scattering_t *sky, const scattering_limb_t *limb,
                               int row, double azimuth_deg, double xz[2])
{
    if (!sky->scale) return 0;
    const int n = ARRAY_SIZE(horizon_azimuths);
    const interval_t a = locate(horizon_azimuths, n, azimuth_deg);
    return sample(sky, limb, row * n + a.lo, 1, a.t, 0, xz);
}
