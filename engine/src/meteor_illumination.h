/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef METEOR_ILLUMINATION_H
#define METEOR_ILLUMINATION_H
#include <stdbool.h>

// Real Fourier coefficients. Each source contributes a rotated, even
// field. Only the sum is evaluated at the vertices of the sky mesh.
enum { FLASH_ORDER = 20, FLASH_VIEWS = 19, FLASH_BINS = 161 };
typedef struct { double mean[3], cosine[FLASH_ORDER][3], sine[FLASH_ORDER][3]; } flash_row_t;
typedef struct {
    double horizontal[3]; // direct plus diffuse, Y in lux
    double elevation_km;
    flash_row_t sky[FLASH_VIEWS];
    flash_row_t bins[FLASH_BINS];
    int active[FLASH_BINS], count;
    bool used[FLASH_BINS];
} meteor_illumination_t;

// Begin each exposure, accumulate every contributing source, then resolve
// once. The return value is this source's horizontal illuminance in lux.
void meteor_illumination_begin(meteor_illumination_t *light, double elevation_km);
double meteor_illumination_add(meteor_illumination_t *light, const double direction[3],
                               const double position[3], double lux, const double encoded[3],
                               const double vacuum[3]);
void meteor_illumination_finish(meteor_illumination_t *light);
void meteor_scatter(const meteor_illumination_t *light, const double direction[3], double rgb[3]);

#endif
