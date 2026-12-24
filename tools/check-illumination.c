/* SPDX-License-Identifier: AGPL-3.0-only */
#include "meteor_illumination.h"
#include "algos/photometry.h"
#include <assert.h>
#include <math.h>

static meteor_illumination_t a, b;

static void ray(double elevation, double bearing, double v[3])
{
    v[0] = cos(elevation) * cos(bearing);
    v[1] = cos(elevation) * sin(bearing);
    v[2] = sin(elevation);
}

static double add(meteor_illumination_t *l, double altitude, double elevation,
                  double bearing, double lux)
{
    const double r = 6371 + l->elevation_km;
    const double range = sqrt(pow(6371 + altitude, 2) - pow(r * cos(elevation), 2))
                       - r * sin(elevation);
    double p[3], d[3];
    ray(elevation, bearing, d);
    for (int i = 0; i < 3; ++i) p[i] = d[i] * range;
    const double white[] = {1, 1, 1}, beam[] = {lux, lux, lux};
    return meteor_illumination_add(l, d, p, lux, white, beam);
}

static void compare(double bearing)
{
    for (int alt = 0; alt <= 90; alt += 3) {
        for (int az = 0; az < 360; az += 3) {
            double va[3], vb[3], x[3], y[3];
            ray(alt*M_PI/180, az*M_PI/180, va);
            ray(alt*M_PI/180, az*M_PI/180 + bearing, vb);
            meteor_scatter(&a, va, x);
            meteor_scatter(&b, vb, y);
            assert(light_luminance(x) > 0);
            for (int i = 0; i < 3; ++i)
                assert(fabs(x[i] - y[i]) < light_luminance(x) * 1e-10);
        }
    }
}

// Reference samples from the accepted finite-source solver. A neutral
// 1 mlux input on each path isolates transport from the flight spectrum.
// Compare the scattered sky and the total horizontal light separately.
static void check_transport(void)
{
    static const struct {
        double site_km, height_km, source_deg, view_deg, azimuth_deg;
        double sky_rgb[3], horizontal_lux;
    } cases[] = {
        {0, 85, 20, 55, 95, {4.329081e-6, 7.999243e-6, 1.893661e-5}, 3.907211e-4},
        {2.635, 65, 5, 10, 10, {3.476739e-5, 5.245686e-5, 6.236610e-5}, 1.083820e-4},
        {4.5, 110, 60, 30, 145, {4.651852e-6, 8.128242e-6, 2.212442e-5}, 9.021040e-4},
    };
    const double rad = M_PI / 180;
    for (int i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        meteor_illumination_begin(&a, cases[i].site_km);
        const double lux = add(&a, cases[i].height_km, cases[i].source_deg * rad, 0, .001);
        meteor_illumination_finish(&a);
        double view[3], rgb[3];
        ray(cases[i].view_deg * rad, cases[i].azimuth_deg * rad, view);
        meteor_scatter(&a, view, rgb);
        assert(fabs(lux / cases[i].horizontal_lux - 1) < 1e-5);
        for (int c = 0; c < 3; ++c)
            assert(fabs(rgb[c] / cases[i].sky_rgb[c] - 1) < 1e-5);
    }
}

int main(void)
{
    check_transport();
    const double zenith[] = {0, 0, 1};
    double rgb[3];
    // One source above the former 20 µlux cutoff and many below it
    // must have identical integrated power, at every azimuth.
    for (int site = 0; site <= 9; ++site) {
        meteor_illumination_begin(&a, site);
        meteor_illumination_begin(&b, site);
        const double total = add(&a, 85, .4, 1, .001);
        assert(total > .001 * sin(.4));
        for (int i = 0; i < 1000; ++i) add(&b, 85, .4, 1.7, 1e-6);
        assert(a.count == b.count && b.count <= 4);
        assert(fabs(total - light_luminance(b.horizontal)) < 1e-15);
        meteor_illumination_finish(&a);
        meteor_illumination_finish(&b);
        compare(.7);
    }

    // Integrate the resulting sky independently to recover the diffuse
    // contribution to the open horizontal plane. Check order invariance.
    for (int site = 0; site <= 9; site += 3) {
        meteor_illumination_begin(&a, site);
        meteor_illumination_begin(&b, site);
        add(&a, 77, .2, 0, .3);
        add(&a, 103, 1.3, .9, .2);
        add(&b, 103, 1.3, .9, .2);
        add(&b, 77, .2, 0, .3);
        meteor_illumination_finish(&a);
        meteor_illumination_finish(&b);
        compare(0);
        double sum = 0;
        for (int j = 0; j < 512; ++j) {
            double mu = (j + .5) / 512;
            for (int i = 0; i < 48; ++i) {
                double d[3];
                ray(asin(mu), i*M_PI/24, d);
                meteor_scatter(&a, d, rgb);
                sum += mu * light_luminance(rgb);
            }
        }
        const double diffuse = light_luminance(a.horizontal) - .3*sin(.2) - .2*sin(1.3);
        assert(fabs(sum*(2*M_PI/512/48) / diffuse - 1) < .0001);
    }

    // The same emitter has less overhead scatter at high elevation.
    double low = 0;
    for (int i = 0; i < 2; ++i) {
        meteor_illumination_begin(&a, i * 4.5);
        add(&a, 85, 80*M_PI/180, 0, 1);
        meteor_illumination_finish(&a);
        meteor_scatter(&a, zenith, rgb);
        assert(rgb[2] > rgb[0]);
        if (!i) low = light_luminance(rgb);
        else assert(light_luminance(rgb) < low);
    }
    meteor_illumination_begin(&a, 4.5);
    assert(add(&a, 85, -.02, 0, 1e-10) > 0);
    meteor_illumination_finish(&a);
    meteor_scatter(&a, zenith, rgb);
    assert(light_luminance(rgb) > 0);
    meteor_illumination_begin(&a, 4.5);
    meteor_illumination_finish(&a);
    meteor_scatter(&a, zenith, rgb);
    assert(a.count == 0 && light_luminance(a.horizontal) == 0 && light_luminance(rgb) == 0);
}
