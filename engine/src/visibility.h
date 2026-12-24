/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#pragma once

/* Extra luminance at the eye only, excluded from terrain illumination. */
double visibility_veil(double eye_lux, double cos_sep);

/* Point-source detection threshold (lux) at background luminance in cd/m². */
double visibility_point_source_threshold(double background);

/* Large-area asymptote of the threshold luminance increment (cd/m²). */
double visibility_diffuse_threshold(double background);

/* Threshold illuminance (lux) for a target of apparent area in steradians. */
double visibility_target_threshold(double background, double area_sr);
