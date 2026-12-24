/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

/*
 * File: utils_json.h
 * Some extra functions that extend the json lib we use.
 */

#include <stdbool.h>

#include "json.h"
#include "json-builder.h"

// Convenience function to get an attribute out of a json object.
json_value *json_get_attr(const json_value *val, const char *attr, int type);
const char *json_get_attr_s(const json_value *val, const char *attr);
/*
 * Function: json_copy
 * Make a deep copy of a json value
 */
json_value *json_copy(const json_value *val);
