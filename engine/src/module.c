/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "swe.h"

static void (*g_listener)(obj_t *module, const char *attr) = NULL;

/*
 * Function: module_list_obj
 * List all astro objects in a module.
 *
 * Parameters:
 *   obj      - The module (core for all objects).
 *   max_mag  - If set to a value different than NAN, filter out the objects
 *              that we know can never have a magnitude lower than this
 *              value.  This is just a hint given to the modules, and the
 *              caller should still check the magnitude if needed.
 *   user     - Data passed to the callback.
 *   f        - Callback function called once per object.
 *
 * Return:
 *    0         - Success.
 *   -1         - The object doesn't support listing, or a hint is needed.
 *   OBJ_AGAIN  - Some resources are still loading and so calling the function
 *                again later might return more values.
 */
int module_list_objs(const obj_t *obj,
                     double max_mag, uint64_t hint, const char *source,
                     void *user, int (*f)(void *user, obj_t *obj))
{
    obj_t *child;
    assert(f);

    if (obj->klass->list)
        return obj->klass->list(obj, max_mag, hint, source, user, f);
    if (!(obj->klass->flags & OBJ_LISTABLE)) return -1;

    // Default for listable modules: list all the children.
    DL_FOREACH(obj->children, child) {
        if (f(user, child)) break;
    }
    return 0;
}

// Only there because we can't easily call module_list_objs from js.
EMSCRIPTEN_KEEPALIVE
int module_list_objs2(const obj_t *obj, observer_t *obs,
                     double max_mag, void *user,
                     int (*f)(void *, obj_t *))
{
    return module_list_objs(obj, max_mag, 0, NULL, user, f);
}

// For modules: return the order in which the modules should be rendered.
// NOTE: if we used deferred rendering this wouldn't be needed at all!
double module_get_render_order(const obj_t *module)
{
    if (module->klass->get_render_order)
        return module->klass->get_render_order(module);
    else
        return module->klass->render_order;
}

EMSCRIPTEN_KEEPALIVE
void module_add_global_listener(void (*f)(obj_t *module, const char *attr))
{
    g_listener = f;
}

void module_changed(obj_t *module, const char *attr)
{
    if (g_listener)
        g_listener(module, attr);
}

void module_add(obj_t *parent, obj_t *child)
{
    assert(!child->parent);
    assert(parent);
    child->parent = parent;
    DL_APPEND(parent->children, child);
    obj_retain(child);
}

obj_t *module_add_new(obj_t *module, const char *type, json_value *args)
{
    obj_t *ret;
    ret = obj_create(type, args);
    module_add(module, ret);
    obj_release(ret);
    return ret;
}

void module_remove(obj_t *parent, obj_t *child)
{
    assert(child->parent == parent);
    assert(parent);
    assert(child->ref > 0);
    child->parent = NULL;
    DL_DELETE(parent->children, child);
    obj_release(child);
}

EMSCRIPTEN_KEEPALIVE
obj_t *module_get_child(const obj_t *module, const char *id)
{
    obj_t *ret;
    assert(id);
    DL_FOREACH(module->children, ret) {
        assert(ret->ref > 0);
        if (ret->id && strcmp(ret->id, id) == 0) return ret;
    }
    return NULL;
}

