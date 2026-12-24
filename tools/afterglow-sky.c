// SPDX-License-Identifier: AGPL-3.0-only
// Native reference for the visual survey. The app uses the same functions
// through its WebAssembly sky map and interpolated target contrast table.
// This fixed survey has no date or ecliptic orientation, so it retains the
// nominal dust allocation in the natural reference.
#include "skybrightness.h"
#include "visibility.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv)
{
    if (argc != 6) return 1;
    const double rad = M_PI / 180.0;
    const double sigma = atof(argv[1]), area = 2 * M_PI * sigma * sigma;
    const double base = visibility_target_threshold(SKY_DARK_REFERENCE, area);
    const double moon = atof(argv[3]) * rad, sun = atof(argv[4]) * rad;
    const double eye_lux = atof(argv[5]);
    skybrightness_t sky;
    night_sky_t night;
    night_sky_prepare(&night, 0, 0, 1, skybrightness_artificial(atoi(argv[2])));
    skybrightness_prepare(&sky, &night, -12.74, moon, 0, -26.74, sun);
    // Azimuth measured from the illumination source, perpendicular to
    // the radiant. Moon and twilight scenarios run separately.
    for (int alt = 0; alt <= 90; alt++) {
        float gains[181];
        for (int az = 0; az <= 180; az++) {
            double z = sin(rad * alt), h = cos(rad * alt) * cos(rad * az);
            double cosine = fmin(1.0, z * sin(moon) + h * cos(moon));
            double bg = skybrightness_base(&sky, cosine,
                z * sin(sun) + h * cos(sun), z, NULL);
            bg += SKY_DUST_REFERENCE + visibility_veil(eye_lux, cosine);
            gains[az] = fmin(1, base / visibility_target_threshold(bg, area));
        }
        if (fwrite(gains, sizeof(float), 181, stdout) != 181) return 1;
    }
    return 0;
}
