/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

// Pinned ESA Hipparcos selection. See tools/star_catalog.py for HIP2.
enum { HIP_COUNT = 15527, HIP_TILES = 12 + 48, HIP_LIMIT = 1 << 17 };
typedef struct {
    uint32_t hip;
    float vmag, ra, de, plx, bv;
} hip_record_t;

typedef struct {
    uint16_t start[HIP_TILES + 1];
    hip_record_t rows[HIP_COUNT];
} hip_catalog_t;

// No partial results. Caller frees the returned catalog.
hip_catalog_t *hip_decode(const void *data, size_t size);
