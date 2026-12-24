/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef SCATTERING_H
#define SCATTERING_H

#include <stdbool.h>
#include "algos/extinction.h"
#include "algos/sky-grid.h"

optical_path_t scattering_path(extinction_site_t air, double elevation_m, double geometric_z);

// One observer and instant. The four neighbouring domes share angular axes.
// Elevations in metres, geometric source altitude in radians.
typedef struct {
    int index[4];
    double weight[4];
} scattering_grid_t;

typedef struct {
    scattering_grid_t dome;
    float scale;
    bool relight;  // Apply a spectral transform to the solar transfer field.
    double spectrum[9];
    double source_height;  // sine of the altitude used in the direction dot product
} scattering_t;

// Distances are normalized to the tangent length. The last sky and
// ground samples are different one-sided limits at the same direction.
typedef struct {
    scattering_grid_t grid;
    double dip_sine, nadir_distance;
} scattering_limb_t;

scattering_limb_t scattering_limb(const scattering_t *sky, double elevation);
double scattering_limb_radiance(const scattering_t *sky, const scattering_limb_t *limb,
                               int row, double azimuth_deg, double xz[2]);

// Source scale relative to the unextinguished reference Sun at V = -26.74.
// Lunar phase angle in radians, zero at full Moon.
void prepare_moonlight(scattering_t *sky, float elevation, float altitude,
                       float scale, double phase);
void prepare_sunlight(scattering_t *sky, float elevation, float altitude, float scale);
// Direct aerosol loss in magnitudes at 550 nm, along the source ray and
// at the zenith. Requires an active source.
double scattering_aerosol(const scattering_t *sky, double *vertical);
// Return cd/m² or lux respectively, with optional CIE X/Y and Z/Y.
double scattering_radiance(const scattering_t *sky, double height, double source_dot, double xz[2]);
// Native solver samples in degrees, including horizon, zenith and opposite meridian.
int scattering_view_axis(const float **degrees);
int scattering_azimuth_axis(const float **degrees);
double scattering_irradiance(const scattering_t *sky, double xz[2]);

// Effective broadband optical depth per km for local horizontal paths.
void scattering_local_extinction(double elevation, double depth[3]);
#endif
