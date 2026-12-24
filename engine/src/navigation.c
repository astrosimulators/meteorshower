/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial license.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "navigation.h"
#include "swe.h"


void core_update_time(double dt)
{
    if (!core->time_speed) return;
    const double tt = core->observer->tt + dt * core->time_speed / 86400;
    obj_set_attr(&core->observer->obj, "tt", tt);
    observer_update(core->observer, true);
}

void core_update_direction(double dt)
{
    typeof(core->target) *anim = &core->target;
    if (!anim->src_time) return;
    double v[3] = {1, 0, 0}, q[4];
    double t = smoothstep(anim->src_time, anim->dst_time, core->clock);
    quat_slerp(anim->src_q, anim->dst_q, t, q);
    quat_mul_vec3(q, v, v);
    vec3_to_sphe(v, &core->observer->yaw, &core->observer->pitch);
    if (t >= 1.0) anim->src_time = 0.0;
    module_changed(&core->observer->obj, "pitch");
    module_changed(&core->observer->obj, "yaw");
    observer_update(core->observer, true);
}

// Update the observer mount quaternion.
void core_update_mount(double dt)
{
    observer_t *obs = core->observer;
    int frame = core->mount_frame;
    double ro2m[3][3] = MAT3_IDENTITY;

    switch (frame) {
    case FRAME_OBSERVED:
        mat3_set_identity(ro2m);
        break;
    case FRAME_ICRF:
        mat3_copy(obs->rh2i, ro2m);
        break;
    default:
        assert(false);
    }

    if (memcmp(ro2m, obs->ro2m, sizeof(ro2m)) == 0) return;
    mat3_copy(ro2m, obs->ro2m);
    observer_update(core->observer, true);
}

// Every zoom source commits here before a projection or listener sees it.
static void apply_fov(double fov)
{
    fov = clamp(fov, core->min_fov, core->max_fov);
    if (core->fov == fov) return;
    core->fov = fov;
    module_changed(&core->obj, "fov");
}

EMSCRIPTEN_KEEPALIVE
void core_set_fov_limits(double min_fov, double max_fov)
{
    core->max_fov = clamp(max_fov, CORE_MIN_FOV, 2 * M_PI);
    core->min_fov = clamp(min_fov, CORE_MIN_FOV, core->max_fov);
    core_zoomto(core->fov, 0);
}

EMSCRIPTEN_KEEPALIVE
void core_zoomto(double fov, double duration)
{
    typeof(core->fov_animation)* anim = &core->fov_animation;
    if (duration <= 0) {
        // Direct input and restored views take over from an animated zoom.
        memset(anim, 0, sizeof(*anim));
        apply_fov(fov);
        return;
    }

    fov = clamp(fov, core->min_fov, core->max_fov);
    const double now = sys_get_unix_time();
    if (anim->src_time && now < anim->dst_time && anim->dst_fov == fov) return;
    // Retarget from the displayed angle, even midway through a previous zoom.
    anim->src_fov = core->fov;
    anim->dst_fov = fov;
    anim->src_time = now;
    anim->dst_time = now + duration;
}

static void core_update_fov(double dt)
{
    typeof(core->fov_animation)* anim = &core->fov_animation;
    if (!anim->src_time) return;
    const double t = smoothstep(anim->src_time, anim->dst_time, core->clock);
    const double fov = mix(anim->src_fov, anim->dst_fov, t);
    if (t >= 1.0) memset(anim, 0, sizeof(*anim));
    apply_fov(fov);
}

void core_update_observer(double dt)
{
    core_update_fov(dt);
    core_update_time(dt);
    core_update_direction(dt);
    core_update_mount(dt);
}
