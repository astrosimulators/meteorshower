/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20. The viewer, meteor camera and shaders share a
// stereographic lens. The public field is measured on the short side.
#include "swe.h"
#include <float.h>

/*
 * Stereographic projection.
 *
 *                    -z ^              x' = 2 * tan(θ / 2)
 *                       |                 = 2 * x / (1 - z)
 *    -------------------+------------+------
 *                   ,---|---.       /
 *                ,-'    |    `-.   /
 *              ,'       |       `./ x,z
 *             /         |     .' /\
 *            /          | θ .'  /  \
 *           ;           | .'   /    :
 *           |           X ----/-----|-----> x
 *           :                /      ;
 *            \              /      /
 *             \            /      /
 *              `.         /     ,'
 *                '-.     /   ,-'
 *                   `---+---'
 *                      z = 1
 *
 *
 */

static bool proj_stereographic_project(const double v[3], double out[3])
{
    double d, one_over_h;

    d = vec3_norm(v);
    vec3_mul(1. / d, v, out);
    // Discountinuity case.
    if (out[2] == 1.0) {
        memset(out, 0, 3 * sizeof(double));
        return false;
    }
    one_over_h = 1.0 / (0.5 * (1.0 - out[2]));
    out[0] *= one_over_h;
    out[1] *= one_over_h;
    out[2] = -1;
    vec3_mul(d, out, out);
    return true;
}

static bool proj_stereographic_backward(const double v[3], double out[3])
{
    double lqq;
    double p[3] = {0};
    vec2_copy(v, p);
    lqq = 0.25 * (p[0] * p[0] + p[1] * p[1]);
    p[2] = lqq - 1.0;
    vec3_mul(1.0 / (lqq + 1.0), p, out);
    return true;
}

void projection_init(projection_t *p, double fov, double w, double h)
{
    const double aspect = w / h;
    p->window_size[0] = w;
    p->window_size[1] = h;
    p->fovy = aspect < 1 ? 4 * atan(tan(fov / 4) / aspect) : fov;
    const double fovy2 = 2 * atan(2 * tan(p->fovy / 4));
    mat4_inf_perspective(p->mat, fovy2 * DR2D, aspect, 5 * DM2AU);
}

bool project_to_clip(const projection_t *proj, const double input[3],
                     double out[4])
{
    double p[4];
    bool ret;
    ret = proj_stereographic_project(input, p);
    p[3] = 1.0;
    mat4_mul_vec4(proj->mat, p, out);
    return ret;
}

bool project_to_win(const projection_t *proj, const double input[3],
                    double out[3])
{
    double p[4];
    vec3_copy(input, p);
    proj_stereographic_project(p, p);
    p[3] = 1.0;
    mat4_mul_vec4(proj->mat, p, p);
    if (!p[3]) return false;
    vec3_mul(1.0 / p[3], p, p);
    out[0] = (+p[0] + 1) / 2 * proj->window_size[0];
    out[1] = (-p[1] + 1) / 2 * proj->window_size[1];
    out[2] = (p[2] + 1) / 2;
    return true;
}

bool project_to_win_xy(const projection_t *proj, const double input[3],
                       double out[2])
{
    double win[3];
    if (!project_to_win(proj, input, win)) return false;
    out[0] = win[0];
    out[1] = win[1];
    return true;
}

bool unproject(const projection_t *proj,
               const double v[3], double out[3])
{
    double p[4], inv[4][4];
    p[0] = v[0] / proj->window_size[0] * 2 - 1;
    p[1] = 1 - v[1] / proj->window_size[1] * 2;
    p[2] = 2 * v[2] - 1;
    p[3] = 1;
    if (!mat4_invert(proj->mat, inv)) assert(false);
    mat4_mul_vec4(inv, p, p);
    return proj_stereographic_backward(p, out);
}
