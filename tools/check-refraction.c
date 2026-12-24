/* SPDX-License-Identifier: AGPL-3.0-only */
#include <assert.h>
#include <math.h>
#include "algos/algos.h"
#include "algos/sky-limb.h"
#include "algos/extinction.h"

static double altitude(const double v[3])
{
    return atan2(v[2], hypot(v[0], v[1]));
}

int main(void)
{
    const double degree = acos(-1) / 180;
    const double arcmin = degree / 60;
    // A level eye at sea level has a small dip. A high observer sees
    // further, but standard terrestrial refraction reduces the dip.
    double last = 0;
    for (int metres = 0; metres <= 9000; metres += 10) {
        const double pressure = pressure_at_elevation(metres);
        const sky_limb_t edge = sky_limb(metres, pressure, 15);
        const sky_limb_t vacuum = sky_limb(metres, 0, 15);
        assert(edge.apparent_z < last && edge.apparent_z > vacuum.apparent_z);
        assert(edge.geometric_z < edge.apparent_z);
        assert(fabs(vacuum.geometric_z - vacuum.apparent_z) < 1e-12);
        const double h = asin(edge.geometric_z);
        double v[] = {cos(h), 0, sin(h)};
        refraction(v, pressure, 15, v);
        assert(fabs(v[2] - edge.apparent_z) < 1e-9);
        if (!metres) {
            assert(fabs(asin(edge.apparent_z) / arcmin + 2.26) < .1);
            assert(fabs((asin(edge.apparent_z) - h) / arcmin - 34) < 1);
        }
        if (metres == 4500) assert(fabs(asin(edge.apparent_z) / degree + 2.0) < .03);
        // Clear-air optical depth increases all the way to the physical
        // tangent, including rays refracted above a level sea horizon.
        const extinction_site_t site = extinction_at(metres * .001);
        optical_path_t prev = optical_path(0, site, NULL);
        double dust = 1;
        for (int i = 1; i <= 128; ++i) {
            const double z = edge.geometric_z * i / 128;
            double mass, beam[3];
            const optical_path_t p = optical_path(z, site, &mass);
            assert(p.gas > prev.gas && p.aerosol > prev.aerosol);
            assert(visual_loss(p) > visual_loss(prev));
            assert(fabs(mass * site.vertical.gas - p.gas) < 1e-10);
            const double solar = solar_aerosol_ratio(z, site.curvature);
            assert(solar > dust && solar < 20);
            assert(direct_beam(p, beam) > 0 && beam[0] > beam[1] && beam[1] > beam[2]);
            prev = p;
            dust = solar;
        }
        last = edge.apparent_z;
    }

    double previous = -INFINITY;
    for (int i = -9000; i <= 9000; ++i) {
        const double h = i * 0.01 * degree;
        double ray[] = {0.6 * cos(h), 0.8 * cos(h), sin(h)};
        double out[3];
        refraction(ray, 0, 10, out);
        assert(fabs(altitude(out) - h) < 1e-12);

        // Sæmundsson at standard conditions. The fit takes true altitude,
        // so 0° here refers to geometric altitude, not apparent moonrise.
        refraction(ray, 1010, 10, out);
        const double apparent = altitude(out);
        const double shift = (apparent - h) / arcmin;
        if (i == 0) assert(fabs(shift - 28.98) < 0.01);
        if (i == 4500) assert(fabs(shift - 1.015) < 0.005);
        if (i == 6000) assert(fabs(shift - 0.587) < 0.005);
        if (i == 9000 || i <= -500) assert(fabs(shift) < 1e-8);
        assert(apparent > previous);
        previous = apparent;
        assert(fabs(hypot(hypot(out[0], out[1]), out[2]) - 1) < 1e-12);
        assert(fabs(0.8 * out[0] - 0.6 * out[1]) < 1e-12);

        // Frame conversion operates in place in the engine.
        refraction(ray, 1010, 10, ray);
        for (int k = 0; k < 3; k++) assert(out[k] == ray[k]);
        refraction_inv(ray, 1010, 10, ray);
        assert(fabs(altitude(ray) - h) < 0.01 * arcmin / 60);
    }
}
