/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once

// Minimum vertical direction cosine of a direct ray. Both coordinates
// describe the same sea-level tangent, independent of the camera.
typedef struct {
    double apparent_z;   // Refracted, for screen rays and projected objects.
    double geometric_z;  // Before refraction, for physical and catalog rays.
} sky_limb_t;

double pressure_at_elevation(double metres);
sky_limb_t sky_limb(double metres, double pressure, double temperature);
