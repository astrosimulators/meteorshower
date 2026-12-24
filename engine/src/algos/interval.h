/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once
#include "utils/utils.h"
#include <math.h>

typedef struct { int lo; double t; } interval_t;

static inline interval_t locate(const float *axis, int n, double value)
{
    int lo = 0, hi = n - 1;
    while (hi - lo > 1) {
        int mid = (hi + lo) / 2;
        if (axis[mid] > value) hi = mid;
        else lo = mid;
    }
    return (interval_t){lo, clamp((value - axis[lo]) / (axis[hi] - axis[lo]), 0, 1)};
}

// The tangent distance varies approximately as the square root of height.
// The caller supplies an elevation in km within the table domain.
static inline interval_t locate_limb(const float *axis, int n, double km)
{
    interval_t site = locate(axis, n, km);
    const double lo = sqrt(axis[site.lo]);
    site.t = (sqrt(km) - lo) / (sqrt(axis[site.lo + 1]) - lo);
    return site;
}
