/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Modified 2026-12-18 to bound registered panorama tiles.

#include "swe.h"
#include "render.h"

#include <float.h>


// Test if a shape in clipping coordinates is clipped or not.
static bool is_clipped(int n, double (*pos)[4])
{
    // The six planes equations:
    const int P[6][4] = {
        {-1, 0, 0, -1}, {1, 0, 0, -1},
        {0, -1, 0, -1}, {0, 1, 0, -1},
        {0, 0, -1, -1}, {0, 0, 1, -1}
    };
    int i, p;
    for (p = 0; p < 6; p++) {
        for (i = 0; i < n; i++) {
            if (    P[p][0] * pos[i][0] +
                    P[p][1] * pos[i][1] +
                    P[p][2] * pos[i][2] +
                    P[p][3] * pos[i][3] <= 0) {
                break;
            }
        }
        if (i == n) // All the points are outside a clipping plane.
            return true;
    }
    return false;
}

/*
 * Function: compute_viewport_cap
 * Compute the viewport cap (in given frame).
 */
static void compute_viewport_cap(painter_t *painter, int frame)
{
    int i;
    double p[4][3];
    double c[3];
    const double w = painter->proj->window_size[0];
    const double h = painter->proj->window_size[1];
    double max_sep = 0;
    double* cap = painter->clip_info[frame].bounding_cap;
    bool r;

    painter_unproject(painter, frame, VEC(w / 2, h / 2), cap);
    assert(vec3_is_normalized(cap));

    #define MARGIN 0
    r  = painter_unproject(painter, frame, VEC(MARGIN, MARGIN), p[0]);
    r &= painter_unproject(painter, frame, VEC(w - MARGIN, MARGIN), p[1]);
    r &= painter_unproject(painter, frame, VEC(w - MARGIN, h - MARGIN), p[2]);
    r &= painter_unproject(painter, frame, VEC(MARGIN, h - MARGIN), p[3]);
    if (!r) max_sep = M_PI;

    // Compute max separation from all corners.
    for (i = 0; i < 4; i++) {
        assert(vec3_is_normalized(p[i]));
        max_sep = fmax(max_sep, vec3_sep(cap, p[i]));
    }
    cap[3] = cos(max_sep);

    // Compute side caps
    if (max_sep > M_PI_2)
        return;

    painter->clip_info[frame].nb_viewport_caps = 4;
    for (i = 0; i < 4; i++) {
        vec3_cross(p[i], p[(i + 1) % 4], c);
        vec3_normalize(c, c);
        vec3_copy(c, painter->clip_info[frame].viewport_caps[i]);
        if (!cap_contains_vec3(painter->clip_info[frame].viewport_caps[i], cap))
            vec3_mul(-1, painter->clip_info[frame].viewport_caps[i],
                         painter->clip_info[frame].viewport_caps[i]);
    }
}

static void compute_sky_cap(const observer_t *obs, int frame, double cap[4])
{
    double p[3] = {0, 0, 1};
    convert_frame(obs, FRAME_OBSERVED, frame, true, p, cap);
    cap[3] = frame >= FRAME_OBSERVED ? obs->limb.apparent_z : obs->limb.geometric_z;
    // Differential annual aberration can move the edge of a catalog
    // tile by up to twice 20.5 arcsec. Test its stars individually later.
    if (frame == FRAME_ASTROM) cap[3] = fmax(-1, cap[3] - 42 * DD2R / 3600);
}

void painter_update_clip_info(painter_t *painter)
{
    int i;
    for (i = 0; i < FRAMES_NB ; ++i) {
        compute_viewport_cap(painter, i);
        compute_sky_cap(painter->obs, i, painter->clip_info[i].sky_cap);
    }
}

int paint_prepare(painter_t *painter)
{
    int i;

    for (i = 0; i < ARRAY_SIZE(painter->textures); i++)
        mat3_set_identity(painter->textures[i].mat);

    render_prepare(painter->rend, painter->proj, painter->fb_size,
                   painter->pixel_scale);
    return 0;
}

int paint_finish(const painter_t *painter)
{
    render_finish(painter->rend);
    return 0;
}

/*
 * Set the current painter texture.
 *
 * Parameters:
 *   painter    - A painter struct.
 *   slot       - The texture slot we want to set.  Can be one of:
 *                PAINTER_TEX_COLOR.
 *   uv_mat     - The transformation to the uv coordinates to get the part
 *                of the texture we want to use.  NULL default to the
 *                identity matrix, that is the full texture.
 */
void painter_set_texture(painter_t *painter, int slot, texture_t *tex,
                         const double uv_mat[3][3])
{
    assert(!painter->textures[slot].tex);
    painter->textures[slot].tex = tex;
    mat3_set_identity(painter->textures[slot].mat);
    mat3_copy(uv_mat ?: mat3_identity, painter->textures[slot].mat);
}


int paint_2d_points(const painter_t *painter, int n, const point_t *points)
{
    render_points_2d(painter->rend, painter, n, points);
    return 0;
}

int paint_3d_points(const painter_t *painter, int n, const point_3d_t *points)
{
    render_points_3d(painter->rend, painter, n, points);
    return 0;
}

int paint_quad(const painter_t *painter,
               int frame,
               const uv_map_t *map,
               int grid_size)
{
    if (painter->color[3] == 0.0) return 0;

    render_quad(painter->rend, painter, frame, grid_size, map);
    return 0;
}

int paint_text_bounds(const painter_t *painter, const char *text,
                      const double pos[2], int align, int effects,
                      double size, double bounds[4])
{
    render_text(painter->rend, painter, text, pos, NULL, align, effects, size,
                painter->color, 0, bounds);
    return 0;
}

int paint_text(const painter_t *painter, const char *text,
               const double win_pos[2], const double view_pos[3],
               int align, int effects, double size,
               double angle)
{
    render_text(painter->rend, painter, text, win_pos, view_pos, align, effects,
                size, painter->color, angle, NULL);
    return 0;
}

// Each guide edge is an independent segment with a gap at its stars.
void paint_line(const painter_t *painter, int frame, const double line[2][4])
{
    double pos[2][3], win[2][3];
    for (int i = 0; i < 2; i++) {
        double view[4];
        convert_framev4(painter->obs, frame, FRAME_VIEW, line[i], view);
        vec3_copy(view, pos[i]);
        if (!project_to_win(painter->proj, view, win[i])) return;
    }
    render_line(painter->rend, painter, pos, win);
}

bool painter_is_cap_clipped(const painter_t *painter, int frame,
                            const double cap[4])
{
    return painter_is_source_clipped(painter, frame, cap, cap[3]);
}

bool painter_is_source_clipped(const painter_t *painter, int frame,
                               const double cap[4], double physical_cos_radius)
{
    int i;
    if (!cap_intersects_cap(painter->clip_info[frame].bounding_cap, cap))
        return true;

    if (painter->flags & PAINTER_HIDE_BELOW_HORIZON) {
        const double physical[] = {cap[0], cap[1], cap[2], physical_cos_radius};
        if (!cap_intersects_cap(painter->clip_info[frame].sky_cap, physical))
            return true;
    }

    const typeof (painter->clip_info[frame]) *clipinfo =
            &painter->clip_info[frame];
    if (clipinfo->nb_viewport_caps > 0) {
        for (i = 0; i < clipinfo->nb_viewport_caps; ++i) {
            if (!cap_intersects_cap(clipinfo->viewport_caps[i], cap)) {
                // LOG_E("clipped cap!");
                return true;
            }
        }
    }
    return false;
}

bool painter_is_point_clipped_fast(const painter_t *painter, int frame,
                                   const double pos[3], bool is_normalized)
{
    double v[3];
    int i;
    vec3_copy(pos, v);
    if (!is_normalized)
        vec3_normalize(v, v);
    if (!cap_contains_vec3(painter->clip_info[frame].bounding_cap, v))
        return true;
    if ((painter->flags & PAINTER_HIDE_BELOW_HORIZON) &&
         !cap_contains_vec3(painter->clip_info[frame].sky_cap, v))
        return true;
    const typeof (painter->clip_info[frame]) *clipinfo =
            &painter->clip_info[frame];
    if (clipinfo->nb_viewport_caps > 0) {
        for (i = 0; i < clipinfo->nb_viewport_caps; ++i) {
            if (!cap_contains_vec3(clipinfo->viewport_caps[i], v)) {
                return true;
            }
        }
    }
    return false;
}

bool painter_is_quad_clipped(const painter_t *painter, int frame,
                             const uv_map_t *map)
{
    double corners[4][4];
    double quad[4][4], normals[4][3];
    double p[4][4];
    double bounding_cap[4];
    int i;
    int order = map->order;

    uv_map_get_bounding_cap(map, bounding_cap);
    if ((painter->flags & PAINTER_TERRAIN) && painter->terrain) {
        // Include the maximum representable shift at the skyline. Tiles
        // here are level zero, so no unregistered corner test is needed.
        bounding_cap[3] = cos(acos(bounding_cap[3]) + TERRAIN_MAX_ANGLE);
    }
    assert(vec3_is_normalized(bounding_cap));
    if (painter_is_cap_clipped(painter, frame, bounding_cap))
        return true;
    if (order < 2)
        return false;

    uv_map_grid(map, 1, corners, normals);
    for (i = 0; i < 4; i++) {
        vec3_copy(corners[i], quad[i]);
        quad[i][3] = 1.0;
        convert_framev4(painter->obs, frame, FRAME_VIEW, quad[i], quad[i]);
        project_to_clip(painter->proj, quad[i], p[i]);
        assert(!isnan(p[i][0]));
    }
    return is_clipped(4, p);
}

static bool painter_is_planet_quad_clipped(const painter_t *painter, int frame,
                                           const uv_map_t *map)
{
    double corners[4][4];
    double quad[4][4], normals[4][3], normal[4];
    double p[4][4], direction[3];
    uv_map_t children[4];
    int i;
    int order = map->order;

    // At too low orders, the tiles are too distorted which can give false
    // positive, so we check the children in that case.
    if (order < 2) {
        uv_map_subdivide(map, children);
        for (i = 0; i < 4; i++) {
            if (!painter_is_planet_quad_clipped(painter, frame, &children[i]))
                return false;
        }
        return true;
    }

    uv_map_grid(map, 1, corners, normals);
    for (i = 0; i < 4; i++) {
        vec3_copy(corners[i], quad[i]);
        quad[i][3] = 1.0;
        convert_framev4(painter->obs, frame, FRAME_VIEW, quad[i], quad[i]);
        project_to_clip(painter->proj, quad[i], p[i]);
        assert(!isnan(p[i][0]));
    }
    if (is_clipped(4, p)) return true;

    /*
     * For planet tiles, we also do culling test.  Since the quad is not
     * plane, to prevent error, we only do it at level > 1, and we check the
     * normal of the four corners.
     *
     * Because of the projection distortion, we test not by checking
     * the view z value, but with the dot product of the normal and the
     * direction vector to the middle of the planet.
     */
    if (order > 1) {
        vec3_copy((*map->transf)[3], direction);
        vec3_normalize(direction, direction);
        convert_frame(painter->obs, frame, FRAME_VIEW, true,
                      direction, direction);
        for (i = 0; i < 4; i++) {
            vec3_copy(normals[i], normal);
            normal[3] = 0.0;
            vec3_normalize(normal, normal);
            convert_frame(painter->obs, frame, FRAME_VIEW, true,
                          normal, normal);
            if (vec3_dot(normal, direction) < 0) return false;
        }
        return true;
    }

    return false;
}

bool painter_is_healpix_clipped(const painter_t *painter, int frame,
                                int order, int pix)
{
    uv_map_t map;
    uv_map_init_healpix(&map, order, pix, false, false);
    return painter_is_quad_clipped(painter, frame, &map);
}

bool painter_is_planet_healpix_clipped(const painter_t *painter,
                                       const double transf[4][4],
                                       int order, int pix)
{
    uv_map_t map;
    uv_map_init_healpix(&map, order, pix, false, false);
    map.transf = (const void*)transf;
    return painter_is_planet_quad_clipped(painter, FRAME_ICRF, &map);
}

/*
 * Check if a position in windows coordinates is visible or not.
 */
static bool is_visible_win(const double pos[3], const double win_size[2])
{
    return pos[0] >= 0 && pos[0] < win_size[0] &&
           pos[1] >= 0 && pos[1] < win_size[1] &&
           pos[2] >= 0 && pos[2] <= 1;
}

bool painter_project(const painter_t *painter, int frame,
                     const double pos[3], bool at_inf, bool clip_first,
                     double win_pos[2]) {
    double v[3];
    if (clip_first) {
        if (painter_is_point_clipped_fast(painter, frame, pos, at_inf))
            return false;
    }
    convert_frame(painter->obs, frame, FRAME_VIEW, at_inf, pos, v);
    if (!project_to_win(painter->proj, v, v))
        return false;
    vec2_copy(v, win_pos);
    return is_visible_win(v, painter->proj->window_size);
}

bool painter_unproject(const painter_t *painter, int frame,
                     const double win_pos[2], double pos[3]) {
    double p[4] = {win_pos[0], win_pos[1], 0};
    bool ret;
    ret = unproject(painter->proj, p, p);
    vec3_normalize(p, p);
    convert_frame(painter->obs, FRAME_VIEW, frame, true, p, pos);
    return ret;
}
