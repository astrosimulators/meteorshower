/* SPDX-License-Identifier: AGPL-3.0-only */
#include "skybrightness.h"
#include "algos/sky-limb.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

// Integrate the actual runtime radiance by Simpson quadrature, independently
// of the analytic basis weights used during profile construction.
static void check_illumination(const night_sky_t *night)
{
    double sum[3] = {0};
    const int n = 2 * NIGHT_STEPS;
    for (int i = 0; i <= n; ++i) {
        const double z = (double)i / n;
        double xyz[3];
        night_sky_sample(night, z, xyz);
        const double w = i == 0 || i == n ? 1 : (i % 2 ? 4 : 2);
        for (int c = 0; c < 3; ++c) sum[c] += w * z * xyz[c];
    }
    for (int c = 0; c < 3; ++c)
        assert(fabs(sum[c] * (2*M_PI/(3*n)) / night->irradiance[c] - 1) < 1e-7);
}

static void check_site(double metres)
{
    const double limb = sky_limb(metres, pressure_at_elevation(metres), 15).apparent_z;
    night_sky_t dark, sky, variable;
    night_sky_prepare(&dark, metres, limb, 1, 0);
    const int tangent = SKY_TANGENT;
    float previous = 0;
    for (int b = 1; b <= 9; ++b) {
        const float excess = skybrightness_artificial(b);
        assert(b == 1 ? excess == 0 : excess > previous);
        previous = excess;
        night_sky_prepare(&sky, metres, limb, 1, excess);
        night_sky_prepare(&variable, metres, limb, 1.2, excess);
        check_illumination(&sky);
        for (int i = -12; i <= 2 * NIGHT_STEPS; i++) {
            const double z = i < 0 ? -limb * i / 12 : (double)i / (2 * NIGHT_STEPS);
            assert(night_sky_sample(&sky, z, NULL) >= night_sky_sample(&dark, z, NULL));
        }
        assert(fabs(sky.sky[NIGHT_STEPS][1] - dark.sky[NIGHT_STEPS][1] - excess) < 2e-9);
        for (int c = 0; c < 3; ++c) {
            assert(sky.sky[0][c] == sky.limb[0][c]);
            assert(sky.artificial_xyz[c] == variable.artificial_xyz[c]);
            assert(fabs(sky.irradiance[c] - dark.irradiance[c] - sky.artificial_xyz[c]) < 1e-15);
        }
        for (int j = 0; j < SKY_LIMB_ROWS; ++j) {
            assert(sky.natural_limb_y[j] == dark.limb[j][1]);
            assert(isfinite(sky.limb[j][1]) && sky.limb[j][1] >= dark.limb[j][1]);
        }
        if (b == 1) continue;
        const double y = (sky.sky[0][1] - dark.sky[0][1]) / excess;
        const double limit = (night_sky_sample(&sky, limb, NULL) - dark.limb[tangent][1]) / excess;
        const double integral = sky.artificial_xyz[1] / excess;
        // Test only the scattered lamps. Airglow has its own color gradient.
        const double blue_low = sky.sky[0][2] - dark.sky[0][2];
        const double blue_high = sky.sky[NIGHT_STEPS][2] - dark.sky[NIGHT_STEPS][2];
        assert(blue_low / y < blue_high);
        for (int i = 1; i <= NIGHT_STEPS; ++i)
            assert(sky.sky[i-1][1] - dark.sky[i-1][1] > sky.sky[i][1] - dark.sky[i][1]);
        // Unpacked reference calculations at the horizontal, tangent and
        // across the upper hemisphere. Allow one table quantization step.
        if (metres == 0)
            assert(fabs(y-6.8755)<.0005 && fabs(limit-6.9088)<.0005 && fabs(integral-5.3365)<.0005);
        if (metres == 4500)
            assert(fabs(y-6.4273)<.0005 && fabs(limit-7.0551)<.0005 && fabs(integral-5.2015)<.0005);
        if (metres == 9000)
            assert(fabs(y-7.2371)<.0005 && fabs(limit-8.5072)<.0005 && fabs(integral-5.1393)<.0005);
    }
    night_sky_prepare(&sky, metres, limb, 1, 0);
    assert(memcmp(sky.sky, dark.sky, sizeof sky.sky) == 0);
    assert(memcmp(sky.limb, dark.limb, sizeof sky.limb) == 0);
    assert(memcmp(sky.irradiance, dark.irradiance, sizeof sky.irradiance) == 0);
}

int main(void)
{
    for (int h = 0; h <= 9000; h += 50) check_site(h);
    puts("Skyglow profiles, illumination and dark-sky restoration passed");
}
