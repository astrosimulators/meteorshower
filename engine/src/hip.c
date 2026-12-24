/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.
#include "hip.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <zlib.h>

// WebAssembly and the offline packer use little-endian binary32.
_Static_assert(sizeof(hip_record_t) == 24 && HIP_COUNT < UINT16_MAX,
               "Unexpected HIP2 layout");

static bool unpack(hip_catalog_t *out, const uint8_t *bytes)
{
    const uint16_t *counts = (const uint16_t *)bytes;
    const uint8_t *columns = bytes + HIP_TILES * sizeof(*counts);
    uint8_t *rows = (uint8_t *)out->rows;
    for (size_t j = 0; j < sizeof(hip_record_t); j++)
        for (int i = 0; i < HIP_COUNT; i++)
            rows[i*sizeof(hip_record_t) + j] = columns[j*HIP_COUNT + i];

    uint8_t seen[HIP_LIMIT / 8] = {0};
    out->start[0] = 0;
    for (int t = 0; t < HIP_TILES; t++) {
        int end = out->start[t] + counts[t];
        if ((t < 12 && !counts[t]) || end > HIP_COUNT) return false;
        out->start[t+1] = end;
        for (int i = out->start[t]; i < end; i++) {
            const hip_record_t *r = &out->rows[i];
            const unsigned id = r->hip;
            if (!id || id >= HIP_LIMIT || (seen[id/8] & (1 << (id%8))) ||
                !isfinite(r->vmag) || !isfinite(r->ra) || !isfinite(r->de) ||
                !isfinite(r->plx) || !isfinite(r->bv) ||
                (i > out->start[t] && r->vmag < out->rows[i-1].vmag))
                return false;
            seen[id/8] |= 1 << (id%8);
        }
    }
    return out->start[HIP_TILES] == HIP_COUNT;
}

hip_catalog_t *hip_decode(const void *data, size_t size)
{
    if (!data || size <= 4 || memcmp(data, "HIP2", 4)) return NULL;
    const size_t expected = 2*HIP_TILES + HIP_COUNT*sizeof(hip_record_t);
    uLongf length = expected;
    uLong input = size - 4;
    uint8_t *bytes = malloc(expected);
    if (!bytes) return NULL;
    hip_catalog_t *out = NULL;
    if (uncompress2(bytes, &length, (const Bytef *)data+4, &input) == Z_OK &&
        length == expected && input == size-4) {
        out = malloc(sizeof(*out));
        if (out && !unpack(out, bytes)) {
            free(out);
            out = NULL;
        }
    }
    free(bytes);
    return out;
}
