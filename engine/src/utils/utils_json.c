/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "utils_json.h"
#include "utstring.h"

#include <assert.h>
#include <stdarg.h>
#include <string.h>

json_value *json_get_attr(const json_value *val, const char *attr, int type)
{
    int i;
    if (!val || val->type != json_object) return NULL;
    for (i = 0; i < val->u.object.length; i++) {
        if (strcmp(attr, val->u.object.values[i].name) != 0) continue;
        if (type && val->u.object.values[i].value->type != type) {
            return NULL;
        }
        return val->u.object.values[i].value;
    }
    return NULL;
}

const char *json_get_attr_s(const json_value *val, const char *attr)
{
    json_value *v;
    v = json_get_attr(val, attr, json_string);
    if (v) return v->u.string.ptr;
    return NULL;
}

json_value *json_copy(const json_value *val)
{
    json_value *ret;
    int i;

    if (!val) return json_object_new(0);

    switch (val->type) {
    case json_none:
        assert(false);
        return NULL;
    case json_integer:
        return json_integer_new(val->u.integer);
    case json_double:
        return json_double_new(val->u.dbl);
    case json_string:
        return json_string_new_length(val->u.string.length, val->u.string.ptr);
    case json_boolean:
        return json_boolean_new(val->u.boolean);
    case json_null:
        return json_null_new();
    case json_object:
        ret = json_object_new(val->u.object.length);
        for (i = 0; i < val->u.object.length; i++) {
            json_object_push(ret, val->u.object.values[i].name,
                             json_copy(val->u.object.values[i].value));
        }
        return ret;
    case json_array:
        ret = json_array_new(val->u.array.length);
        for (i = 0; i < val->u.array.length; i++) {
            json_array_push(ret, json_copy(val->u.array.values[i]));
        }
        return ret;
    }

    assert(false);
    return NULL;
}

