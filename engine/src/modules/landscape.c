/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20. Each landscape owns its decoded coverage.
// The viewer streams complete level-zero HiPS panoramas. A prepared set
// owns its textures until the viewer releases it. Drawing never starts I/O.
#include "swe.h"
#include "prototype.h"
#include "render.h"

typedef struct {
    char *key;
    const terrain_profile_t *profile;
    terrain_mask_t *mask;
    texture_t *faces[HIPS_FACES];
    texture_t *surface;
} landscape_t;

typedef struct {
    obj_t obj;
    fader_t visible;
    double night_exponent;
    landscape_t *current;
} landscapes_t;

static landscapes_t *landscapes(void)
{
    return (landscapes_t*)core_get_module("landscapes");
}

EMSCRIPTEN_KEEPALIVE
landscape_t *prototype_create_landscape(const char *key)
{
    landscape_t *ls = calloc(1, sizeof(*ls));
    ls->key = strdup(key);
    return ls;
}

EMSCRIPTEN_KEEPALIVE
void prototype_delete_landscape(landscape_t *ls)
{
    if (landscapes()->current == ls) landscapes()->current = NULL;
    for (int i = 0; i < HIPS_FACES; i++) texture_release(ls->faces[i]);
    texture_release(ls->surface);
    free(ls->mask);
    free(ls->key);
    free(ls);
}

EMSCRIPTEN_KEEPALIVE
int prototype_landscape_coverage(landscape_t *ls, const uint32_t *data, size_t size)
{
    if (ls->mask) return 0;
    ls->mask = terrain_decode(data, size);
    ls->profile = terrain_profile(ls->mask);
    return ls->mask != NULL;
}

// The last slot stores the material atlas. Both use unassociated RGBA8.
EMSCRIPTEN_KEEPALIVE
int prototype_upload_landscape(landscape_t *ls, int slot,
                               const uint8_t *rgba, int size)
{
    if (slot < 0 || slot > HIPS_FACES || size != HIPS_SIDE * HIPS_SIDE * 4) return 0;
    texture_t **target = slot == HIPS_FACES ? &ls->surface : &ls->faces[slot];
    texture_release(*target);
    *target = texture_from_data(rgba, HIPS_SIDE, HIPS_SIDE, 4, 0, 0, HIPS_SIDE, HIPS_SIDE);
    return 1;
}

// Only used on timeout or failure, including when the worker cannot start.
// Fill missing faces from the small 3 by 4 overview. Late full-size faces
// replace them individually without ever punching holes in the foreground.
EMSCRIPTEN_KEEPALIVE
int prototype_landscape_overview(landscape_t *ls, const uint8_t *data, int size)
{
    return hips_fill_overview(ls->faces, data, size);
}

EMSCRIPTEN_KEEPALIVE
int prototype_show_landscape(landscape_t *ls)
{
    if (!ls->mask) return 0;
    for (int i = 0; i < HIPS_FACES; i++)
        if (!ls->faces[i]) return 0;
    landscapes()->current = ls;
    return 1;
}

const terrain_mask_t *prototype_foreground(void)
{
    const landscapes_t *lss = landscapes();
    if (!lss || !lss->current || !lss->visible.value) return NULL;
    return lss->current->mask;
}

EMSCRIPTEN_KEEPALIVE
int prototype_terrain_blocked(double azimuth, double up)
{
    return terrain_blocked(prototype_foreground(), core->observer->limb.apparent_z, azimuth, up);
}

static int landscapes_init(obj_t *obj, json_value *args)
{
    fader_init(&((landscapes_t*)obj)->visible, true);
    return 0;
}

static int landscapes_update(obj_t *obj, double dt)
{
    return fader_update(&((landscapes_t*)obj)->visible, dt);
}

static void apply_ground_light(const landscapes_t *landscapes, double color[4])
{
    const surface_illumination_t *ground = prototype_surface_illumination();
    const double exposure = skycolor_ground_gain(ground->daylight, ground->night_lux,
        landscapes->night_exponent, ground->meter.ambient_lux, ground->flash_lux);
    for (int i = 0; i < 3; ++i)
        color[i] *= exposure * ground->terrain.gain[i];
}

static int landscapes_render(obj_t *obj, const painter_t *source)
{
    const landscapes_t *lss = (const landscapes_t*)obj;
    const landscape_t *ls = lss->current;
    // Finish sky light before drawing the alpha-masked terrain.
    render_sky_composite(source->rend, source->flags);
    if (!ls || !lss->visible.value) return 0;

    painter_t painter = *source;
    painter.color[3] *= lss->visible.value;
    painter.flags &= ~PAINTER_HIDE_BELOW_HORIZON;
    painter.flags |= PAINTER_TERRAIN;
    painter.terrain = ls->profile;
    painter.surface_atlas = prototype_surface_illumination()->meter.daylight_weight > 0
                          ? ls->surface : NULL;
    apply_ground_light(lss, painter.color);
    // Mirror east in the photographic frame. Use two mesh intervals per
    // fitted knot in the equatorial belt for registered mountain profiles.
    const double mirror[4][4] = {
        {1, 0, 0, 0}, {0, -1, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, 1},
    };
    for (int i = 0; i < HIPS_FACES; i++) {
        uv_map_t map;
        uv_map_init_healpix(&map, 0, i, false, false);
        map.transf = (const void*)mirror;
        if (painter_is_quad_clipped(&painter, FRAME_OBSERVED, &map)) continue;
        hips_paint_tile(&painter, FRAME_OBSERVED, i, mirror,
                        ls->profile ? 32 : 8, ls->faces[i]);
    }
    return 0;
}

static json_value *current_id(obj_t *obj, const attribute_t *attr,
                              const json_value *args)
{
    const landscape_t *ls = ((landscapes_t*)obj)->current;
    return args_value_new(TYPE_STRING, ls ? ls->key : "");
}

static obj_klass_t landscapes_klass = {
    .id             = "landscapes",
    .size           = sizeof(landscapes_t),
    .flags          = OBJ_EXPOSE_CHILD | OBJ_MODULE,
    .init           = landscapes_init,
    .update         = landscapes_update,
    .render         = landscapes_render,
    .render_order   = 40,
    .attributes = (attribute_t[]) {
        PROPERTY(visible, TYPE_BOOL, MEMBER(landscapes_t, visible.target)),
        PROPERTY(night_exponent, TYPE_FLOAT, MEMBER(landscapes_t, night_exponent)),
        PROPERTY(current_id, TYPE_STRING, .fn = current_id),
        {}
    },
};
OBJ_REGISTER(landscapes_klass)
