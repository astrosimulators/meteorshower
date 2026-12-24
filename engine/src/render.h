/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#ifndef RENDER_GL_H
#define RENDER_GL_H

#include <stdbool.h>
#include <stdint.h>
#include "json.h"


typedef struct renderer renderer_t;
typedef struct painter painter_t;
typedef struct point point_t;
typedef struct point_3d point_3d_t;
typedef struct uv_map uv_map_t;
typedef struct texture texture_t;
typedef struct projection projection_t;
typedef struct obj obj_t;

// TODO: document those functions.

renderer_t* render_create(void);

void render_prepare(renderer_t *rend,
                    const projection_t *proj,
                    const int fb_size[2], double scale);

void render_finish(renderer_t *rend);

void render_milky_way(renderer_t *rend, double exposure);
void render_sky_composite(renderer_t *rend, int flags);

void render_points_2d(renderer_t *rend, const painter_t *painter,
                      int n, const point_t *points);

void render_points_3d(renderer_t *rend, const painter_t *painter,
                      int n, const point_3d_t *points);

void render_quad(renderer_t *rend, const painter_t *painter,
                 int frame, int grid_size, const uv_map_t *map);

void render_text(renderer_t *rend, const painter_t *painter,
                 const char *text, const double win_pos[2],
                 const double view_pos[3],
                 int align, int effects, double size,
                 const double color[4], double angle,
                 double bounds[4]);

void render_line(renderer_t *rend, const painter_t *painter,
                 const double line[2][3], const double win[2][3]);

#endif // RENDER_GL_H
