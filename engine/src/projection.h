/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#ifndef PROJECTION_H
#define PROJECTION_H

#include <stdbool.h>

// S macro for C99 static argument array size.
#ifndef __cplusplus
#define S static
#else
#define S
#endif

typedef struct projection projection_t;

struct projection
{
    double fovy;

    // Perspective projection part of the projection.
    double mat[4][4];
    // Window size (screen size / screen density).
    double window_size[2];
};

// Field of view in radians on the shorter window axis.
void projection_init(projection_t *proj, double fov, double win_w, double win_h);

/*
 * Function: project_to_win
 * Project from view coordinates to windows coordinates.
 *
 * Compared to project, this function properly sets the z output value
 * in the range [0, 1], depending on the projection depth range.  The
 * behavior is more aligned to what OpenGL does.
 *
 * Return false in case of error.  We return true even if the point is
 * not visible.
 */
bool project_to_win(const projection_t *proj, const double input[S 3],
                    double out[S 3]);

/*
 * Function: project_to_win_xy
 * Similar to project_to_win, but only returns the x and y coordinates.
 */
bool project_to_win_xy(const projection_t *proj, const double input[S 3],
                       double out[S 2]);
/*
 * Function: project_to_clip
 * Project from view coordinates to clip space.
 *
 * Return false in case of error.  Note: we return true even if the point is
 * not visible.
 */
bool project_to_clip(const projection_t *proj, const double input[S 3],
                     double out[S 4]);

/*
 * Function: unproject
 * Compute a backward projection
 *
 * Parameters:
 *   proj   - A projection.
 *   v      - Input xyz coordinates, in window space.
 *   out    - Output xyz coordinates in view space.
 *
 * Return:
 *   True for success.
 */
bool unproject(const projection_t *proj,
               const double v[S 3], double out[S 3]);

#undef S

#endif // PROJECTION_H
