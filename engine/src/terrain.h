/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef SWE_TERRAIN_H
#define SWE_TERRAIN_H
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct terrain_mask terrain_mask_t;
// Free the returned object when discarding the associated photograph.
terrain_mask_t *terrain_decode(const uint32_t *data, size_t size);
bool terrain_blocked(const terrain_mask_t *mask, double limb_z, double azimuth, double up);
// Fraction of the projected sunlit surface clear of local foreground.
// The atmospheric path and Earth-limb fraction are independent inputs.
double terrain_clear_fraction(const terrain_mask_t *mask, double limb_z,
                              const double dir[3], double radius,
                              const double sun[3]);

// Fixed panorama geometry. The observer determines how far below the
// horizontal the photograph can extend before the Earth blocks the view.
// One equatorial texel spans 1/768 in sine altitude. Profiles
// encode a quarter texel per unit, in an unsigned byte.
#define TERRAIN_Z_UNIT (1. / (4 * 768))
#define TERRAIN_Z_LIMIT (1. / 3)
#define TERRAIN_MAX_ANGLE .09 // bounds asin(z + 255 units) - asin(z) in this belt

typedef struct terrain_profile terrain_profile_t;
const terrain_profile_t *terrain_profile(const terrain_mask_t *mask);
double terrain_lift(const terrain_profile_t *profile, double limb_z,
                    double north, double east);
double terrain_height(double up, double lift);
double terrain_source_height(double up, double lift);

#endif
