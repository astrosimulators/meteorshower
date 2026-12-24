/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// File: swe.h

#ifndef SWE_H
#define SWE_H

#include <assert.h>
#include <math.h>
#include <float.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "uthash.h"
#include "utlist.h"
#include "utstring.h"
#include "json.h"
#include "json-builder.h"
#include "erfa_wrap.h"
#include "log.h"

#include "utils/cache.h"
#include "utils/fader.h"
#include "utils/gesture.h"
#include "utils/texture.h"
#include "utils/utils.h"
#include "utils/utils_json.h"
#include "utils/utf8.h"
#include "utils/vec.h"

#include "algos/algos.h"
#include "args.h"
#include "assets.h"
#include "constants.h"

#ifdef __EMSCRIPTEN__
#   include <emscripten.h>
#else
#   define EMSCRIPTEN_KEEPALIVE
#endif

/********* Logging macros *************************************************/

#define ASSERT(c, msg, ...) do { \
        if (!(c)) {LOG_E(msg, ##__VA_ARGS__); assert(false);} \
    } while (0)

// I redefine asprintf so that we can ignore the return value.
// XXX: we should probably remove that and just check the return values
// or don't use asprintf.
#ifndef __cplusplus
#define asprintf(...) ({int r = asprintf(__VA_ARGS__); r;})
#define vasprintf(...) ({int r = vasprintf(__VA_ARGS__); r;})
#endif

#include "painter.h"
#include "obj.h"
#include "core.h"
#include "system.h"

#endif // SWE_H
