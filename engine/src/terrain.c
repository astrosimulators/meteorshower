/* SPDX-License-Identifier: AGPL-3.0-only */
#include "terrain.h"

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { SAMPLES = 128 };
struct terrain_profile {
    uint8_t depression[SAMPLES];
};

struct terrain_mask {
    const terrain_profile_t *profile;
    const uint32_t *cuts;
    int count;
    uint32_t data[];
};

const terrain_profile_t *terrain_profile(const terrain_mask_t *mask)
{
    return mask ? mask->profile : NULL;
}

// TRN1, little-endian profile size and transition count, then both arrays.
// Copy the validated payload from the panorama's shared upload buffer.
terrain_mask_t *terrain_decode(const uint32_t *data, size_t size)
{
    if (size < 12 || memcmp(data, "TRN1", 4)) return NULL;
    const uint32_t bytes = data[1], count = data[2];
    if ((bytes && bytes != SAMPLES) || !count || count > 12 * 512 * 512 ||
        size != 12 + bytes + count * 4) return NULL;
    const uint32_t *cuts = data + 3 + bytes / 4;
    for (uint32_t i = 0; i < count; i++)
        if (cuts[i] >= 12 * 512 * 512 || (i && cuts[i] <= cuts[i-1])) return NULL;

    terrain_mask_t *m = malloc(sizeof(*m) + size - 12);
    if (!m) return NULL;
    memcpy(m->data, data + 3, size - 12);
    m->profile = bytes ? (const terrain_profile_t *)m->data : NULL;
    m->cuts = m->data + bytes / 4;
    m->count = count;
    return m;
}

double terrain_lift(const terrain_profile_t *profile, double limb_z,
                    double north, double east)
{
    if (!profile) return 0;
    const double p = atan2(east, north) * (SAMPLES / (2 * M_PI)) + SAMPLES;
    const int i = (int)p;
    const double a = profile->depression[i % SAMPLES];
    const double b = profile->depression[(i + 1) % SAMPLES];
    const double depth = (a + (b - a) * (p - i)) * TERRAIN_Z_UNIT;
    return fmax(0, depth + limb_z);
}

// Translate the skyline intact. Return smoothly to the original photograph
// outside the horizon band, keeping the ground underfoot and the poles fixed.
static const double inner = TERRAIN_Z_LIMIT / 4;

double terrain_height(double up, double lift)
{
    const double t = fmin(1, fmax(0, (fabs(up) - inner) / (TERRAIN_Z_LIMIT - inner)));
    return up + lift * (1 - t * t * (3 - 2 * t));
}

double terrain_source_height(double up, double lift)
{
    // Invert the same monotone map for an occasional terrain hit test.
    if (!lift || fabs(up) >= TERRAIN_Z_LIMIT) return up;
    if (fabs(up - lift) <= inner) return up - lift;
    double lo = up - lift, hi = up;
    for (int i = 0; i < 24; i++) {
        const double mid = (lo + hi) * .5;
        if (terrain_height(mid, lift) < up) lo = mid;
        else hi = mid;
    }
    return (lo + hi) * .5;
}

static int texel(double uv)
{
    return (int)fmin(511, fmax(0, floor(uv * 512)));
}

bool terrain_blocked(const terrain_mask_t *mask, double limb_z, double azimuth, double up)
{
    if (!mask || up >= TERRAIN_Z_LIMIT) return false;
    if (up <= -TERRAIN_Z_LIMIT) return true;
    const terrain_profile_t *p = mask->profile;
    const double lift = p ? terrain_lift(p, limb_z, cos(azimuth), sin(azimuth)) : 0;
    // Invert the renderer's HEALPix map in the equatorial belt. The
    // photograph mirrors east and its rows run along the second axis.
    const double h = terrain_source_height(up, lift);
    const double x = -azimuth * (4 / M_PI);
    const double y = 1.5 * h;
    int sector = (int)floor(x * .5 + .5);
    double offset = x - 2 * sector;
    int face = 4 + (sector & 3);
    double center = .5;
    if (fabs(offset) + fabs(y) > 1) {
        sector = (int)floor(x * .5);
        face = (h < 0 ? 8 : 0) + (sector & 3);
        offset = x - (2 * sector + 1);
        center = h < 0 ? 1 : 0;
    }
    const int u = texel(center + (y - offset) * .5);
    const int v = texel(center + (y + offset) * .5);
    const uint32_t pixel = (face * 512 + v) * 512 + u;
    int lo = 0, hi = mask->count;
    while (lo < hi) {
        const int mid = (lo + hi) / 2;
        if (pixel < mask->cuts[mid]) hi = mid;
        else lo = mid + 1;
    }
    return (lo & 1) != 0;
}

double terrain_clear_fraction(const terrain_mask_t *mask, double limb_z,
                              const double dir[3], double radius,
                              const double sun[3])
{
    if (!mask || dir[2] - radius >= TERRAIN_Z_LIMIT) return 1;
    if (dir[2] + radius <= limb_z) return 0;
    const double az = atan2(dir[1], dir[0]);
    const double c = sqrt(1 - dir[2]*dir[2]);
    // Integrate chords parallel to the solar axis, restricting both
    // numerator and denominator to the part already above the Earth.
    double phase = -1, along = 1, vertical = 0;
    if (sun) {
        phase = fmax(-1, fmin(1, dir[0]*sun[0] + dir[1]*sun[1] + dir[2]*sun[2]));
        const double norm = c * sqrt(fmax(1e-20, 1 - phase*phase));
        along = (dir[0]*sun[1] - dir[1]*sun[0]) / norm;
        vertical = (sun[2] - phase*dir[2]) / norm;
        if (norm < 1e-8) { along = 1; vertical = 0; }
    }
    double clear = 0, total = 0;
    const int steps = 16;
    for (int i = 0; i < steps; ++i) {
        const double y = (2*i + 1.0) / steps - 1;
        const double half = sqrt(1 - y*y);
        for (int j = 0; j < steps; ++j) {
            const double x = half * (phase + (1 - phase) * (j + .5) / steps);
            const double up = dir[2] + c * radius * (vertical*x + along*y);
            if (up < limb_z) continue;
            const double a = az + radius * (along*x - vertical*y) / c;
            total += half;
            if (!terrain_blocked(mask, limb_z, a, up)) clear += half;
        }
    }
    return total > 0 ? clear / total : 0;
}
