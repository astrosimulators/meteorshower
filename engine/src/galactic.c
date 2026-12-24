/* SPDX-License-Identifier: AGPL-3.0-only */
#include "galactic.h"
#include "utils/utils.h"
#include <math.h>

const galactic_map_t *galactic_catalog;

bool galactic_register(const galactic_map_t *map, size_t size)
{
    if (!map || galactic_catalog || size != sizeof(*map)) return false;
    galactic_catalog = map;
    return true;
}

double galactic_delta(const galactic_source_t *source, const double ray[3])
{
    double p[3];
    for (int i = 0; i < 3; ++i)
        p[i] = ray[0] * source->to_icrs[0][i] + ray[1] * source->to_icrs[1][i] +
               ray[2] * source->to_icrs[2][i];

    // Dominant axis selects a face. The other two follow in cyclic order.
    int k = fabs(p[0]) > fabs(p[1]) ? 0 : 1;
    if (fabs(p[2]) > fabs(p[k])) k = 2;
    const int face = 2 * k + (p[k] < 0);
    const double scale = (.5 * GALACTIC_SIDE) / fabs(p[k]);
    const double u = .5 * GALACTIC_SIDE + scale * p[(k + 1) % 3];
    const double v = .5 * GALACTIC_SIDE + scale * p[(k + 2) % 3];
    const int i = clamp(u, 0, GALACTIC_SIDE - 1);
    const int j = clamp(v, 0, GALACTIC_SIDE - 1);
    const int16_t *lo = (*source->map)[face][j] + i;
    const int16_t *hi = (*source->map)[face][j + 1] + i;
    return mix(mix((double)lo[0], lo[1], u - i), mix((double)hi[0], hi[1], u - i), v - j) / 64;
}
