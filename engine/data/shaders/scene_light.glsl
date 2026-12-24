// SPDX-License-Identifier: AGPL-3.0-only
// Decode legacy textures and fitted photometric profiles at the source.
// All additive draws supply relative linear RGB, including values above white.
highp vec3 scene_light(highp vec3 s)
{
    s = max(s, vec3(0.0));
    return mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
}

// Profile calibration used a neutral background at display code 20.
highp vec3 excess_light(highp vec3 increment)
{
    return scene_light(vec3(20.0 / 255.0) + increment) - 0.006995410187;
}
