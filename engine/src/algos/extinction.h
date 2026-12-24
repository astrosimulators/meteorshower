/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef SKY_EXTINCTION_H
#define SKY_EXTINCTION_H

#include <math.h>
#include <stddef.h>
#include "extinction-data.h"
#include "photometry.h"

// Magnitude zero point of the calibrated renderer, independent of weather.
#define SKY_REFERENCE_MAG 0.16

// Direct rays only. Mirror site/sky/extinction.js. Units are kilometres
// and magnitudes at 550 nm. See tools/prepare-extinction.py for the data.
typedef struct { double gas, aerosol, ozone; } optical_path_t;
typedef struct { optical_path_t vertical; double curvature; } extinction_site_t;

static inline extinction_site_t extinction_at(double km)
{
    const double radius = (6371.0 + km) / (6371.0 + OZONE_HEIGHT);
    return (extinction_site_t){{GAS_MAG * exp(-km / GAS_HEIGHT),
        AEROSOL_MAG * exp(-km / AEROSOL_HEIGHT), OZONE_MAG}, 1 - radius * radius};
}

static inline double visual_loss(optical_path_t p)
{
    return p.gas + p.aerosol + p.ozone;
}

// Young (1994), doi:10.1364/AO.33.001108. True zenith cosine in [0,1].
static inline double optical_air_mass(double s)
{
    return ((1.002432 * s + 0.148386) * s + 0.0096467)
         / (((s + 0.149864) * s + 0.0102963) * s + 0.000303978);
}

// Slant-column ratios for rays that reach the observer below true
// horizontal. Earth occlusion remains a separate geometric operation.
#include "grazing-data.h"

static inline optical_path_t optical_path(double height, extinction_site_t site, double *airmass)
{
    const double s = height < 0 ? 0 : height > 1 ? 1 : height;
    const double x = optical_air_mass(s);
    const optical_path_t k = site.vertical;
    if (airmass) *airmass = k.gas > 0 ? x : 0;
    // Low-altitude small-angle form of Saemundsson for the apparent
    // zenith cosine used by Schaefer's aerosol fit and the ozone shell.
    const double u = s + BEND * (k.gas / GAS_MAG) * (1 - s*s)
                       / (s + BEND_TERM / (s + BEND_OFFSET));
    const double a = u + AEROSOL_BASE * exp(-AEROSOL_RATE * u);
    optical_path_t p = {k.gas * x, k.aerosol / a,
        k.ozone / sqrt(u*u + site.curvature * (1 - u*u))};
    if (height < 0 && k.gas > 0) {
        const optical_path_t ratio = grazing_ratio(height, site.curvature);
        p.gas *= ratio.gas;
        p.aerosol *= ratio.aerosol;
        p.ozone *= ratio.ozone;
        if (airmass) *airmass *= ratio.gas;
    }
    return p;
}

// Broadband residuals relative to the photometric band. Keep the
// square-root encoded point colors bounded. The PSF normalizes Y.
static inline void redden_point(double rgb[3], optical_path_t p)
{
    const double depth = -0.2 * M_LN10;
    const double red = RED_LOSS(p);
    rgb[1] *= exp(depth * (visual_loss(p) - red));
    rgb[2] *= exp(depth * (BLUE_LOSS(p) - red));
}

// Preserve the V illuminance of a resolved source, including the beam
// falling on the ground. Its relative tint is the same as a point's.
static inline double direct_beam(optical_path_t p, double rgb[3])
{
    const double tau = -0.4 * M_LN10;
    rgb[0] = exp(tau * RED_LOSS(p));
    rgb[1] = exp(tau * visual_loss(p));
    rgb[2] = exp(tau * BLUE_LOSS(p));
    const double visual = rgb[1];
    const double gain = visual / light_luminance(rgb);
    for (int i = 0; i < 3; ++i) rgb[i] *= gain;
    return visual;
}
#endif
