/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once
#include "algos/sky-grid.h"

// A site snapshot. The azimuth-independent background combines the natural
// sky and scattered artificial light. Celestial, solar and lunar fields
// are directional and sampled separately. Y is cd/m² on the sky.
enum { NIGHT_STEPS = 128 };
typedef struct {
    double elevation_m, limb_z;
    float sky[NIGHT_STEPS + 1][3];  // uniform in sine of apparent altitude
    float limb[SKY_LIMB_ROWS][3]; // same two branches as scattering_limb
    float natural_limb_y[SKY_LIMB_ROWS]; // unilluminated reference for the horizon blend
    double irradiance[3];          // horizontal integral of sky XYZ, Y in lux
    double emission_delta[3];      // airglow change relative to the natural reference
    double artificial_xyz[3];      // artificial horizontal illuminance, Y in lux
    float artificial_zenith;       // slider increment, cd/m²
} night_sky_t;

// Scale the emitting layers only. The default is the annual night mean.
void night_sky_prepare(night_sky_t *sky, double elevation_m,
                       double limb_z, double emission_scale, float artificial_zenith);
float night_sky_sample(const night_sky_t *sky, double z, double xyz[3]);
