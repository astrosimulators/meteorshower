/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once

// A ray at the tangent has two limits. Rows 0..SKY_TANGENT face
// open sky. The next row begins the ground-facing branch.
enum { SKY_TANGENT = 4, SKY_LIMB_ROWS = 14 };

// Uniform texture size and maximum subdivision of each scattering interval.
enum { DOME_COLUMNS = 108, DOME_ROWS = 97, DOME_SUBDIVISIONS = 3 };
