/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef SKY_DOME_H
#define SKY_DOME_H

#include "skycolor.h"
#include "algos/sky-grid.h"

// Linear RGB contribution of directional sky light, after the ambient observer response.
// Longitude wraps. Row zero is horizontal and the last row is the zenith.
typedef float sky_dome_t[DOME_ROWS][DOME_COLUMNS][4];

// Optional second output is incident linear RGB in units of 16 cd/m²,
// independent of observer adaptation. Both use the same angular grid.
// Returns the azimuth of the first column in radians.
double sky_dome_build(const skybrightness_t *sky, const sky_exposure_t *meter,
                      const double sun[3], const double moon[3], double width,
                      sky_dome_t pixels, sky_dome_t incident);

#endif
