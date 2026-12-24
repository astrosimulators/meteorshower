/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "tonemapper.h"

#include <assert.h>
#include <math.h>
#include <stdlib.h>

#ifndef exp10
#define exp10(x) exp((x) * log(10.0))
#endif

void tonemapper_update(tonemapper_t *t,
                       float p, float q, float exposure, float lwmax)
{
    if (lwmax != -1) t->lwmax = lwmax;
    if (exposure != -1) t->exposure = exposure;
    if (p != -1) t->p = p;
    if (q != -1) t->q = q;
    assert(t->q == 1.0);
}

double tonemapper_map(const tonemapper_t *t, double lw)
{
    // Assume q = 1, so that we can skip the pow call.
    return log(1.0 + t->p * lw) / log(1.0 + t->p * t->lwmax) * t->exposure;
}

// Instrument calibration retained from the survey renderer. Both fits
// map to the same logarithmic point and diffuse contrast scale. Their
// outputs are effective peaks, never measurements of sky brightness.
double field_landscape(double solar_z, double relative_flux, double transmission)
{
    // Fitted lower-hemisphere peak for the instrument, in the same
    // units as the visible atmospheric sample. Never use as terrain lux.
    const double t = fmin(1, fmax(0, 2 * solar_z));
    return t * t * (3 - 2 * t) * 5000 * relative_flux * transmission;
}

void field_catalog(field_meter_t *field, double apparent_luminance)
{
    field->compact = fmax(field->compact, pow(apparent_luminance, .333) / 300);
}

void field_disk(field_meter_t *field, double apparent_lux, double radius,
                double magnification)
{
    if (radius <= 0 || apparent_lux <= 0) return;
    const double degree = M_PI / 180;
    const double footprint = fmax(radius * magnification, (2.5 / 60) * degree);
    const double y = apparent_lux / (M_PI * radius * radius);
    const double covered = pow(footprint / (60 * degree), 1.2);
    field->compact = fmax(field->compact, pow(y * covered, .33) * (7.0 / 300));
}

double field_settle(field_meter_t *field, double previous, double dt)
{
    const double peak = fmax(.052, fmax(field->extended, field->compact));
    const bool rising_field = field->extended == peak && peak > previous;
    *field = (field_meter_t){0};
    if (rising_field) return peak;
    // Settle compact peaks and dark adaptation in log space.
    return exp(logf(previous) + (logf(peak) - logf(previous)) *
               fmin(.16 * dt / .01666, .5));
}
