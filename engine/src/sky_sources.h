/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once
#include "skybrightness.h"

struct observer;
struct obj;

typedef struct {
    double sun[3], moon[3]; // Apparent directions
    double sun_z, moon_z;   // Geometric vertical components
    double moon_vmag;
    celestial_state_t celestial;
    skybrightness_t ambient;
} sky_sources_t;

// Caller owns the site snapshot and planet references. A planner batch
// can reuse both without touching the live viewer or its frame cache.
void sky_site_prepare(const struct observer *obs, night_sky_t *night, float artificial_zenith);
void sky_sources_prepare(const struct observer *obs, struct obj *sun, struct obj *moon,
                         const night_sky_t *night, sky_sources_t *sources);
