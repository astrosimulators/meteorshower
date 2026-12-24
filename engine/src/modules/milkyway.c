/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Modified 2026-12-13. The catalog and tile paths share the same sky exposure.
#include "swe.h"
#include "prototype.h"
#include "render.h"

typedef struct milkyway {
    obj_t obj;
    hips_t *diffuse;
    hips_t *contours;
    bool visible;
    bool use_catalog;
    bool show_contours;
} milkyway_t;

static int milkyway_init(obj_t *obj, json_value *args)
{
    milkyway_t *mw = (milkyway_t*)obj;
    mw->diffuse = hips_create("milkyway");
    mw->contours = hips_create("milkyway-contours");
    return 0;
}

static int milkyway_render(obj_t *obj, const painter_t *painter)
{
    const milkyway_t *mw = (const milkyway_t*)obj;
    if (!mw->visible) return 0;

    const double tone = fmax(0, tonemapper_map(&core->tonemapper, 0.002) * 10);
    const double exposure = tone * (mw->show_contours ? 0.39 : 0.18) *
                            prototype_background_contrast() * painter->color[3];
    if (mw->use_catalog && !mw->show_contours) {
        render_milky_way(painter->rend, exposure);
        return 0;
    }

    hips_t *atlas = mw->show_contours ? mw->contours : mw->diffuse;
    if (!atlas) return 0;
    painter_t tile = *painter;
    tile.color[3] = exposure;
    if (tile.color[3] < 1./255) return 0;
    tile.flags |= PAINTER_SKY_CONTRAST;
    hips_render(atlas, &tile);
    return 0;
}

/*
 * Meta class declarations.
 */

static obj_klass_t milkyway_klass = {
    .id = "milkyway",
    .size = sizeof(milkyway_t),
    .flags = OBJ_EXPOSE_CHILD | OBJ_MODULE,
    .init = milkyway_init,
    .render = milkyway_render,
    .render_order = 5,
    .attributes = (attribute_t[]) {
        PROPERTY(visible, TYPE_BOOL, MEMBER(milkyway_t, visible)),
        PROPERTY(use_catalog, TYPE_BOOL, MEMBER(milkyway_t, use_catalog)),
        PROPERTY(show_contours, TYPE_BOOL, MEMBER(milkyway_t, show_contours)),
        {}
    },
};

OBJ_REGISTER(milkyway_klass)
