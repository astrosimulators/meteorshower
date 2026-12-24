/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */


// Modified 2026-12-20. Geocentric motion is provided by ERFA Moon98.
#include <math.h>
#define DD2R (M_PI / 180.0)

// Disk integral of the Lommel-Seeliger reflectance, normalized at full Moon.
// Phase angles in both photometry functions are in radians, zero at full.
double moon_disk_phase(double phase)
{
    if (phase < 1e-6) return 1.0;
    const double c = cos(0.5 * phase);
    if (c < 1e-3) return (2.0 / 3.0) * c * c;
    return 1.0 - (1.0 - c * c) * atanh(c) / c;
}

static double visual_phase_flux(double degrees)
{
    const double phase2 = degrees * degrees;
    const double loss = 0.026 * degrees + 4e-9 * phase2 * phase2;
    return pow(10.0, -0.4 * loss);
}

double moon_phase_flux(double phase)
{
    // Allen's V-band magnitude law as used by Krisciunas & Schaefer (1991).
    // At the thinnest phases, extend with the integrated disk function so
    // direct sunlight tends to zero at new Moon.
    const double degrees = phase / DD2R;
    double flux = visual_phase_flux(degrees);
    if (degrees > 145.0) {
        const double edge = 150.0 * DD2R;
        const double crescent_flux = visual_phase_flux(150.0) *
            moon_disk_phase(phase) / moon_disk_phase(edge);
        const double t = fmin(1.0, (degrees - 145.0) / 10.0);
        flux += t * t * (3.0 - 2.0 * t) * (crescent_flux - flux);
    }
    // Clementine opposition brightening, as used by Poon et al. (2024).
    return flux * (1.0 + 0.4 * fmax(0.0, 1.0 - degrees / 6.0));
}
