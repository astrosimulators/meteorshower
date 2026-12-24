/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Modified for the meteor planetarium prototype.

#include "gesture.h"
#include "vec.h"

#include <stdbool.h>
#include <stdint.h>

typedef struct inputs inputs_t;
struct inputs {
    struct {
        double pos[2];
        bool   down[2];
    } ts[2];
};
static inputs_t g_inputs = {};

// Minimum distance for pan and pinch gestures.  In window pixel unit.
// For the moment this is hard coded.
static double g_start_dist = 6.0;

static double sqr(double x) { return x * x; }

static int pan_on_mouse(gesture_t *g, const inputs_t *in, void *user)
{
    vec2_set(g->pos, in->ts[0].pos[0], in->ts[0].pos[1]);
    switch (g->state) {
    case GESTURE_POSSIBLE:
        if (in->ts[0].down[0] && !in->ts[1].down[0]) {
            g->state = GESTURE_RECOGNISED;
            vec2_copy(g->pos, g->start_pos[0]);
        }
        break;
    case GESTURE_RECOGNISED:
        if (!in->ts[0].down[0] || in->ts[1].down[0]) {
            g->state = GESTURE_FAILED;
        }
        if (vec2_dist2(g->start_pos[0], g->pos) > sqr(g_start_dist)) {
            g->state = GESTURE_BEGIN;
            vec2_copy(g->start_pos[0], g->pos);
            g->callback(g, user);
            g->state = GESTURE_UPDATE;
            return 1;
        }
        break;
    case GESTURE_UPDATE:
        if (!in->ts[0].down[0] || in->ts[1].down[0]) {
            g->state = GESTURE_END;
        }
        g->callback(g, user);
        return 1;
    }
    return 0;
}

static int pinch_on_mouse(gesture_t *g, const inputs_t *in, void *user)
{
    const bool both_down = in->ts[0].down[0] && in->ts[1].down[0];
    const double distance = both_down ? vec2_dist(in->ts[0].pos, in->ts[1].pos) : 0;

    switch (g->state) {
    case GESTURE_POSSIBLE:
        if (distance >= g_start_dist) {
            vec2_copy(in->ts[0].pos, g->start_pos[0]);
            vec2_copy(in->ts[1].pos, g->start_pos[1]);
            g->state = GESTURE_RECOGNISED;
        }
        return 0;
    case GESTURE_RECOGNISED:
        if (!both_down) {
            g->state = GESTURE_FAILED;
            return 0;
        }
        // A two-finger tap or small contact jitter does not start a pinch.
        if (distance == 0 ||
            fabs(distance - vec2_dist(g->start_pos[0], g->start_pos[1])) < g_start_dist)
            return 0;
        g->state = GESTURE_BEGIN;
        g->pinch = 1.0;
        vec2_mix(in->ts[0].pos, in->ts[1].pos, 0.5, g->pos);
        g->callback(g, user);
        break;
    case GESTURE_UPDATE:
        if (!both_down) {
            // Lifting a finger can report a different position from the last move.
            g->state = GESTURE_END;
            g->callback(g, user);
            return 1;
        }
        if (distance == 0) return 1;
        break;
    default:
        return 0;
    }
    g->state = GESTURE_UPDATE;
    g->pinch = distance / vec2_dist(g->start_pos[0], g->start_pos[1]);
    vec2_mix(in->ts[0].pos, in->ts[1].pos, 0.5, g->pos);
    g->callback(g, user);
    return 1;
}

int gesture_on_mouse(int n, gesture_t **gs, int id, int state,
                     double x, double y, void *user)
{
    int i;
    gesture_t *g;
    g_inputs.ts[id].pos[0] = x;
    g_inputs.ts[id].pos[1] = y;
    g_inputs.ts[id].down[0] = (state == 1);

    for (i = 0; i < n; i++) {
        g = gs[i];
        if (g->type == GESTURE_PAN && pan_on_mouse(g, &g_inputs, user))
            break;
        if (g->type == GESTURE_PINCH && pinch_on_mouse(g, &g_inputs, user))
            break;
    }

    // If all touches are up, all the gestures become possible again.
    if (!g_inputs.ts[0].down[0] && !g_inputs.ts[1].down[0]) {
        for (i = 0; i < n; i++) {
            gs[i]->state = GESTURE_POSSIBLE;
        }
    }

    return 0;
}
