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
#include "painter.h"

// All three surveys and the panorama overviews use level-zero HiPS.
enum { HIPS_FACES = 12, HIPS_SIDE = 512, HIPS_PREVIEW_SIDE = 64 };
typedef struct hips hips_t;

hips_t *hips_create(const char *name);
bool hips_fill_overview(texture_t **faces, const void *data, int size);
texture_t *hips_texture(hips_t *hips, int pix, bool preview_only);
void hips_paint_tile(const painter_t *painter, int frame, int pix,
                     const double transf[4][4], int split, texture_t *tex);
void hips_render(hips_t *hips, const painter_t *painter);
