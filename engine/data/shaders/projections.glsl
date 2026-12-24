/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Stereographic lens shared with src/projection.c.
uniform highp mat4 u_proj_mat;

highp vec4 proj(highp vec3 pos) {
    highp float dist = length(pos);
    highp vec3 p = pos / dist;
    p.xy /= 0.5 * (1.0 - p.z);
    p.z = -1.0;
    p *= dist;
    return u_proj_mat * vec4(p, 1.0);
}
