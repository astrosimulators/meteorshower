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

typedef struct texture {
    uint32_t id;
    int ref;
    int w, h, tex_w, tex_h;
    int format;
} texture_t;

texture_t *texture_from_data(const void *data, int img_w, int img_h, int bpp,
                             int x, int y, int w, int h);
void texture_release(texture_t *tex);
