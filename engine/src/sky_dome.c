/* SPDX-License-Identifier: AGPL-3.0-only */
#include <math.h>
#include "sky_dome.h"
#include <stdbool.h>

typedef struct { double rgb[3]; } sample_t;

// Preserve monotonicity and local extrema on the irregular solver axes.
// Fritsch & Butland (1984), weighted harmonic mean of adjacent secants.
static double slope(double a, double b, double left, double right)
{
    if (a * b <= 0) return 0;
    return 3 * (left + right) * a * b /
           ((left + 2 * right) * b + (2 * left + right) * a);
}

// Resample one profile onto uniform texture coordinates. The periodic
// case includes a repeated endpoint. The reflected horizon has zero slope.
static void reconstruct(const double x[], const sample_t in[], int n,
                        bool periodic, sample_t out[], int count)
{
    sample_t gradient[n];
    for (int i = 0; i < n; ++i) {
        int prev = i ? i-1 : n-2, next = i < n-1 ? i+1 : 1;
        double l = i ? x[i] - x[prev] : x[n-1] - x[prev];
        double r = i < n-1 ? x[next] - x[i] : x[next] - x[0];
        for (int c = 0; c < 3; ++c) {
            double a = (in[i].rgb[c] - in[prev].rgb[c]) / l;
            double b = (in[next].rgb[c] - in[i].rgb[c]) / r;
            gradient[i].rgb[c] = !periodic && i == 0 ? 0 :
                !periodic && i == n-1 ? a : slope(a, b, l, r);
        }
    }
    int i = 0;
    for (int j = 0; j < count; ++j) {
        double u = (double)j / (periodic ? count : count-1);
        // Row spacing is quadratic in elevation, concentrating samples
        // near the horizon. Evaluate the cubic in physical angle.
        double at = x[n-1] * (periodic ? u : u*u);
        while (i < n-2 && at > x[i+1]) ++i;
        double dx = x[i+1] - x[i], t = (at - x[i]) / dx;
        double h = t*t*(3 - 2*t), w = dx*t*(1-t);
        for (int c = 0; c < 3; ++c) {
            double a = in[i].rgb[c], b = in[i+1].rgb[c];
            out[j].rgb[c] = a + h*(b-a) +
                w*((1-t)*gradient[i].rgb[c] - t*gradient[i+1].rgb[c]);
        }
    }
}

double sky_dome_build(const skybrightness_t *sky, const sky_exposure_t *meter,
                      const double sun[3], const double moon[3], double width,
                      sky_dome_t pixels, sky_dome_t incident)
{
    const float *height, *az;
    int levels = scattering_view_axis(&height);
    int last = scattering_azimuth_axis(&az) - 1;
    // Retain every transfer knot. The ecliptic can cut across the
    // scattering meridians at any angle, including right at opposition.
    const int steps = sky->celestial ? DOME_SUBDIVISIONS : 1;
    const int columns = 2 * last * steps, rows = (levels-1)*steps+1;
    double elevation[rows], longitude[columns + 1];
    // Shared scratch for the one active atmosphere. Keep it off the WASM stack.
    static sample_t grid[2][DOME_COLUMNS][DOME_ROWS];
    const int fields = incident ? 2 : 1;
    // Keep the sampling meridian continuous through astronomical twilight.
    // A change of illumination must never rotate the reconstruction grid.
    const double phase = atan2(sun[1], sun[0]);
    for (int i = 0; i <= columns; ++i) {
        int k = i <= columns/2 ? i : columns-i, a = k/steps;
        double l = az[a];
        if (k%steps) l += (az[a+1]-az[a])*(k%steps)/steps;
        longitude[i] = i <= columns/2 ? l : 360-l;
    }

    for (int j = 0; j < rows; ++j) {
        // Invert the same finite-width mirror used by the incident sky.
        const int v = j/steps;
        double h = v ? height[v]*M_PI/180 : asin(width);
        if (j%steps) h += (height[v+1]*M_PI/180-h)*(j%steps)/steps;
        double z = j ? sin(h) : width;
        double radius = sqrt(fmax(0, 1-z*z));
        elevation[j] = j ? asin(sqrt((z*z-width*width)/(1-width*width))) : 0;
        sample_t row[fields][columns + 1], expanded[DOME_COLUMNS], base;
        for (int i = 0; i < columns; ++i) {
            const double angle = phase + longitude[i] * M_PI / 180;
            const double x = radius * cos(angle), y = radius * sin(angle);
            const double m = x*moon[0] + y*moon[1] + z*moon[2];
            const double s = x*sun[0] + y*sun[1] + z*sun[2];
            sky_light_t light;
            skybrightness_sample(sky, (double[]){x,y,z}, m, s, &light);
            // The observer is nonlinear. Difference the two complete
            // responses, so the mesh and texture together count light once.
            skycolor_observe(meter, &light, row[0][i].rgb, incident ? row[1][i].rgb : NULL);
            // Leave headroom in the half-float texture near the Sun.
            if (incident)
                for (int c = 0; c < 3; ++c) row[1][i].rgb[c] /= 16;
            if (i == 0) {
                // Natural and artificial backgrounds depend only on height.
                sky_background_only(&light);
                skycolor_observe(meter, &light, base.rgb, NULL);
            }
            for (int c = 0; c < 3; ++c) row[0][i].rgb[c] -= base.rgb[c];
        }
        for (int f = 0; f < fields; ++f) {
            row[f][columns] = row[f][0];
            reconstruct(longitude, row[f], columns + 1, true, expanded, DOME_COLUMNS);
            for (int i = 0; i < DOME_COLUMNS; ++i) grid[f][i][j] = expanded[i];
        }
    }
    for (int f = 0; f < fields; ++f) {
        float (*out)[DOME_COLUMNS][4] = f ? incident : pixels;
        for (int i = 0; i < DOME_COLUMNS; ++i) {
            sample_t profile[DOME_ROWS];
            reconstruct(elevation, grid[f][i], rows, false, profile, DOME_ROWS);
            for (int j = 0; j < DOME_ROWS; ++j) {
                for (int c = 0; c < 3; ++c) out[j][i][c] = profile[j].rgb[c];
                out[j][i][3] = 0;
            }
        }
    }
    return phase;
}
