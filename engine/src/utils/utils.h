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
 * File: utils.h
 * Some general utility functions.
 *
 * We put here all the general functions and macros that are not specific to
 * this project, without any external dependencies, and crossplatform.
 */

#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <math.h>

// DEFINE(NAME) returns 1 if NAME is defined to 1, 0 otherwise.
#define DEFINED(macro) DEFINED_(macro)
#define macrotest_1 ,
#define DEFINED_(value) DEFINED__(macrotest_##value)
#define DEFINED__(comma) DEFINED___(comma 1, 0)
#define DEFINED___(_, v, ...) v

#define ARRAY_SIZE(x) ((int)(sizeof(x) / sizeof((x)[0])))

static inline double clamp(double x, double a, double b)
{
    return fmin(fmax(x, a), b);
}

#define cmp(a, b) ({ \
    __typeof__ (a) _a = (a); \
    __typeof__ (b) _b = (b); \
    (_a > _b) ? +1 : (_a < _b) ? -1 : 0; \
})

// Can be used to pass array as `void *user` argument in callback functions.
#define USER_PASS(...) ((const void*[]){__VA_ARGS__})
#define USER_GET(var, n) (((void**)var)[n])

static inline double mix(double x, double y, double t)
{
    return x * (1.0 - t) + y * t;
}

static inline double smoothstep(double edge0, double edge1, double x)
{
    x = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    return x * x * (3.0 - 2.0 * x);
}

// Code inspired from https://stackoverflow.com/questions/2249110/
static inline int swe_isnan(double x)
{
    union { uint64_t u; double f; } ieee754;
    ieee754.f = x;
    return ( (unsigned)(ieee754.u >> 32) & 0x7fffffff ) +
           ( (unsigned)ieee754.u != 0 ) > 0x7ff00000;
}
#undef isnan
#define isnan(x) swe_isnan(x)

#undef isinf
#define isinf(x) static_assert(0, \
    "Please don't rely on isinf, we build with -ffast-math")

/*
 * Function: unix_to_mjd
 * Convert a time in unix time to MJD time.
 */
double unix_to_mjd(double t);

uint8_t *decode_png(const void *data, int size, int *w, int *h);

void str_to_upper(const char *str, char *out);
