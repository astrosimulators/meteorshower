// SPDX-License-Identifier: AGPL-3.0-only
// Match skycolor_display: photopic weight, inverse grey luminance, sky gain.
// Input linear RGB has CIE Y in cd/m². Adaptation and gamut fitting follow
// later, in the same pass as the rest of the scene.
uniform highp vec3 u_meter;
const highp vec3 photopic = vec3(.2126, .7152, .0722);

highp vec3 expose_surface(highp vec3 light, highp float daylight)
{
    highp float y = max(dot(light, photopic), 1e-10);
    highp float x = (0.18 / 0.82) * pow(y * u_meter.y, .72);
    highp float mapped = x / (1.0 + x);
    if (daylight < 1.0) {
        highp float twilight = .0049 + .014 * log(1.0 + (y - .00025) / .0015)
                                    + .050 * log(1.0 + y / .55);
        mapped = mix(twilight, mapped, daylight);
    }
    return light * (mapped * u_meter.z / y);
}
