/* SPDX-License-Identifier: AGPL-3.0-only */
#include "tonemapper.h"
#include "skybrightness.h"
#include <assert.h>
#include <math.h>

// Isolate the retained zoom calibration from local sky and transient masks.
int main(void)
{
    field_meter_t field = {0};
    assert(field_landscape(-.05, 1, .8) == 0);
    assert(field_landscape(.25, 1, .8) == 2000);
    assert(field_landscape(.8, 1, .8) == 4000);
    const double lux = SKY_V_ZERO_LUX * pow(10, .4 * 12.73);
    const double radius = M_PI / 720;
    field_disk(&field, lux * .4, radius, 60. / 97);
    assert(field.compact < .052);
    const double baseline = field_settle(&field, .052, 1./60);
    assert(fabs(baseline - .052) < 1e-7);
    field_disk(&field, lux * 25, radius, 5);
    const double zoomed = field.compact;
    assert(fabs(zoomed - .2461) < .0001);
    field_catalog(&field, .01);
    field_disk(&field, lux, 0, 5);
    field_disk(&field, 0, radius, 5);
    assert(field.compact == zoomed);
    const double next = field_settle(&field, baseline, 1./60);
    assert(next > baseline && next < zoomed);
    assert(field.compact == 0 && field.extended == 0);
    field.extended = .8;
    assert(field_settle(&field, next, 1./60) == .8);
    const double fading = field_settle(&field, .8, 1./60);
    assert(fading < .8 && fading > baseline);
    return 0;
}
