/* SPDX-License-Identifier: AGPL-3.0-only */
#include <assert.h>
#include <math.h>
#include <stddef.h>
#include <string.h>
#include <stdio.h>

#include "sky_dome.h"
#include "visibility.h"
#include "algos/extinction.h"

static const sky_exposure_t night_meter = {0};

static void check_daylight_surfaces(void)
{
    // The sky and surfaces use the same altitude axis, in metres.
    // Check each interval, its join and the clamp at each end.
    double previous[3] = {1, 1, 1};
    for (int h = -500; h <= 10000; h += 25) {
        double k[3];
        scattering_local_extinction(h, k);
        assert(0 < k[0] && k[0] < k[1] && k[1] < k[2]);
        for (int i = 0; i < 3; ++i) {
            assert(k[i] <= previous[i] + 1e-12);
            assert(exp(-k[i] * 20) < exp(-k[i] * .5));
            previous[i] = k[i];
        }
    }

    // Representative 20% crescent. Earthshine and the illuminated sliver
    // are separate targets viewed through the same foreground sky.
    const double disk = M_PI * pow(.25 * M_PI / 180, 2);
    const double bg = 1210;
    const double lit = visibility_target_threshold(bg, .2*disk) / (.2*disk);
    const double dark = visibility_target_threshold(bg, .8*disk) / (.8*disk);
    assert(.18 < .5*dark && dark < lit && 400 > 1.5*lit);
    assert(visibility_target_threshold(.001, .8*disk) / (.8*disk) < .18);
    const skybrightness_t sky = {.sun_zenith = 52.47};
    const sky_exposure_t meter = skycolor_exposure(&sky, 4500, 0, 67500);
    float color[2];
    double white[] = {.95047, 1.08883};
    const double background = skycolor_display(&meter, bg, white, color);
    const double crescent = skycolor_display(&meter, bg+400, white, color);
    assert(crescent > background && crescent < 1.3 * background);
}

static void check_transmission(void)
{
    const extinction_site_t site = extinction_at(0);
    const extinction_site_t space = {{0,0,0},1};
    const double expected[] = {0.014914883, 0.045998545, 0.254754510, 0.757042698, 0.869451958};
    const double alt[] = {0, 1, 5, 30, 90};
    const double column[] = {31.734862, 23.458448, 10.058658, 1.991731, 1};
    for (int i = 0; i < 5; ++i) {
        const double s = sin(alt[i] * acos(-1.0) / 180);
        double x, beam[3], tint[3] = {1, 1, 1};
        assert(visual_loss(optical_path(s, space, NULL)) == 0);
        const optical_path_t path = optical_path(s, site, &x);
        const double loss = visual_loss(path);
        assert(fabs(x - column[i]) < 1e-6);
        const double v = direct_beam(path, beam);
        assert(fabs(v - expected[i]) < 1e-8);
        assert(fabs(v - pow(10, -0.4 * loss)) < 1e-12);
        assert(fabs(v - (0.2126*beam[0] + 0.7152*beam[1] + 0.0722*beam[2])) < 1e-12);
        redden_point(tint, path);
        assert(tint[0] > tint[1] && tint[1] > tint[2]);
        assert(fabs(tint[2] * tint[2] - beam[2] / beam[0]) < 1e-12);
    }
}

static void check_solar_column(void)
{
    const double rad = M_PI / 180;
    // The two independent observations constrain the fitted and
    // interpolated overhead columns. Check altitude and angle order too.
    double previous = INFINITY;
    for (int m = 0; m <= 9000; m += 50) {
        double low = INFINITY;
        for (int i = 0; i <= 360; i++) {
            scattering_t sky;
            prepare_sunlight(&sky, m, i * .25 * rad, 1);
            double vertical;
            const double loss = scattering_aerosol(&sky, &vertical);
            assert(vertical > 0 && loss >= vertical - 1e-8 && loss <= low + 1e-8);
            low = loss;
            if (i != 360) continue;
            assert(fabs(loss - vertical) < 1e-8 && vertical < previous);
            previous = vertical;
            const double tau = vertical * .4 * M_LN10;
            if (!m) assert(fabs(vertical - AEROSOL_MAG) < 0.0001);
            if (m == 2350) assert(fabs(tau * pow(550./500, AEROSOL_EXPONENT) - .01) < .0002);
            assert(tau * pow(550./532, AEROSOL_EXPONENT) > .002);
        }
    }
}

// Compare the inexpensive shader fit with direct increments through the
// production tone curve, including the dark reference and twilight.
static void check_glare_response(void)
{
    const double white[] = {0.95, 1.09};
    float color[2];
    const double backgrounds[] = {0.0002, 0.001, 0.01, 0.12, 2.0};
    const double fluxes[] = {0.00001, 0.003, 0.03, 0.3};
    for (int l = 0; l < 4; ++l) for (int b = 0; b < 5; ++b) {
        const double ref = backgrounds[b], lux = fluxes[l];
        double previous[121];
        for (int level = 1; level <= 9; ++level) {
            const double bg = ref + skybrightness_artificial(level);
            const glare_response_t fit = skycolor_glare(lux, ref, bg);
            double last = 1;
            for (int i = 0; i <= 120; ++i) {
                const double cosine = cos(i * M_PI / 1800);
                const double veil = visibility_veil(lux, cosine);
                const double gain = fit.floor + fit.span / (1 + fit.slope * 2 * (1 - cosine));
                assert(gain >= 0 && gain <= last + 1e-7);
                if (level == 1) assert(gain == 1);
                else assert(gain <= previous[i] + 1e-7);
                last = previous[i] = gain;
                const double signal = skycolor_display(&night_meter, bg + veil, white, color)
                                    - skycolor_display(&night_meter, bg, white, color);
                const double baseline = skycolor_display(&night_meter, ref + veil, white, color)
                                      - skycolor_display(&night_meter, ref, white, color);
                const double error = fabs(gain - signal / baseline);
                assert(error < 0.04);
                if (i == 0 || i == 30 || i == 120) assert(error < 1e-6);
            }
        }
    }
}

static void check_target_threshold(void)
{
    // Fixed solid angle (roughly a 0.65° disk), from dark sky to twilight.
    assert(visibility_veil(0, 1) == 0);
    assert(visibility_veil(0.25, 0) == 0);
    assert(fabs(visibility_veil(0.25, 1) - 13.7 * 0.25) < 1e-12);
    const double area = 1e-4;
    const double sky[] = {SKY_DARK_REFERENCE, 0.002, 0.02, 1, 10};
    const double expected[] = {1.1904724632e-8, 3.4219378415e-8, 1.0118635593e-7,
                               4.1314087448e-7, 3.0364703403e-6};
    assert(visibility_target_threshold(0, area) ==
           visibility_target_threshold(1e-5, area));
    for (int i = 0; i < 5; ++i) {
        const double b = sky[i];
        const double point = visibility_point_source_threshold(b);
        const double diffuse = visibility_diffuse_threshold(b);
        assert(visibility_target_threshold(b, 0) == point);
        assert(fabs(visibility_target_threshold(b, area) / expected[i] - 1) < 1e-9);
        // At one steradian the threshold per unit area approaches the
        // diffuse asymptote even on a dark night.
        assert(fabs(visibility_target_threshold(b, 1) / diffuse - 1) < 0.02);
    }
    // A resolved feature should lose more sensitivity than a point,
    // but less than an effectively infinite patch of uniform emission.
    const double dark = SKY_DARK_REFERENCE;
    const double bright = 0.02;
    const double loss = visibility_target_threshold(bright, area) /
                        visibility_target_threshold(dark, area);
    assert(loss > visibility_point_source_threshold(bright) /
                  visibility_point_source_threshold(dark));
    assert(loss < visibility_diffuse_threshold(bright) /
                  visibility_diffuse_threshold(dark));
}

static void check_solar_dome(void)
{
    static sky_dome_t dome;
    const double angles[] = {-48, -13.78, -10.95, 0, 45};
    const double moon[] = {0, 0, -1};
    for (size_t i = 0; i < sizeof(angles)/sizeof(*angles); ++i) {
        double h = angles[i] * M_PI / 180;
        const double sun[] = {cos(h), 0, sin(h)};
        night_sky_t night;
        skybrightness_t sky;
        night_sky_prepare(&night, 0, 0, 1, 0);
        skybrightness_prepare(&sky, &night, 0, -M_PI/2, 0, -26.74, h);
        sky_exposure_t meter = skycolor_exposure(&sky,
            scattering_irradiance(&sky.daylight, NULL), .00025 * M_PI,
            100000 * fmax(0, sun[2]));
        static sky_dome_t incident, reference;
        sky_dome_build(&sky, &meter, sun, moon, .01, dome, incident);
        sky_exposure_t changed = meter;
        changed.inverse_grey *= 4;
        changed.daylight_weight = 1 - meter.daylight_weight;
        static sky_dome_t alternate;
        sky_dome_build(&sky, &changed, sun, moon, .01, alternate, reference);
        assert(memcmp(incident, reference, sizeof(incident)) == 0);
        if (angles[i] > 0) assert(incident[DOME_ROWS-1][0][1] > 0);
        // A Moon below the observer makes this field symmetric across
        // the solar meridian. Check both sides of the wrap and the pole.
        double peak = 0;
        for (int y = 0; y < DOME_ROWS; ++y) {
            for (int x = 0; x < DOME_COLUMNS; ++x) {
                int mirror = (DOME_COLUMNS - x) % DOME_COLUMNS;
                for (int c = 0; c < 3; ++c) {
                    double value = dome[y][x][c];
                    assert(isfinite(value) && fabs(value) < 65504);
                    assert(fabs(value - dome[y][mirror][c]) < 1e-5);
                    if (y == DOME_ROWS-1) assert(value == dome[y][0][c]);
                    peak = fmax(peak, fabs(value));
                }
            }
        }
        assert(i == 0 ? peak == 0 : peak > 0);
    }
}

static void check_observer(void)
{
    // Independent fixture for checking interpolation, units and bypass.
    observer_response_t *eye = skycolor_observer();
    eye->point_lux = 3.6e-7;
    eye->surface_light = 0.010;
    eye->dark_chroma = 0.06;
    eye->motion_scale = 16 * M_PI / 180;
    for (int i = 0; i < COLOR_RESPONSE_SIZE; ++i) {
        const double u = (double)i / (COLOR_RESPONSE_SIZE - 1);
        const double odds = pow(u, log2(2.94));
        eye->samples[i] = odds / (odds + pow(1-u, log2(2.94))) * u / (u + 0.25 * (1-u));
    }
    assert(fabs(skycolor_surface(0) - eye->dark_chroma) < 1e-12);
    assert(skycolor_surface(5) > 0.98);
    const double reference = visibility_point_source_threshold(SKY_DARK_REFERENCE);
    const double floor_lux = eye->point_lux;
    assert(fabs(skycolor_point(floor_lux, 1, 0) - 0.4) < 1e-4);
    assert(fabs(skycolor_point(2 * floor_lux, 1 + floor_lux / reference, 0) - 0.4) < 1e-4);
    assert(fabs(skycolor_point(2 * floor_lux, 1, 3 * pow(eye->motion_scale, 2)) - 0.4) < 1e-4);
    assert(skycolor_point(SKY_V_ZERO_LUX, 1, 0) > 0.9);
    assert(skycolor_point(SKY_V_ZERO_LUX, 1, 0.25) > 0.75);
    assert(skycolor_point(SKY_V_ZERO_LUX * 0.025, 1, 0) < 0.05);
    double previous = 0;
    for (int i = 0; i <= 100; ++i) {
        const double value = skycolor_surface(pow(10, -5 + i / 16.0));
        assert(value >= previous && value <= 1);
        previous = value;
        const double lux = SKY_V_ZERO_LUX * pow(10, -0.4 * (5 - i * 0.1));
        double last = 1;
        for (int j = 0; j <= 32; ++j) {
            const double background = SKY_DARK_REFERENCE * pow(2, j);
            const double ratio = visibility_point_source_threshold(background) / reference;
            const double chroma = skycolor_point(lux, ratio, 0);
            assert(chroma >= 0 && chroma <= last);
            assert(chroma >= skycolor_point(lux, ratio, 0.05));
            last = chroma;
        }
        assert(skycolor_point(lux, 1, 1) >= skycolor_point(lux * 0.95, 1, 1));
    }

    const double xz[2] = {0.76, 1.3};
    float color[2];
    const double y = skycolor_display(&night_meter, SKY_DARK_REFERENCE, xz, color);
    assert(fabs(color[0] - xz[0]) > 0.01);
    const observer_response_t original = *eye;
    for (int i = 0; i < COLOR_RESPONSE_SIZE; ++i) eye->samples[i] = 1;
    assert(skycolor_point(1e-9, 1000, 100) == 1);
    terrain_response_t terrain;
    skycolor_terrain(0, (double[]){0, 0, 0}, &terrain);
    for (int i = 0; i < 3; ++i) assert(terrain.chroma[i] == 1);
    assert(skycolor_surface(0) == 1 && skycolor_point(0, 1, 0) == 1);
    assert(skycolor_display(&night_meter, SKY_DARK_REFERENCE, xz, color) == y);
    for (int i = 0; i < 2; ++i) assert(fabs(color[i] - xz[i]) < 1e-6);
    double tint[3] = {0.5, 1, 0.8};
    skycolor_tint(tint, skycolor_point(0, 1, 0));
    assert(tint[0] == 0.5 && tint[1] == 1 && tint[2] == 0.8);
    *eye = original;
    skycolor_tint(tint, skycolor_point(0, 1, 0));
    assert(tint[0] == 1 && tint[1] == 1 && tint[2] == 1);
}

static void check_ground_color(void)
{
    const double quiet[3] = {0};
    terrain_response_t terrain;
    const double *gain = terrain.gain;
    double last = 0;
    for (int j = -5; j <= 4; ++j) {
        skycolor_terrain(pow(10, j), quiet, &terrain);
        for (int i = 0; i < 3; ++i) assert(fabs(gain[i] - 1) < 1e-14);
        assert(terrain.chroma[0] <= terrain.chroma[1]);
        assert(terrain.chroma[1] <= terrain.chroma[2]);
        assert(terrain.chroma[1] > last && terrain.chroma[1] <= 1);
        last = terrain.chroma[1];
    }
    // A saturated spectrum can yield a negative linear RGB channel.
    // The encoded terrain gain must stay finite and retain the other channels.
    skycolor_terrain(1, (double[]){-2, 8, 0}, &terrain);
    assert(gain[0] == 0 && gain[1] > gain[2] && gain[2] > 0);
    skycolor_terrain(0.25, quiet, &terrain);
    assert(terrain.chroma[0] < 0.4 && terrain.chroma[2] > 0.65);

    // A neutral background dilutes a green flash. The same source still
    // scatters green in the sky, with exactly its incident Y.
    const double green[] = {0.02, 0.2, 0.02};
    skycolor_terrain(0.001, green, &terrain);
    const double tint = gain[1] / gain[0];
    skycolor_terrain(0.25, green, &terrain);
    assert(tint > gain[1] / gain[0] && gain[1] > gain[0]);
    float xz[2];
    assert(fabs(skycolor_flash(green, 0.001, xz) - 0.148736) < 1e-12);
    assert(xz[0] < 0.90 && xz[1] < 1.0);
    assert(skycolor_flash(quiet, 1, xz) == 0 && xz[0] == 0 && xz[1] == 0);

    // The flash floor only affects the dark display response.
    const double dark = skycolor_flash_floor(.001);
    assert(dark > skycolor_flash_floor(.016) && skycolor_flash_floor(.024) == 0);
    assert(skycolor_flash_signal(0, .001, dark) == 0);
    assert(skycolor_flash_signal(.001, .001, dark) > .001);
    assert(skycolor_flash_signal(.001, 1, skycolor_flash_floor(1)) == .001);

    // Hold city light fixed while adding Moon and twilight. On a neutral
    // surface the tint should fade without introducing extra illuminance.
    night_sky_t city;
    night_sky_prepare(&city, 0, 0, 1, skybrightness_artificial(8));
    double tint_offset[3];
    skycolor_xyz_offset(city.artificial_xyz, tint_offset);
    const double ambient[] = {0.10, 0.25, 1, 10, 1000};
    double previous = INFINITY;
    for (int i = 0; i < 5; ++i) {
        skycolor_terrain(ambient[i], tint_offset, &terrain);
        const double y = 0.2126 * pow(gain[0], 2) + 0.7152 * pow(gain[1], 2)
                       + 0.0722 * pow(gain[2], 2);
        assert(fabs(y - 1) < 0.0002);
        assert(gain[0] > gain[1] && gain[1] > gain[2]);
        const double warmth = gain[0] / gain[2];
        assert(warmth < previous);
        previous = warmth;
    }
    assert(previous < 1.001);
}

static void check_sky_color(void)
{

    const sky_light_t sources[] = {
        {.night = {0.00024, 0.00025, 0.00018}}, {.moon = 0.005, .moon_xz = {0.96, 1.6}}, {.celestial = {0.0115, 0.012, 0.010}}, {.solar = 0.002, .solar_xz = {0.91, 1.8}},
    };
    const sky_light_t all = {.night = {0.00024, 0.00025, 0.00018}, .moon = 0.005, .moon_xz = {0.96, 1.6}, .celestial = {0.0115, 0.012, 0.010}, .solar = 0.002, .solar_xz = {0.91, 1.8}};
    double each[4][2], mixed[2];
    for (int i = 0; i < 4; ++i)
        skycolor_mix(&sources[i], each[i]);
    skycolor_mix(&all, mixed);
    // XYZ adds in proportion to the sources' Y, regardless of display lift.
    for (int k = 0; k < 2; ++k) {
        const double expected = (all.night[1] * each[0][k] + all.moon * each[1][k]
              + all.celestial[1] * each[2][k] + all.solar * each[3][k]) / 0.01925;
        assert(fabs(mixed[k] - expected) < 1e-12);
    }
    // Both horizon and dome use this conversion. Adaptation may alter
    // the displayed sky but must not change the input for relighting.
    double ground[3], repeated[3], rgb[3], without_ground[3], day_rgb[3];
    const sky_exposure_t day = {.daylight_weight = 1, .inverse_grey = .1};
    skycolor_observe(&night_meter, &all, rgb, ground);
    skycolor_observe(&night_meter, &all, without_ground, NULL);
    skycolor_observe(&day, &all, day_rgb, repeated);
    for (int i = 0; i < 3; ++i) {
        assert(isfinite(ground[i]) && ground[i] == repeated[i]);
        assert(isfinite(rgb[i]) && rgb[i] == without_ground[i]);
        assert(isfinite(day_rgb[i]) && day_rgb[i] != rgb[i]);
    }
    assert(each[1][1] > each[0][1] && each[1][1] > each[2][1]);
    assert(fabs(each[1][1] - sources[1].moon_xz[1]) < 1e-12);

    double last = 0;
    for (int i = 0; i <= 800; ++i) {
        float color[2];
        const double y = skycolor_display(&night_meter, pow(10, -5 + i / 80.0), mixed, color);
        assert(isfinite(y) && y > last && isfinite(color[0]) && isfinite(color[1]));
        last = y;
    }
    // Solar radiance and chroma must meet continuously across sunset.
    scattering_t daylight;
    double at_horizon[2];
    prepare_sunlight(&daylight, 0, 0, 1);
    double center = scattering_radiance(&daylight, 1, 0, at_horizon);
    for (int side = -1; side <= 1; side += 2) {
        const double h = side * 1e-7;
        prepare_sunlight(&daylight, 0, h, 1);
        double value = scattering_radiance(&daylight, 1, h, mixed);
        assert(fabs(value / center - 1) < 1e-5);
        for (int k = 0; k < 2; ++k) {
            assert(mixed[k] > 0 && isfinite(mixed[k]));
            assert(fabs(mixed[k] - at_horizon[k]) < 1e-6);
        }
    }
}

static void check_grazing_paths(void)
{
    const double rad = M_PI / 180;
    const int sites[] = {-400, 0, 20, 125, 250, 500, 1000, 1750, 2635, 4500, 6500, 9000};
    const int tangent = SKY_TANGENT, rows = SKY_LIMB_ROWS;
    assert(tangent > 0 && tangent + 2 < rows);
    double previous = 0;
    for (size_t h = 0; h < sizeof(sites)/sizeof(*sites); h++) {
        for (int i = -36; i <= 180; i++) {
            const double s = .5 * i * rad;
            scattering_t sky;
            prepare_sunlight(&sky, sites[h], s, 1);
            const scattering_limb_t limb = scattering_limb(&sky, sites[h]);
            assert(limb.dip_sine >= previous && limb.dip_sine < .06);
            previous = limb.dip_sine;
            const double r = 6371000 + fmax(sites[h], 1.65);
            assert(fabs(r * sqrt(1 - limb.dip_sine*limb.dip_sine) - 6371000) < .001);
            assert(fabs(limb.nadir_distance * limb.dip_sine - (r - 6371000) / r) < 1.e-9);
            for (int a = 0; a <= 180; a += 10) {
                for (int j = 0; j < rows; j++) {
                    double xz[2];
                    double y = scattering_limb_radiance(&sky, &limb, j, a, xz);
                    if (i == -36) { assert(y == 0); continue; }
                    assert(isfinite(y) && y > 0);
                    assert(xz[0] > 0 && xz[1] >= 0);
                    // Identical physical direction at the common grid nodes.
                    if (sites[h] >= 1000 && sites[h] != 1750 && !j && !a) {
                        double dome = scattering_radiance(&sky, 0, cos(s), NULL);
                        assert(fabs(y/dome - 1) < .001);
                    }
                }
            }
            if (i == -10 && sites[h] == 0) {
                double air = scattering_limb_radiance(&sky, &limb, tangent, 0, NULL);
                double ground = scattering_limb_radiance(&sky, &limb, rows - 1, 0, NULL);
                assert(air > 10 * ground);
            }
        }
    }
}

static void check_solar_field(void)
{
    const double rad = M_PI / 180;
    scattering_t sky;
    for (int site = -500; site <= 9500; site += 500) {
        for (int i = -80; i <= 360; i++) {
            const double alt = i * 0.25 * rad;
            prepare_sunlight(&sky, site, alt, 1);
            double xz[2];
            const double E = scattering_irradiance(&sky, xz);
            if (i <= -72) {
                assert(E == 0 && scattering_radiance(&sky, 0, cos(alt), NULL) == 0);
                continue;
            }
            assert(E > 0 && isfinite(E));
            double zenith[2], horizon[2];
            scattering_radiance(&sky, 1, sin(alt), zenith);
            scattering_radiance(&sky, 0, cos(alt), horizon);
            if (i >= -16 && i <= 16) assert(zenith[1] > horizon[1]);
            for (int h = 0; h <= 90; h += 5) {
                for (int a = 0; a <= 180; a += 15) {
                    const double dot = sin(alt)*sin(h*rad) + cos(alt)*cos(h*rad)*cos(a*rad);
                    double y = scattering_radiance(&sky, sin(h*rad), dot, xz);
                    assert(isfinite(y) && y > 0);
                    assert(xz[0] > 0 && xz[0] < 2 && xz[1] > 0 && xz[1] < 6);
                }
            }
        }
    }
}

static void check_lunar_scattering(void)
{
    // Independent of the XYZ fit, computed directly from the 40 spectral
    // transfers and lunar weights. Hold magnitude fixed to isolate colour.
    static const struct {
        double site, altitude, view, azimuth, phase, y, x, z;
    } rays[] = {
        {0, 60, 55, 10, 1.55, 0.009422451, 0.9682159, 1.411289},
        {0, 60, 55, 90, 1.55, 0.004217162, 0.9722395, 1.777489},
        {0, 60, 55, 180, 1.55, 0.003318471, 0.9755114, 1.86072},
        {0, 30, 90, 0, 90, 0.002562826, 0.9679888, 1.718072},
        {1000, 10, 10, 45, 32, 0.009530094, 0.9318644, 1.254343},
        {2635, 0, 35, 120, 60, 0.0005751138, 0.9603557, 1.322692},
        {4500, -2, 0, 10, 85, 0.004559754, 1.214076, 0.1983299},
        {6500, 15, 65, 75, 97, 0.001027578, 0.9743282, 1.868893},
        {9000, 45, 45, 150, 125, 0.001011652, 0.9847189, 1.941248},
        {0, -6, 5, 90, 45, 4.126034e-06, 1.012843, 1.222843},
    };
    const double rad = M_PI / 180;
    night_sky_t night;
    skybrightness_t sky;
    sky_light_t light;
    for (size_t i = 0; i < sizeof(rays)/sizeof(*rays); i++) {
        double m = rays[i].altitude * rad, h = rays[i].view * rad;
        double dot = sin(m)*sin(h) + cos(m)*cos(h)*cos(rays[i].azimuth * rad);
        for (int j = 0; j <= 1; j++) {
            night_sky_prepare(&night, rays[i].site, 0, 1, 0);
            skybrightness_prepare(&sky, &night, -12.73 + 5*j,
                                  m, rays[i].phase * rad, -26.74, -40 * rad);
            float total = skybrightness_base(&sky, dot, 0, sin(h), &light);
            assert(total == skybrightness_base(&sky, dot, 0, sin(h), NULL));
            assert(fabs(light.moon * (j ? 100 : 1) / rays[i].y - 1) < .005);
            assert(fabs(light.moon_xz[0] - rays[i].x) < .02);
            assert(fabs(light.moon_xz[1] - rays[i].z) < .025);
        }
    }
    // Scattering from illuminated air persists smoothly below moonset.
    double last = 0;
    for (int i = -1800; i <= 200; ++i) {
        double h = i * .01 * rad;
        prepare_moonlight(&sky.moonlight, 0, h, 4e-6, 0);
        double y = scattering_radiance(&sky.moonlight, 1, sin(h), NULL);
        assert(isfinite(y) && y >= 0);
        if (i == -1800) assert(y == 0);
        if (i > -1000) assert(y > 0 && fabs(y / last - 1) < .05);
        last = y;
    }
}

static void check_moonlit_dome(void)
{
    // The Moon and Sun are on different meridians. The sky texture must
    // retain the lunar gradient, including at astronomical twilight.
    const double rad = M_PI / 180;
    static sky_dome_t dome;
    const double h = 30 * rad;
    const double moon[] = {0, cos(h), sin(h)};
    const double angles[] = {-40, -18.001, -17.999, -12};
    double previous = 0;
    for (size_t i = 0; i < sizeof(angles)/sizeof(*angles); i++) {
        night_sky_t night;
        skybrightness_t sky;
        double s = angles[i] * rad;
        const double sun[] = {cos(s), 0, sin(s)};
        night_sky_prepare(&night, 0, 0, 1, 0);
        skybrightness_prepare(&sky, &night, -10.1, h, M_PI/2, -26.74, s);
        double phase = sky_dome_build(&sky, &night_meter, sun, moon, .01, dome, NULL);
        assert(phase == 0);
        const int y = (int)round((DOME_ROWS - 1) * sqrt(h / (M_PI/2)));
        double near = dome[y][DOME_COLUMNS/4][1];
        double far = dome[y][3*DOME_COLUMNS/4][1];
        assert(near > far && far > 0);
        if (i == 2) assert(fabs(near / previous - 1) < .001);
        previous = near;
        for (int x = 0; x < DOME_COLUMNS; ++x)
            for (int c = 0; c < 3; ++c)
                assert(dome[DOME_ROWS-1][x][c] == dome[DOME_ROWS-1][0][c]);
    }
}

static void check_diffuse_illuminance(void)
{
    // Check both diffuse integrals on an independent azimuth/altitude grid.
    const double rad = M_PI / 180;
    for (int i = 0; i <= 6; i++) {
        night_sky_t night;
        skybrightness_t sky;
        sky_light_t light;
        const double altitude = 15 * i * rad;
        night_sky_prepare(&night, 0, 0, 1, 0);
        skybrightness_prepare(&sky, &night, -12.73, altitude, 0, -26.74, altitude);
        double lunar = 0, solar = 0;
        const double step = 0.5 * rad;
        for (int j = 0; j < 180; j++) {
            const double h = (j + 0.5) * step;
            for (int k = 0; k < 360; k++) {
                const double az = (k + 0.5) * step;
                const double dot = sin(altitude) * sin(h) + cos(altitude) * cos(h) * cos(az);
                skybrightness_base(&sky, dot, dot, sin(h), &light);
                const double weight = sin(h) * cos(h) * 2 * step * step;
                lunar += light.moon * weight;
                solar += light.solar * weight;
            }
        }
        assert(fabs(scattering_irradiance(&sky.moonlight, NULL) / lunar - 1) < 0.02);
        assert(fabs(scattering_irradiance(&sky.daylight, NULL) / solar - 1) < 0.02);
    }
}

static void check_daylight_exposure(void)
{
    const double xz[] = {0.95, 1.3};
    float color[2], reference[2];
    for (int i = -90; i <= 90; i++) {
        const double alt = i * M_PI / 180;
        night_sky_t night;
        skybrightness_t sky;
        sky_light_t light;
        night_sky_prepare(&night, 1800, 0, 1, skybrightness_artificial(5));
        skybrightness_prepare(&sky, &night, -12, 0.6, 0, -26.74, alt);
        skybrightness_base(&sky, sin(0.6), sin(alt), 1, &light);
        const double beam = 120000 * fmax(0, sin(alt));
        const double diffuse = scattering_irradiance(&sky.daylight, NULL);
        const sky_exposure_t meter = skycolor_exposure(&sky, diffuse, 0.12, beam);
        assert(meter.ambient_lux > 0 && isfinite(meter.ambient_lux));
        if (i <= 0) {
            assert(fabs(meter.ambient_lux / (0.12 + diffuse) - 1) < 1e-14);
            assert(meter.daylight_weight == 0);
        } else if (i >= 12) {
            const double grey = 0.18 * meter.ambient_lux / M_PI;
            assert(fabs(skycolor_display(&meter, grey, xz, color) - 0.18) < 1e-8);
        }
        double previous = -1;
        for (int j = -40; j < 50; ++j) {
            const double y = pow(10.0, j / 10.0);
            const double value = skycolor_display(&meter, y, xz, color);
            const double original = skycolor_display(&night_meter, y, xz, reference);
            assert(isfinite(value) && value > previous);
            assert(color[0] == reference[0] && color[1] == reference[1]);
            if (i <= 0) assert(value == original);
            previous = value;
        }
    }
}

static void check_sky_brightness(void)
{
    const double rad = acos(-1) / 180;
    night_sky_t night;
    skybrightness_t sky;
    sky_light_t light;
    double previous = 0;
    for (int level = 1; level <= 9; level++) {
        night_sky_prepare(&night, 0, 0, 1, skybrightness_artificial(level));
        skybrightness_prepare(&sky, &night, -12.73, -30 * rad, 0, -26.74, -40 * rad);
        assert(scattering_irradiance(&sky.moonlight, NULL) == 0);
        const double zenith = skybrightness_base(&sky, 0, 0, 1, &light);
        assert(fabs(zenith - night.artificial_zenith - SKY_NIGHT_REFERENCE) < 2e-9);
        assert(zenith > previous && zenith == light.night[1]);
        previous = zenith;
        if (level == 1) assert(night.artificial_zenith == 0);
        if (level == 3) assert(zenith + SKY_DUST_REFERENCE > 0.0003 &&
                               zenith + SKY_DUST_REFERENCE < 0.0004);
        const double horizon = skybrightness_base(&sky, 0, 0, 0, &light);
        assert(horizon > zenith);
    }
    // Patat et al. (2006), Table 1, V band. The measured fit already
    // includes the natural sky. Only the Sun responds to a solar eclipse.
    previous = INFINITY;
    for (int i = 0; i <= 180; i++) {
        const double depression = i * 0.1;
        night_sky_prepare(&night, 2635, 0, 1, 0);
        skybrightness_prepare(&sky, &night, 0, -30 * rad, 0, -26.74, -depression * rad);
        const double y = SKY_DUST_REFERENCE +
            skybrightness_base(&sky, 0, -sin(depression * rad), 1, NULL);
        assert(y < previous);
        previous = y;
        if (i >= 50 && i <= 150) {
            const double x = depression - 5;
            const double v = 11.84 + 1.518 * x - 0.057 * x * x;
            assert(fabs(-2.5 * log10(y / 108000) - v) < 0.001);
        }
    }
    sky_light_t eclipsed;
    night_sky_prepare(&night, 0, 0, 1, skybrightness_artificial(5));
    skybrightness_prepare(&sky, &night, -10, 25 * rad, 0, -26.74, -6 * rad);
    skybrightness_base(&sky, 0, 0, 1, &light);
    night_sky_prepare(&night, 0, 0, 1, skybrightness_artificial(5));
    skybrightness_prepare(&sky, &night, -10, 25 * rad, 0, -21.74, -6 * rad);
    skybrightness_base(&sky, 0, 0, 1, &eclipsed);
    assert(light.moon == eclipsed.moon && light.night[1] == eclipsed.night[1]);
    assert(fabs(light.solar / eclipsed.solar - 100) < 0.001);
}

static void check_observer_inputs(void)
{
    // Equal steady fields at fixed solar and lunar scattering are equivalent.
    sky_light_t light = {.night = {.01, .01, .01}};
    const disk_response_t a = skycolor_disk(&light, .01, .0045, .5, 1, -.5);
    light.night[1] = .001;
    light.celestial[1] = .009;
    const disk_response_t b = skycolor_disk(&light, .01, .0045, .5, 1, -.5);
    assert(a.gain.floor == b.gain.floor && a.gain.span == b.gain.span &&
           a.gain.slope == b.gain.slope);
    const disk_response_t covered = skycolor_disk(&light, .01, .0045, .5, 0, -.5);
    assert(covered.mask_lux == 0 && covered.broad == 0 && covered.compact == 0);
    assert(skycolor_masked_background(&covered, .01, .999) == .01);
    assert(skycolor_masked_background(&b, .01, .999) > .01);
    assert(skycolor_transient_contrast(1, 1) == 1);
    assert(skycolor_transient_contrast(1, 0) < skycolor_transient_contrast(1, .75));
    assert(skycolor_transient_contrast(1, .75) == skycolor_transient_contrast(.25, 0));
}

int main(void)
{
    check_observer_inputs();
    check_observer();
    check_solar_dome();
    check_lunar_scattering();
    check_moonlit_dome();
    check_diffuse_illuminance();
    check_daylight_exposure();
    check_sky_brightness();
    check_transmission();
    check_daylight_surfaces();
    check_solar_column();
    check_target_threshold();
    check_glare_response();
    check_sky_color();
    check_solar_field();
    check_grazing_paths();
    check_ground_color();
    const double dark = SKY_DARK_REFERENCE;
    const double reference = visibility_point_source_threshold(dark);
    const double b = sqrt(sqrt(dark));
    // Published curve evaluated at a dark site and within the old plateau.
    assert(fabs(reference - 7.054471703020833e-9) < 1e-18);
    assert(fabs(visibility_point_source_threshold(0.04) - 4.569806370396349e-8) < 1e-17);
    assert(visibility_point_source_threshold(0.037) > visibility_point_source_threshold(0.032));

    double previous = visibility_point_source_threshold(0);
    double last_diffuse = visibility_diffuse_threshold(0);
    const double diffuse = visibility_diffuse_threshold(dark);
    assert(fabs(diffuse - dark * (7.633e-3 / b - 7.174e-3)) < 1e-16);
    for (int i = 0; i <= 800; i++) {
        const double sky = pow(10, -5 + i / 80.0);
        const double threshold = visibility_point_source_threshold(sky);
        assert(isfinite(threshold) && (!i || threshold > previous));
        previous = threshold;
        const double extended = visibility_diffuse_threshold(sky);
        assert(isfinite(extended) && extended >= last_diffuse);
        last_diffuse = extended;
    }
    assert(fabs(visibility_diffuse_threshold(1) - 2.720e-3) < 1e-16);
    assert(visibility_diffuse_threshold(0.02) / diffuse >
           visibility_point_source_threshold(0.02) / reference);

    const double radians = acos(-1) / 180;
    skybrightness_t full, quarter;
    night_sky_t night;
    night_sky_prepare(&night, 0, 0, 1, 0);
    skybrightness_prepare(&full, &night, -12.7, 55 * radians, 0, -26.74, -45 * radians);
    skybrightness_prepare(&quarter, &night, -10.1, 55 * radians, M_PI/2, -26.74, -45 * radians);
    const double altitude = cos(35 * radians);
    // Moonlight must not leak into the natural night term used for terrain.
    sky_light_t bright_sky, faint_sky;
    const double sun = cos(135 * radians);
    const float bright = skybrightness_base(&full, altitude, sun, 1, &bright_sky);
    const float faint = skybrightness_base(&quarter, altitude, sun, 1, &faint_sky);
    assert(night.artificial_zenith == 0);
    assert(fabs(bright - (bright_sky.night[1] + bright_sky.moon + bright_sky.solar)) < 1e-8);
    assert(bright_sky.night[1] > 0 && bright_sky.night[1] == faint_sky.night[1]);
    assert(bright_sky.moon > faint_sky.moon && faint_sky.moon > 0);
    assert(fabs((bright - faint) - (bright_sky.moon - faint_sky.moon)) < 1e-8);

    sky_light_t near, far, dim;
    skybrightness_base(&full, cos(5 * radians), sun, altitude, &near);
    skybrightness_base(&full, 0, sun, altitude, &far);
    skybrightness_base(&quarter, 0, sun, altitude, &dim);
    const double full_near = visibility_point_source_threshold(dark + near.moon);
    const double full_far = visibility_point_source_threshold(dark + far.moon);
    const double quarter_far = visibility_point_source_threshold(dark + dim.moon);
    assert(full_near > full_far && full_far > quarter_far && quarter_far > reference);
    printf("%.17g %.17g %.17g\n", (double)SKY_DARK_REFERENCE,
           (double)SKY_V_ZERO_LUX, reference);
    // Shared anchors for the WebGL surface and disk exposure curve.
    const double samples[] = {.00025, .05, 2.5, 1000};
    const double white[] = {.95047, 1.08883};
    for (int i = 0; i < 4; ++i) {
        float chroma[2];
        printf("%.17g", samples[i]);
        for (int step = 0; step <= 2; ++step) {
            const sky_exposure_t m = {.daylight_weight = step / 2., .inverse_grey = .4};
            printf(" %.17g", skycolor_display(&m, samples[i], white, chroma));
        }
        printf("\n");
    }
    return 0;
}
