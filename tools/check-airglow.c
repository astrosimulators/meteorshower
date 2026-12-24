/* SPDX-License-Identifier: AGPL-3.0-only */
#include "skybrightness.h"
#include "algos/sky-limb.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>

// Compare to the independent high-resolution transfer before compression.
// Units are µcd/m² for the emission alone, µlx for the open hemisphere.
static void check_site(double metres, double zenith, double low, double horizontal,
                       double tangent_y, double integral)
{
    const double limb = sky_limb(metres, pressure_at_elevation(metres), 15).apparent_z;
    night_sky_t mean, residual, enhanced;
    night_sky_prepare(&mean, metres, limb, 1, 0);
    night_sky_prepare(&residual, metres, limb, 0, 0);
    night_sky_prepare(&enhanced, metres, limb, 1.2, 0);
    const int tangent = SKY_TANGENT;
    const double z[] = {1, sin(M_PI / 18), 0, limb};
    const double expected[] = {zenith, low, horizontal, tangent_y};
    for (int i = 0; i < 4; ++i) {
        double xyz[3], fixed[3], changed[3];
        const double y = night_sky_sample(&mean, z[i], xyz);
        assert(y == xyz[1] && y == night_sky_sample(&mean, z[i], NULL));
        night_sky_sample(&residual, z[i], fixed);
        night_sky_sample(&enhanced, z[i], changed);
        assert(fabs((y-fixed[1])*1e6 - expected[i]) < .25);
        for (int c = 0; c < 3; ++c) {
            assert(fabs(changed[c] - xyz[c] - .2*(xyz[c]-fixed[c])) < 2e-10);
            if (i == 3) assert(xyz[c] == mean.limb[tangent][c]);
        }
    }
    assert(fabs(-residual.emission_delta[1]*1e6 - integral) < .2);
    for (int c = 0; c < 3; ++c) {
        assert(mean.emission_delta[c] == 0);
        assert(fabs(enhanced.irradiance[c] - mean.irradiance[c] -
                    enhanced.emission_delta[c]) < 1e-10);
        assert(mean.limb[0][c] == mean.sky[0][c]);
        assert(mean.limb[tangent+1][c] - residual.limb[tangent+1][c] <
               mean.limb[tangent][c] - residual.limb[tangent][c]);
    }
    for (int i = 0; i < SKY_LIMB_ROWS; ++i) {
        assert(fabs(mean.limb[i][1] - mean.sky[0][1]) < 1e-10);
        for (int c = 0; c < 3; ++c) {
            const double delta = mean.limb[i][c] - residual.limb[i][c];
            assert(delta >= 0);
            assert(fabs(enhanced.limb[i][c] - mean.limb[i][c] - .2*delta) < 2e-10);
        }
    }
}

int main(void)
{
    check_site(0, 137.26, 349.14, 148.65, 147.54, 634.9);
    check_site(4500, 137.22, 409.80, 213.11, 143.09, 663.8);
    // Retain the observed appearance while separating the fixed remainder.
    double error = 0;
    for (int h = 0; h <= 9000; h += 50) {
        night_sky_t night;
        night_sky_prepare(&night, h, 0, 1, 0);
        skybrightness_t sky;
        skybrightness_prepare(&sky, &night, -12.7, -.8, 0, -26.74, -.8);
        const double k = visual_loss(extinction_at(h/1000.).vertical);
        double previous = 0;
        for (int i = 360; i >= 0; --i) {
            const double z = sin(i*M_PI/720);
            const double column = 1/sqrt(.04+.96*z*z);
            const double target = SKY_NIGHT_REFERENCE * column * pow(10, -.4*k*(column-1));
            sky_light_t light;
            const double y = skybrightness_base(&sky, 0, 0, z, &light);
            assert(y >= previous && y == sky_total(&light));
            if (i == 360) assert(fabs(y - SKY_NIGHT_REFERENCE) < 1e-9);
            previous = y;
            error = fmax(error, fabs(y/target - 1));
        }
    }
    printf("Airglow and remainder, maximum relative profile error %.4f%%\n", 100*error);
    assert(error < .0035);
}
