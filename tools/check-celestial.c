/* SPDX-License-Identifier: AGPL-3.0-only */
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include "algos/sky-limb.h"
#include "skybrightness.h"

static const double D = M_PI / 180;
static celestial_field_t field;
static const galactic_map_t uniform_sky = {0};

// A geometric Sun on the x meridian in the engine's left-handed frame.
static celestial_state_t state(double depression, double tilt, double longitude, double metres)
{
    double c = cos(depression * D), s = sin(depression * D);
    double a = cos(tilt * D), b = sin(tilt * D);
    double pressure = pressure_at_elevation(metres);
    return (celestial_state_t){
        .galaxy = {.map = &uniform_sky, .to_icrs = {{1,0,0}, {0,1,0}, {0,0,1}}},
        .sun = {c, 0, -s}, .east = {s*a, b, c*a}, .pole = {-s*b, a, -c*b},
        .earth_cos = cos(longitude * D), .earth_sin = sin(longitude * D),
        .distance_au = 1, .elevation_m = metres, .pressure = pressure, .temperature = 15,
        .limb_z = sky_limb(metres, pressure, 15).apparent_z, .air = extinction_at(metres / 1000)
    };
}

static double source(celestial_state_t s, double l, double b)
{
    double ray[] = {cos(l*D)*cos(b*D), sin(b*D), sin(l*D)*cos(b*D)};
    return zodiacal_source(&s, ray);
}

static double meridian(double alt)
{
    return 1e6 * celestial_sample(&field, (double[]){cos(alt*D), 0, sin(alt*D)}, NULL);
}

static void check_reference(void)
{
    const double lon[] = {30, 45, 90, 180, 0, 167.5};
    const double lat[] = {0, 0, 0, 0, 90, 6};
    double mean[6] = {0}, cone[2][2] = {0}, dust = 0;
    for (int month = 0; month < 12; ++month) {
        const double angle = 30 * month;
        celestial_state_t s = state(0, 0, angle, 0);
        for (int i = 0; i < 6; ++i) mean[i] += source(s, lon[i], lat[i]) / 12;
        assert(fabs(source(s, .000001, 0) / source(s, -.000001, 0) - 1) < 1e-6);
        assert(fabs(source(s, 180, 0) - source(s, -180, 0)) < 1e-8);
        assert(fabs(source(s, 170, 90) - source(s, 0, 90)) < 1e-8);
        assert(source(s, 180, 0) > source(s, 178, 0));
        assert(source(s, 180, 0) > source(s, -178, 0));
        double base = source(s, 45, 0);
        s.distance_au = 1.017;
        assert(fabs(source(s, 45, 0) / base - pow(1.017, -2.3)) < 1e-8);
        s = state(25, 90, angle, 0);
        dust += celestial_zenith(&s) / 12;
        for (int k = 0; k < 2; ++k) {
            s = state(20, 0, angle, k * 4500);
            celestial_build(&s, &field);
            cone[k][0] += meridian(10) / 12;
            cone[k][1] += meridian(25) / 12;
        }
    }
    // Measured 1 AU anchors, within table quantization.
    const double target[] = {1940, 710, 202, 180, 60};
    for (int i = 0; i < 5; ++i) assert(fabs(mean[i] / target[i] - 1) < .001);
    // Differential opposition check at the SMEI control direction.
    double drop = mean[3] - mean[5];
    assert(drop > 40 && drop < 47);
    assert(fabs(dust / SKY_DUST_REFERENCE - 1) < .005);
    // Independent direct + full angular transfer, µcd/m². Allow for
    // the compact kernel, spectral binning and field interpolation.
    assert(fabs(cone[0][0] - 833) < 8 && fabs(cone[0][1] - 464) < 5);
    assert(fabs(cone[1][0] - 1058) < 11 && fabs(cone[1][1] - 510) < 5);
    printf("Opposition %.2f S10, excess %.2f, reference zenith %.2f µcd/m²\n",
           mean[3], drop, dust * 1e6);
}

static void check_field(void)
{
    const double height[] = {0, 125, 1000, 2635, 3600, 4500, 6500, 9000};
    const double up[] = {0, 0, 1};
    const int tangent = SKY_TANGENT;
    double max_error = 0;
    for (int h = 0; h < sizeof(height)/sizeof(*height); ++h) {
        for (int i = 0; i < 24; ++i) {
            celestial_state_t s = state(18 + 3*i, i*31, 15*i, height[h]);
            s.galaxy.map = galactic_catalog;
            const double phase = i * 15 * D;
            s.galaxy.to_icrs[0][0] = cos(phase);
            s.galaxy.to_icrs[0][2] = sin(phase);
            s.galaxy.to_icrs[2][0] = -sin(phase);
            s.galaxy.to_icrs[2][2] = cos(phase);
            celestial_build(&s, &field);
            double y = celestial_sample(&field, up, NULL);
            assert(y > 0 && isfinite(y));
            double xyz[3];
            assert(y == celestial_sample(&field, up, xyz) && y == xyz[1]);
            max_error = fmax(max_error, fabs(celestial_zenith(&s)/y - 1));
            for (int c = 0; c < 3; ++c) {
                assert(field.irradiance[c] > 0 && field.irradiance[c] < .01);
                for (int j = 0; j < CELESTIAL_ROWS; ++j)
                    assert(field.sky[j][0][c] == field.sky[j][CELESTIAL_AZ][c]);
                for (int j = 0; j < SKY_LIMB_ROWS; ++j)
                    for (int k = 0; k < CELESTIAL_AZ; ++k)
                        assert(field.limb[j][k][c] >= 0 && isfinite(field.limb[j][k][c]));
            }
            double near[3], far[3];
            celestial_limb(&field, 0, tangent, near);
            celestial_limb(&field, 2*M_PI, tangent, far);
            assert(fabs(near[1] - far[1]) < 1e-12 * near[1]);
            night_sky_t night;
            double previous = 0;
            for (int k = 1; k <= 9; ++k) {
                night_sky_prepare(&night, height[h], s.limb_z, 1, skybrightness_artificial(k));
                skybrightness_t sky = {.night = &night, .celestial = &field};
                sky_light_t light;
                double total = skybrightness_sample(&sky, up, 0, s.sun[2], &light);
                assert(fabs(total - sky_total(&light)) < 2e-9);
                assert(fabs(total - night.artificial_zenith - y - SKY_DARK_REFERENCE + SKY_DUST_REFERENCE) < 2e-9);
                assert(light.celestial[1] == y && total > previous);
                previous = total;
            }
        }
    }
    printf("Maximum night planner difference %.3f%% of celestial radiance\n", 100 * max_error);
    assert(max_error < .01);
}

// Integrate the actual bilinear cube with equal solid angles. A DC error
// here would shift every night and indicate double counting of the baseline.
static void check_catalog(void)
{
    celestial_state_t s = state(30, 0, 0, 0);
    s.galaxy.map = galactic_catalog;
    enum { N = 65536 };
    double mean = 0;
    for (int i = 0; i < N; ++i) {
        const double z = (2.0 * i + 1) / N - 1;
        const double r = sqrt(1 - z * z), az = i * 2.399963229728653;
        const double ray[] = {r * cos(az), r * sin(az), z};
        mean += galactic_delta(&s.galaxy, ray) / N;
    }
    assert(fabs(mean) < .003);
    const double gc[] = {-.05487556, -.87343709, -.48383502};
    const double pole[] = {-.86766615, -.19807637, .45598378};
    assert(galactic_delta(&s.galaxy, gc) > 150);
    assert(galactic_delta(&s.galaxy, pole) < -30);
    for (int k = 0; k < 3; ++k)
        for (int sign = -1; sign <= 1; sign += 2)
            for (int other = -1; other <= 1; other += 2) {
                double ray[3] = {.25, .25, .25};
                ray[k] = sign;
                ray[(k + 1) % 3] = other * (1 - 1e-9);
                const double left = galactic_delta(&s.galaxy, ray);
                ray[(k + 1) % 3] = other * (1 + 1e-9);
                assert(fabs(left - galactic_delta(&s.galaxy, ray)) < 1e-4);
            }
    printf("Mean Galactic input residual %.6f µcd/m²\n", mean);
}

// The upper and one-sided limb kernels are tabulated on different height
// grids. Bound the extra join error introduced by the Galactic response.
static void check_horizon(void)
{
    static celestial_field_t baseline;
    const double heights[] = {0, 20, 125, 1000, 2635, 3600, 4500, 6500, 9000};
    double largest = 0;
    for (int h = 0; h < sizeof(heights)/sizeof(*heights); ++h) {
        celestial_state_t s = state(25, 60, 0, heights[h]);
        celestial_build(&s, &baseline);
        s.galaxy.map = galactic_catalog;
        celestial_build(&s, &field);
        for (int a = 0; a < CELESTIAL_AZ; ++a)
            for (int c = 0; c < 3; ++c) {
                const double upper = field.sky[0][a][c] - baseline.sky[0][a][c];
                const double lower = field.limb[0][a][c] - baseline.limb[0][a][c];
                largest = fmax(largest, 1e6 * fabs(upper - lower));
            }
    }
    printf("Horizon join, maximum additional XYZ error %.4f in micro-units\n", largest);
    assert(largest < .25);
}

// Deliberately inject a constant signed excess after reference subtraction.
// Direct radiance must reach the ground but never be drawn in the sky dome.
static void check_transfer(void)
{
    static galactic_map_t test;
    double previous[3] = {0};
    for (int k = 0; k < 3; ++k) {
        celestial_state_t s = state(30, 45, 15*k, 0);
        s.distance_au = .983 + .017*k;
        celestial_build(&s, &field);
        const double sky = field.sky[CELESTIAL_ROWS - 1][0][1];
        const double ground = field.irradiance[1];
        const double planner = celestial_zenith(&s);
        for (int sign = -1; sign <= 1; sign += 2) {
            for (int face = 0; face < 6; ++face)
                for (int i = 0; i <= GALACTIC_SIDE; ++i)
                    for (int j = 0; j <= GALACTIC_SIDE; ++j)
                        test[face][i][j] = sign * 64 * 10;
            s.galaxy.map = &test;
            celestial_build(&s, &field);
            const double delta[] = {
                sign * 1e6 * (field.sky[CELESTIAL_ROWS - 1][0][1] - sky),
                sign * 1e6 * (field.irradiance[1] - ground),
                sign * 1e6 * (celestial_zenith(&s) - planner)
            };
            assert(delta[0] > .5 && delta[0] < 3);
            assert(delta[1] > 20 && delta[1] < 36);
            assert(fabs(delta[0] - delta[2]) < .0001);
            for (int i = 0; i < 3; ++i) {
                if (k || sign > 0) assert(fabs(delta[i] - previous[i]) < .0001);
                previous[i] = delta[i];
            }
        }
    }
    printf("10 µcd/m² excess, zenith %.4f µcd/m², horizontal %.4f µlx\n",
           previous[0], previous[1]);
}

int main(void)
{
    static galactic_map_t map;
    FILE *f = fopen("site/skydata/galactic-light.bin", "rb");
    assert(f && fread(&map, sizeof(map), 1, f) == 1 && fgetc(f) == EOF);
    fclose(f);
    assert(!galactic_register(&map, sizeof(map) - 1));
    assert(galactic_register(&map, sizeof(map)));
    assert(!galactic_register(&map, sizeof(map)));
    check_reference();
    check_catalog();
    check_transfer();
    check_horizon();
    check_field();
    return 0;
}
