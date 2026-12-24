/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#include "visibility.h"
#include "utils/utils.h"
#include <math.h>

double visibility_veil(double eye_lux, double cos_sep)
{
    if (eye_lux <= 0) return 0;
    // Schaefer (1991), Eq. 3, converted from footcandles and nanolamberts.
    // Use the angular chord at small separations and soften the lunar limb.
    // Taper out the near-source eye model before using it far across the sky.
    const double to_deg = 180.0 / M_PI;
    const double degrees2 = 2.0 * (1.0 - cos_sep) * to_deg * to_deg;
    return 13.7 * eye_lux / (1.0 + degrees2)
        * (1.0 - smoothstep(400.0, 1600.0, degrees2));
}

double visibility_point_source_threshold(double background)
{
    // Crumey (2014), eqs. 31 and 34, continuous fit to Knoll et al.
    // B is the sum of local background luminances in cd/m². The result
    // is threshold illuminance in lux, normalized at the dark sky by callers.
    const double t = sqrt(sqrt(fmax(background, 1e-5)));
    const double root = t * (sqrt(6.112e-8 + t * (-1.598e-7 + 1.167e-7 * t))
                             + 4.988e-4 - 3.014e-4 * t);
    return root * root;
}

double visibility_diffuse_threshold(double background)
{
    // Crumey (2014), equations 35–38. Convert threshold contrast to a
    // luminance difference. Only use this limit for diffuse emission.
    const double b = fmax(background, 1e-5);
    const double contrast = 7.633e-3 / sqrt(sqrt(b)) - 7.174e-3;
    return b * fmax(contrast, 2.720e-3);
}

double visibility_target_threshold(double background, double area_sr)
{
    // Crumey (2014), eqs. 41–44, with the same point and diffuse fits as
    // the sky renderer. Multiply contrast by B·A to combine both in lux
    // and avoid dividing by the apparent area of an unresolved source.
    const double point = visibility_point_source_threshold(background);
    if (area_sr <= 0) return point;
    const double diffuse = area_sr * visibility_diffuse_threshold(background);
    double q = 0.6;
    if (background >= 3.40) q = 1.146 - 0.0885 * log10(background);
    else if (background >= 0.193) q = 0.8861 + 0.4 * log10(background);
    return pow(pow(point, q) + pow(diffuse, q), 1.0 / q);
}
