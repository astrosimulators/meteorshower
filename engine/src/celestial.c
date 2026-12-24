/* SPDX-License-Identifier: AGPL-3.0-only */
#include "celestial.h"
#include "scattering.h"
#include "algos/algos.h"
#include "algos/interval.h"
#include "algos/zodiacal-data.h"
#include "utils/vec.h"

enum { RINGS = ARRAY_SIZE(incident_z), BEARINGS = 48 };
static const double DEG = M_PI / 180;

_Static_assert(TANGENT == (int)SKY_TANGENT, "Incompatible tangent row");
_Static_assert(ARRAY_SIZE(lower[0]) == SKY_LIMB_ROWS, "Regenerate horizon grid");
typedef double spectrum_t[2][3];
typedef double modes_t[MODES][2]; // cos and sin coefficients
typedef struct {
    modes_t band[2];
} moments_t;
typedef int16_t kernel_t[RINGS][MODES][2][3];

static double zodiacal_brightness(const celestial_state_t *state, const double p[3], double *fraction)
{
    const double x = vec3_dot(p, state->sun);
    const double y = vec3_dot(p, state->east);
    const double z = clamp(vec3_dot(p, state->pole), -1, 1);
    const interval_t l = locate(longitudes, ARRAY_SIZE(longitudes), atan2(y, x) / DEG);
    const interval_t b = locate(latitudes, ARRAY_SIZE(latitudes), asin(z) / DEG);
    double a[3];
    for (int k = 0; k < 3; ++k) {
        const int16_t (*row)[3] = cloud[l.lo] + b.lo;
        const int16_t (*next)[3] = cloud[l.lo + 1] + b.lo;
        a[k] = mix(mix((double)row[0][k], row[1][k], b.t), mix((double)next[0][k], next[1][k], b.t),
                   l.t);
    }
    // Two end-member colours of Leinert et al. (1998), equation 22.
    *fraction = x <= 0 ? 0 : x >= .86602540378 ? 1 : asin(x) / (60 * DEG);
    const double variation = (state->earth_cos * a[1] + state->earth_sin * a[2]) / 32768;
    return exp2(a[0] / 1024) * (1 + variation);
}

double zodiacal_source(const celestial_state_t *state, const double ray[3])
{
    double f;
    return zodiacal_brightness(state, ray, &f) * pow(state->distance_au, -2.3);
}

// Both sources use the same two tabulated spectral responses. The first
// spectrum approximates the mean stellar continuum, normalized by its own Y.
// Only zodiacal dust varies with Sun distance. Galactic changes stay signed
// through the linear transfer, including the one-sided horizon profiles.
typedef struct {
    double dust, galaxy;
} source_scales_t;

static source_scales_t source_scales(const celestial_state_t *s)
{
    double y = 0;
    for (int w = 0; w < ARRAY_SIZE(source_xyz); ++w) y += source_xyz[w][0][1];
    return (source_scales_t){pow(s->distance_au, -2.3), 1 / y};
}

static void incident_bands(const celestial_state_t *s, source_scales_t scale,
                           const double ray[3], double band[2])
{
    double f;
    const double dust = scale.dust * zodiacal_brightness(s, ray, &f);
    band[0] = dust * (1 - f) + scale.galaxy * galactic_delta(&s->galaxy, ray);
    band[1] = dust * f;
}

// The raw scattering Green function depends on relative azimuth. Its
// circular convolution reduces to independent products in Fourier space.
// The incident rays are geometric, even those below the local horizon.
static void harmonics(double x, double y, modes_t modes)
{
    modes[0][0] = 1;
    modes[0][1] = 0;
    for (int k = 1; k < MODES; ++k) {
        modes[k][0] = x * modes[k - 1][0] - y * modes[k - 1][1];
        modes[k][1] = y * modes[k - 1][0] + x * modes[k - 1][1];
    }
}

static void incident(const celestial_state_t *state, double phase, source_scales_t scale,
                     moments_t sky[RINGS])
{
    memset(sky, 0, RINGS * sizeof(*sky));
    for (int a = 0; a < BEARINGS; ++a) {
        const double az = (a + .5) * (2 * M_PI / BEARINGS), x = cos(az + phase),
                     y = sin(az + phase);
        modes_t modes;
        harmonics(cos(az), sin(az), modes);
        for (int i = 0; i < RINGS; ++i) {
            const double z = incident_z[i], r = sqrt(1 - z * z);
            double band[2];
            incident_bands(state, scale, (double[]){r * x, r * y, z}, band);
            for (int k = 0; k < MODES; ++k)
                for (int j = 0; j < 2; ++j)
                    for (int b = 0; b < 2; ++b)
                        sky[i].band[b][k][j] += band[b] * modes[k][j] / BEARINGS;
        }
    }
}

static void scatter(const moments_t sky[RINGS], interval_t site, const kernel_t lo,
                    const kernel_t hi, modes_t out[3])
{
    memset(out, 0, 3 * sizeof(*out));
    for (int i = 0; i < RINGS; ++i)
        for (int k = 0; k < MODES; ++k)
            for (int b = 0; b < 2; ++b)
                for (int c = 0; c < 3; ++c) {
                    const double v = gain * mix((double)lo[i][k][b][c], hi[i][k][b][c], site.t);
                    for (int j = 0; j < 2; ++j)
                        out[c][k][j] += v * sky[i].band[b][k][j];
                }
}

// Slant transmission is common to all directions on one altitude circle.
static double direct(const celestial_state_t *state, double z, spectrum_t flux)
{
    double ray[3];
    refraction_inv((double[]){sqrt(1 - z * z), 0, z}, state->pressure, state->temperature, ray);
    const optical_path_t p = scattering_path(state->air, state->elevation_m, ray[2]);
    memset(flux, 0, sizeof(spectrum_t));
    for (int w = 0; w < ARRAY_SIZE(source_xyz); ++w) {
        const float *d = optical_depth[w];
        const double t = exp(-(d[0] * p.gas + d[1] * p.aerosol + d[2] * p.ozone));
        for (int b = 0; b < 2; ++b)
            for (int c = 0; c < 3; ++c)
                flux[b][c] += t * source_xyz[w][b][c];
    }
    return ray[2];
}

static interval_t site_height(const celestial_state_t *s)
{
    return locate(site_km, ARRAY_SIZE(site_km), .001 * s->elevation_m);
}

double celestial_zenith(const celestial_state_t *s)
{
    // Only the azimuthal mean illuminates the zenith. Integrate Y
    // directly, avoiding the two-dimensional transform at each time.
    const double phase = atan2(s->sun[1], s->sun[0]);
    const interval_t h = site_height(s);
    const int top = ARRAY_SIZE(view_deg) - 1;
    const source_scales_t scale = source_scales(s);
    double indirect = 0;
    enum { N = 12 };
    for (int a = 0; a < N; ++a) {
        const double az = (a + .5) * (2 * M_PI / N) + phase, x = cos(az), y = sin(az);
        for (int i = 0; i < RINGS; ++i) {
            const double z = incident_z[i], r = sqrt(1 - z * z);
            double band[2];
            incident_bands(s, scale, (double[]){r * x, r * y, z}, band);
            const int16_t (*lo)[3] = upper[h.lo][top][i][0];
            const int16_t (*hi)[3] = upper[h.lo + 1][top][i][0];
            for (int b = 0; b < 2; ++b)
                indirect += band[b] * mix((double)lo[b][1], hi[b][1], h.t);
        }
    }
    spectrum_t t;
    direct(s, 1, t);
    double f;
    double value = zodiacal_brightness(s, (double[]){0, 0, 1}, &f);
    return 1e-6 * (scale.dust * value * mix(t[0][1], t[1][1], f) + gain * indirect / N);
}

// Uniform apparent elevation above horizontal, then two separate
// one-sided profiles for rays skimming the Earth and striking it.
void celestial_build(const celestial_state_t *s, celestial_field_t *field)
{
    const double phase = atan2(s->sun[1], s->sun[0]);
    const source_scales_t scale = source_scales(s);
    const interval_t site = site_height(s);
    const double h = clamp(.001 * s->elevation_m, limb_km[0], limb_km[ARRAY_SIZE(limb_km) - 1]);
    const interval_t limb = locate_limb(limb_km, ARRAY_SIZE(limb_km), h);
    moments_t sky[RINGS];
    incident(s, phase, scale, sky);
    modes_t air[ARRAY_SIZE(view_deg)][3], modes[CELESTIAL_AZ];
    for (int j = 0; j < ARRAY_SIZE(view_deg); ++j)
        scatter(sky, site, upper[site.lo][j], upper[site.lo + 1][j], air[j]);
    double x[CELESTIAL_AZ], y[CELESTIAL_AZ];
    for (int a = 0; a < CELESTIAL_AZ; ++a) {
        double az = a * (2 * M_PI / CELESTIAL_AZ);
        harmonics(cos(az), sin(az), modes[a]);
        x[a] = cos(az + phase);
        y[a] = sin(az + phase);
    }
    field->phase = phase;
    field->limb_z = s->limb_z;
    memset(field->irradiance, 0, sizeof(field->irradiance));
    const double step = M_PI_2 / (CELESTIAL_ROWS - 1);
    for (int j = -SKY_LIMB_ROWS; j < CELESTIAL_ROWS; ++j) {
        const int row = -1 - j;
        const bool open = row <= TANGENT;
        float (*dst)[3] = j < 0 ? field->limb[row] : field->sky[j];
        modes_t indirect[3];
        if (j < 0) {
            scatter(sky, limb, lower[limb.lo][row], lower[limb.lo + 1][row], indirect);
        } else {
            interval_t v = locate(view_deg, ARRAY_SIZE(view_deg), j * step / DEG);
            for (int c = 0; c < 3; ++c)
                for (int k = 0; k < MODES; ++k)
                    for (int d = 0; d < 2; ++d)
                        indirect[c][k][d] = mix(air[v.lo][c][k][d], air[v.lo + 1][c][k][d], v.t);
        }
        const double z = j < 0 ? s->limb_z * row / TANGENT : sin(j * step);
        spectrum_t flux = {0};
        const double u = open ? direct(s, z, flux) : 0;
        const double r = sqrt(fmax(0, 1 - u * u));
        // Exact cosine-weighted solid angle of a ring, including both caps.
        const double weight = j < 0 ? 0
                                    : M_PI / CELESTIAL_AZ *
                                          (pow(sin(fmin(M_PI_2, (j + .5) * step)), 2) -
                                           pow(sin(fmax(0, (j - .5) * step)), 2));
        for (int a = 0; a < CELESTIAL_AZ; ++a) {
            double f = 0;
            const double ray[3] = {r * x[a], r * y[a], u};
            const double dust = open ? scale.dust * zodiacal_brightness(s, ray, &f) : 0;
            const double galaxy = j >= 0 ? scale.galaxy * galactic_delta(&s->galaxy, ray) : 0;
            for (int c = 0; c < 3; ++c) {
                double scattered = indirect[c][0][0];
                if (j != CELESTIAL_ROWS - 1)
                    for (int k = 1; k < MODES; ++k)
                        scattered +=
                            indirect[c][k][0] * modes[a][k][0] + indirect[c][k][1] * modes[a][k][1];
                const double beam = dust * mix(flux[0][c], flux[1][c], f);
                dst[a][c] = 1e-6 * (beam + scattered);
                // A horizontal surface also intercepts direct Galactic light.
                field->irradiance[c] += weight * (dst[a][c] + 1e-6 * galaxy * flux[0][c]);
            }
        }
        memcpy(dst[CELESTIAL_AZ], dst[0], sizeof(dst[0]));
    }
}

static interval_t bearing(const celestial_field_t *field, double az)
{
    double a = (az - field->phase) * (CELESTIAL_AZ / (2 * M_PI));
    if (a < 0) a += CELESTIAL_AZ;
    if (a >= CELESTIAL_AZ) a -= CELESTIAL_AZ;
    return (interval_t){(int)a, a - (int)a};
}

void celestial_limb(const celestial_field_t *field, double az, int row, double xyz[3])
{
    const interval_t a = bearing(field, az);
    const float (*p)[3] = field->limb[row] + a.lo;
    for (int c = 0; c < 3; ++c)
        xyz[c] = mix(p[0][c], p[1][c], a.t);
}

double celestial_sample(const celestial_field_t *field, const double ray[3], double xyz[3])
{
    const interval_t a = bearing(field, atan2(ray[1], ray[0]));
    const double z = ray[2];
    const bool lower_sky = z < 0 && field->limb_z < 0;
    const double row = lower_sky ? fmin(1, z / field->limb_z) * TANGENT
                                 : asin(clamp(z, 0, 1)) * ((CELESTIAL_ROWS - 1) / M_PI_2);
    const int i = fmin((int)row, lower_sky ? TANGENT - 1 : CELESTIAL_ROWS - 2);
    const float (*rows)[CELESTIAL_AZ + 1][3] = lower_sky ? field->limb : field->sky;
    const float (*p)[3] = rows[i] + a.lo, (*q)[3] = rows[i + 1] + a.lo;
    double result[3];
    for (int c = xyz ? 0 : 1; c < (xyz ? 3 : 2); ++c)
        result[c] = mix(mix(p[0][c], p[1][c], a.t), mix(q[0][c], q[1][c], a.t), row - i);
    if (xyz) memcpy(xyz, result, sizeof(result));
    return result[1];
}
