// SPDX-License-Identifier: AGPL-3.0-only
uniform highp vec2 u_dome_uv;

// Mirror negative elevations onto the upper hemisphere for reflections.
highp vec2 dome_uv(highp vec3 ray)
{
    highp float u = dot(ray.xy, ray.xy) > 1e-12 ? atan(ray.y, ray.x) / 6.28318530718 : 0.0;
    highp float v = sqrt(asin(min(1.0, abs(ray.z))) / 1.57079632679);
    return vec2(u + u_dome_uv.x, (v - 0.5) * u_dome_uv.y + 0.5);
}
