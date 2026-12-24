/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

// Signed departure from the all-sky mean. Adjacent faces share edge nodes.
enum { GALACTIC_SIDE = 32 };
typedef int16_t galactic_map_t[6][GALACTIC_SIDE + 1][GALACTIC_SIDE + 1];
extern const galactic_map_t *galactic_catalog;
bool galactic_register(const galactic_map_t *map, size_t size);

typedef struct {
    double to_icrs[3][3]; // ICRS vectors of the local geometric axes.
    const galactic_map_t *map;
} galactic_source_t;

// Incident integrated starlight + Galactic dust in V-equivalent µcd/m².
double galactic_delta(const galactic_source_t *source, const double ray[3]);
