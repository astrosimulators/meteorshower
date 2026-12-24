/* SPDX-License-Identifier: AGPL-3.0-only */
#include "terrain.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

static terrain_mask_t *load_mask(const char *key)
{
    char path[128];
    snprintf(path, sizeof(path), "site/skydata/landscapes/%s/coverage.bin", key);
    FILE *f = fopen(path, "rb");
    assert(f && !fseek(f, 0, SEEK_END));
    long size = ftell(f);
    assert(size > 12);
    rewind(f);
    uint32_t *data = malloc(size);
    assert(data && fread(data, size, 1, f) == 1);
    fclose(f);
    assert(!terrain_decode(data, size - 1));
    terrain_mask_t *mask = terrain_decode(data, size);
    assert(mask);
    free(data);
    return mask;
}

static void check_profile(const terrain_profile_t *profile)
{
    assert(profile);
    double max_lift = 0;
    for (int a = 0; a < 720; a++) {
        double az = a * (M_PI / 360), n = cos(az), e = sin(az);
        double depression = terrain_lift(profile, 0, n, e);
        max_lift = fmax(max_lift, depression);
        for (int k = 0; k <= 6; k++) {
            double limb = -.01 * k;
            double lift = terrain_lift(profile, limb, n, e);
            assert(lift >= 0 && lift <= depression);
            assert(lift - depression >= limb - 1e-14);
            if (-limb >= depression) assert(lift == 0);
            double previous = -2;
            for (int i = -128; i <= 128; i++) {
                double up = i / 128.;
                double z = terrain_height(up, lift);
                assert(z > previous);
                if (fabs(up) >= TERRAIN_Z_LIMIT) assert(z == up);
                assert(asin(z) - asin(up) <= TERRAIN_MAX_ANGLE);
                assert(fabs(terrain_source_height(z, lift) - up) < 1e-8);
                previous = z;
            }
        }
    }
    assert(max_lift > 0);
    assert(fabs(terrain_lift(profile, 0, 1, 1e-12)
              - terrain_lift(profile, 0, 1, -1e-12)) < 1e-10);
}

static void check_mask(const terrain_mask_t *mask)
{
    assert(mask);
    int partial = 0, hidden = 0;
    for (int a = 0; a < 360; a += 3) {
        const double az = a * M_PI / 180;
        const double n = cos(az), e = sin(az);
        for (int h = 0; h < 18; ++h) {
            const double z = sin((h + .5) * M_PI / 180);
            const double c = sqrt(1 - z*z), ray[] = {n*c, e*c, z};
            const double fraction = terrain_clear_fraction(mask, 0, ray, .0045, NULL);
            assert(fraction >= 0 && fraction <= 1);
            if (fraction > 0 && fraction < 1) ++partial;
            if (fraction == 0) ++hidden;
            assert(terrain_blocked(mask, 0, az, z) == terrain_blocked(mask, 0, az-2*M_PI, z));
            assert(terrain_clear_fraction(mask, 0, ray, 0, NULL) ==
                   !terrain_blocked(mask, 0, az, z));
        }
    }
    assert(hidden > 0 && partial > 0);
    assert(terrain_clear_fraction(mask, 0, (double[]){0, 0, 1}, .0045, NULL) == 1);
}

int main(void)
{
    const char *keys[] = {"guereins", "high-tatras", "atlantic-cliffs"};
    for (int i = 0; i < 3; i++) {
        terrain_mask_t *mask = load_mask(keys[i]);
        check_mask(mask);
        if (i < 2) check_profile(terrain_profile(mask));
        else assert(!terrain_profile(mask));
        free(mask);
    }
    assert(terrain_lift(NULL, 0, 1, 0) == 0);
    return 0;
}
