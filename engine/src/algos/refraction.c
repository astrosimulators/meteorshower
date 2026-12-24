/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#include <stdbool.h>
#include <math.h>
#include "utils/vec.h"
#include "sky-limb.h"

// Modified 2026-12-13 to rotate the ray through the full refraction angle.
// The same geometry is used for the meteor and Gaia projections in
// site/sky/refraction.js.

#define DD2R (1.745329251994329576923691e-2)

/*
 * Function: refraction_prepare
 * Compute the constants A and B used in the refraction computation.
 *
 * Parameters:
 *   phpa   - Pressure at the observer (millibar).
 *   tc     - Temperature at the observer (deg C).
 *   rh     - Relative humidity at the observer (range 0-1).
 *   refa   - Output of the A coefficient.
 *   refb   - Output of the B coefficient.
 */
void refraction_prepare(double phpa, double tc, double rh,
                        double *refa, double *refb)
{
    // Directly pass the pressure and temperature to the refraction function.
    *refa = phpa;
    *refb = tc;
}

double refraction_scale(double pressure, double temperature)
{
    return 1.02 * pressure / 1010. * 283. / (273. + temperature) / 60.;
}

// Sæmundsson (1986), altitude in degrees. Subtract the small residual
// at 90° inside the pressure-dependent factor. As in Stellarium, taper
// smoothly out of the model's useful range below the horizon.
static double refraction_angle(double altitude, double factor)
{
    const double h = fmax(altitude, -3.54);
    const double zenith_residual = tan((10.3 / 95.11) * DD2R);
    const double bend = 1 / tan((h + 10.3 / (h + 5.11)) * DD2R) + zenith_residual;
    return factor * bend * fmin(1, fmax(0, (altitude + 5.0) / 1.46));
}

// Keep azimuth fixed while rotating in the local vertical plane.
// Changing z alone and renormalizing loses most of the shift high up.
static void apply_refraction(const double v[3], double pressure, double temperature,
                             bool inverse, double out[3])
{
    assert(vec3_is_normalized(v));
    const double rho = sqrt(v[0] * v[0] + v[1] * v[1]);
    if (pressure <= 0 || v[2] <= sin(-5 * DD2R) || rho < 1e-12) {
        vec3_copy(v, out);
        return;
    }
    const double altitude = atan2(v[2], rho) / DD2R;
    const double factor = refraction_scale(pressure, temperature);
    double shift = refraction_angle(altitude, factor);
    if (inverse) {
        // The transition below −3.54° is linear. Invert it analytically
        // so the entire domain, including the join, remains one-to-one.
        const double edge = refraction_angle(-3.54, factor);
        if (altitude <= -3.54 + edge) {
            shift = (altitude + 5) * edge / (1.46 + edge);
        } else {
            for (int i = 0; i < 12; i++) {
                const double next = refraction_angle(altitude - shift, factor);
                if (fabs(next - shift) < 1e-10) break;
                shift = next;
            }
        }
        shift = -shift;
    }
    const double c = cos(shift * DD2R), s = sin(shift * DD2R);
    const double scale = c - v[2] * s / rho;
    out[0] = v[0] * scale;
    out[1] = v[1] * scale;
    out[2] = v[2] * c + rho * s;
}

void refraction(const double v[3], double pressure, double temperature, double out[3])
{
    apply_refraction(v, pressure, temperature, false, out);
}

void refraction_inv(const double v[3], double pressure, double temperature, double out[3])
{
    apply_refraction(v, pressure, temperature, true, out);
}

// Isothermal scale height at 15 °C (Allen, Astrophysical Quantities, §52).
double pressure_at_elevation(double metres)
{
    return 1013.25 * exp(-metres / (29.3 * 288.15));
}

sky_limb_t sky_limb(double metres, double pressure, double temperature)
{
    // The panorama has no DEM. Use the same eye-height floor as the
    // daylight field and a spherical, transparent standard troposphere.
    // n r sin(z) is invariant along the ray. At sea-level tangency z=90°.
    // https://aty.sdsu.edu/explain/atmos_refr/invariant.html
    const double R = 6371000.0;
    const double h = fmax(1.65, metres);
    const double density = pow(fmax(0, 1 - .0065 * h / 288.15), 4.256);
    const double refractivity = .000278 * pressure / pressure_at_elevation(metres);
    const double cosine = (1 + refractivity) * R /
                          ((1 + refractivity * density) * (R + h));
    const double apparent[] = {cosine, 0, -sqrt(fmax(0, (1-cosine)*(1+cosine)))};
    // Use the inverse of the actual display transform. Applying a second
    // fixed horizon refraction allowance here would count it twice.
    double geometric[3];
    refraction_inv(apparent, pressure, temperature, geometric);
    return (sky_limb_t){apparent[2], geometric[2]};
}
