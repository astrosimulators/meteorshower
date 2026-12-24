/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once
#include "algos/sky-grid.h"
#include "algos/extinction.h"
#include "galactic.h"

// Local geometric basis, oriented along the Sun, increasing ecliptic
// longitude, and the north ecliptic pole. All vectors have unit length.
typedef struct {
    double sun[3], east[3], pole[3];
    double earth_cos, earth_sin, distance_au;
    double elevation_m, pressure, temperature, limb_z;
    extinction_site_t air;
    galactic_source_t galaxy;
} celestial_state_t;

// Zodiacal light and differential Galactic scattering in CIE XYZ, Y in cd/m².
// Only the horizontal integral includes direct Galactic light. The catalog
// and Milky Way layers already draw that component. The extra column wraps.
// The limb follows the same one-sided sampling convention as scattering.h.
enum { CELESTIAL_AZ = 108, CELESTIAL_ROWS = 46 };
typedef struct {
    double phase, limb_z;
    double irradiance[3]; // Horizontal cosine integral, Y in lux.
    float sky[CELESTIAL_ROWS][CELESTIAL_AZ + 1][3];
    float limb[SKY_LIMB_ROWS][CELESTIAL_AZ + 1][3];
} celestial_field_t;

void celestial_build(const celestial_state_t *state, celestial_field_t *field);
double celestial_sample(const celestial_field_t *field, const double ray[3], double xyz[3]);
void celestial_limb(const celestial_field_t *field, double az, int row, double xyz[3]);
// Same transport at zenith, without preparing a full field for a planner sample.
double celestial_zenith(const celestial_state_t *state);
// Extraterrestrial 500 nm brightness in solar S10 units.
double zodiacal_source(const celestial_state_t *state, const double geometric[3]);
