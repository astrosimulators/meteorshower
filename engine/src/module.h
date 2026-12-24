/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#ifndef MODULE_H
#define MODULE_H

/*
 * Function: module_list_obj
 * List all astro objects in a module.
 *
 * Parameters:
 *   module   - The module (core for all objects).
 *   max_mag  - If set to a value different than NAN, filter out the objects
 *              that we know can never have a magnitude lower than this
 *              value.  This is just a hint given to the modules, and the
 *              caller should still check the magnitude if needed.
 *   source   - Only consider objects from the given data source.  Can be
 *              set to NULL to ignore.
 *   user     - Data passed to the callback.
 *   f        - Callback function called once per object.
 *
 * Return:
 *    0           - Success.
 *   -1           - The object doesn't support listing, or a hint is needed.
 */
int module_list_objs(const obj_t *module,
                     double max_mag, uint64_t hint, const char *source,
                     void *user, int (*f)(void *user, obj_t *obj))
__attribute__((nonnull(1, 6)));

// Return an owned reference to a catalog star, or NULL for an unknown HIP.
obj_t *obj_get_by_hip(int hip);

/*
 * Function: module_get_render_order
 *
 * For modules: return the order in which the modules should be rendered.
 * NOTE: if we used deferred rendering this wouldn't be needed at all!
 */
double module_get_render_order(const obj_t *module);

/*
 * Function: module_add_global_listener
 * Register a callback to be called anytime an attribute of a module changes.
 *
 * For the moment we can only have one listener for all the modules.  This
 * is enough for the javascript binding.
 */
void module_add_global_listener(void (*f)(obj_t *module, const char *attr));

/*
 * Function: module_changed
 * Should be called by modules after they manually change one of their
 * attributes.
 */
void module_changed(obj_t *module, const char *attr);

/*
 * Macro: MODULE_ITER
 * Iter all the children of a given module of a given type.
 *
 * Properties:
 *   module - The module we want to iterate.
 *   child  - Pointer to an object, that will be set with each child.
 *   klass_ - Children klass type id string, or NULL for no filter.
 */
#define MODULE_ITER(module, child, klass_) \
    for (child = (void*)(((const obj_t*)module)->children); child; \
                        child = (void*)(((obj_t*)child)->next)) \
        if (!(klass_) || \
                ((((obj_t*)child)->klass) && \
                 (((obj_t*)child)->klass->id) && \
                 (strcmp(((obj_t*)child)->klass->id, klass_ ?: "") == 0)))

/*
 * Function: module_add
 * Add an object as a child of a module
 */
void module_add(obj_t *module, obj_t *child);

/*
 * Function: module_add_new
 * Add a new object as a child of a module
 *
 * The object is owned by the module, so we don't have to call obj_release
 * but instead module_remove.
 */
obj_t *module_add_new(obj_t *module, const char *type, json_value *args);

/*
 * Function: module_remove
 * Remove an object from a parent.
 */
void module_remove(obj_t *module, obj_t *child);

/*
 * Function: module_get_child
 * Return a module child by id.
 *
 * Borrowed reference. The parent retains ownership.
 */
obj_t *module_get_child(const obj_t *module, const char *id);

#endif // MODULE_H
