/* SPDX-License-Identifier: AGPL-3.0-only */
#include "meteor_illumination.h"
#include "algos/photometry.h"
#include "algos/interval.h"
#include "algos/fireball-data.h"

// Only the atmosphere varies by site. Keep the immutable transfer for
// occupied height/elevation cells across frames, including during pans.
typedef struct {
    float gain[FLASH_VIEWS][FLASH_ORDER + 1][3];
    double diffuse[3], site;
    bool valid;
} transfer_t;

static const transfer_t *transfer(int bin, double site)
{
    static transfer_t cache[FLASH_BINS];
    transfer_t *entry = cache + bin;
    if (entry->valid && entry->site == site) return entry;
    const interval_t h = locate(flash_site, ARRAY_SIZE(flash_site), site);
    const int row = bin * ARRAY_SIZE(flash_site) + h.lo;
    memset(entry, 0, sizeof(*entry));
    entry->site = site;
    entry->valid = true;
    for (int k = 0; k < ARRAY_SIZE(flash_modes); ++k) {
        const float scale = mix(flash_coefficients[row][k], flash_coefficients[row+1][k], h.t);
        const int16_t *mode = flash_modes[k];
        for (int i = 0; i < FLASH_VIEWS; ++i)
            for (int n = 0; n <= FLASH_ORDER; ++n)
                for (int c = 0; c < 3; ++c)
                    entry->gain[i][n][c] += scale * *mode++;
    }
    // Azimuth is undefined at either pole. Remove residual SVD error
    // there so the nonconstant terms tend to zero from all bearings.
    const bool overhead = (bin + 1) % ARRAY_SIZE(flash_source) == 0;
    for (int i = overhead ? 0 : FLASH_VIEWS - 1; i < FLASH_VIEWS; ++i)
        memset(&entry->gain[i][1], 0, FLASH_ORDER * sizeof(entry->gain[i][1]));
    // Only the azimuthal mean contributes to the open horizontal plane.
    for (int i = 0; i < FLASH_VIEWS; ++i)
        for (int c = 0; c < 3; ++c)
            entry->diffuse[c] += flash_weight[i] * entry->gain[i][0][c];
    return entry;
}

void meteor_illumination_begin(meteor_illumination_t *light, double elevation_km)
{
    light->elevation_km = elevation_km;
    light->count = 0;
    memset(light->horizontal, 0, sizeof(light->horizontal));
    memset(light->used, 0, sizeof(light->used));
    memset(light->sky, 0, sizeof(light->sky));
}

static void harmonics(const double d[3], double cosine[], double sine[])
{
    const double r = sqrt(d[0]*d[0] + d[1]*d[1]);
    const double x = r > 0 ? d[0]/r : 0, y = r > 0 ? d[1]/r : 0;
    cosine[0] = x;
    sine[0] = y;
    for (int i = 1; i < FLASH_ORDER; ++i) {
        cosine[i] = x * cosine[i-1] - y * sine[i-1];
        sine[i] = y * cosine[i-1] + x * sine[i-1];
    }
}

double meteor_illumination_add(meteor_illumination_t *light, const double d[3],
                               const double p[3], double lux, const double encoded[3],
                               const double vacuum[3])
{
    // Direct beam received at this site. A source in the visible dip
    // can illuminate the atmosphere but misses an upward-facing plane.
    double ground[3];
    for (int c = 0; c < 3; ++c) ground[c] = encoded[c] * encoded[c];
    const double y = light_luminance(ground);
    for (int c = 0; c < 3; ++c)
        ground[c] = lux * fmax(0, d[2]) * (y > 0 ? ground[c] / y : 1);

    // Spherical height, not the vertical component of the topocentric ray.
    const double z = 6371 + light->elevation_km + p[2];
    const double altitude = sqrt(p[0]*p[0] + p[1]*p[1] + z*z) - 6371;
    const double tangent = d[2] / (1 + sqrt(fmax(0, 1 - d[2]*d[2])));
    const interval_t a = locate(flash_height, ARRAY_SIZE(flash_height), altitude);
    const interval_t b = locate(flash_source, ARRAY_SIZE(flash_source), tangent);
    double cosine[FLASH_ORDER], sine[FLASH_ORDER];
    harmonics(d, cosine, sine);
    for (int i = 0; i < 2; ++i) {
        for (int j = 0; j < 2; ++j) {
            const double weight = (i ? a.t : 1 - a.t) * (j ? b.t : 1 - b.t);
            if (weight == 0) continue;
            const int index = (a.lo + i) * ARRAY_SIZE(flash_source) + b.lo + j;
            flash_row_t *bin = &light->bins[index];
            if (!light->used[index]) {
                light->used[index] = true;
                light->active[light->count++] = index;
                memset(bin, 0, sizeof(*bin));
            }
            const transfer_t *field = transfer(index, light->elevation_km);
            for (int c = 0; c < 3; ++c) {
                const double power = vacuum[c] * weight;
                ground[c] += power * field->diffuse[c];
                bin->mean[c] += power;
                for (int n = 0; n < FLASH_ORDER; ++n) {
                    bin->cosine[n][c] += power * cosine[n];
                    bin->sine[n][c] += power * sine[n];
                }
            }
        }
    }
    for (int c = 0; c < 3; ++c) light->horizontal[c] += ground[c];
    return light_luminance(ground);
}

void meteor_illumination_finish(meteor_illumination_t *light)
{
    for (int k = 0; k < light->count; ++k) {
        const int index = light->active[k];
        const flash_row_t *bin = &light->bins[index];
        const transfer_t *field = transfer(index, light->elevation_km);
        for (int i = 0; i < FLASH_VIEWS; ++i) {
            flash_row_t *out = &light->sky[i];
            for (int c = 0; c < 3; ++c) {
                out->mean[c] += bin->mean[c] * field->gain[i][0][c];
                for (int n = 0; n < FLASH_ORDER; ++n) {
                    const double gain = field->gain[i][n+1][c];
                    out->cosine[n][c] += bin->cosine[n][c] * gain;
                    out->sine[n][c] += bin->sine[n][c] * gain;
                }
            }
        }
    }
}

void meteor_scatter(const meteor_illumination_t *light, const double d[3], double rgb[3])
{
    const interval_t h = locate(flash_view, FLASH_VIEWS, d[2]);
    const flash_row_t *a = light->sky + h.lo, *b = a + 1;
    double cosine[FLASH_ORDER], sine[FLASH_ORDER];
    harmonics(d, cosine, sine);
    for (int c = 0; c < 3; ++c) {
        double value = mix(a->mean[c], b->mean[c], h.t);
        for (int n = 0; n < FLASH_ORDER; ++n) {
            value += cosine[n] * mix(a->cosine[n][c], b->cosine[n][c], h.t)
                   + sine[n] * mix(a->sine[n][c], b->sine[n][c], h.t);
        }
        rgb[c] = value;
    }
}
