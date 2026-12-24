/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-19 to apply the optical response after atmospheric scattering.

#ifdef GL_ES
precision mediump float;
#endif

uniform highp vec4  u_moon; // Observed direction and linear aureole strength.
uniform highp vec3  u_moon_tint;
uniform highp vec3  u_glare_response;
uniform highp float u_sky_exposure;
uniform highp float u_flash_gain;
uniform highp float u_flash_scale;

varying mediump vec4        v_color;
varying highp vec3          v_sky_pos;
varying highp vec2          v_lens;
uniform highp mat3 u_observed_to_view;

#ifdef VERTEX_SHADER

#includes "projections.glsl"

attribute highp   vec3       a_pos;
// Ambient, flash, and the cached local response to diffuse light.
attribute highp   vec3       a_luminance;

// Unit-Y X/Z ratios for cached ambient light and this frame's scatter.
attribute highp vec4 a_color;

highp vec3 sky_rgb(highp vec2 xz, highp float y)
{
    const highp mat3 xyz_to_rgb = mat3(3.2406, -0.9689, 0.0557,
                                      -1.5372, 1.8758, -0.2040,
                                      -0.4986, 0.0415, 1.0570);
    return y * (xyz_to_rgb * vec3(xz.x, 1.0, xz.y));
}

void main()
{
    v_sky_pos = a_pos;
    gl_Position = proj(u_observed_to_view * a_pos);
    v_lens = 0.5 * gl_Position.xy / vec2(u_proj_mat[0][0], u_proj_mat[1][1]);

    // The cached ambient sky has its own tone curve. Brief flashes use
    // scene exposure and cannot change the adaptation of the ambient sky.
    highp float pulse = log(1.0 + u_flash_scale * a_luminance.y) * u_flash_gain;
    highp float total = a_luminance.x * u_sky_exposure + pulse;
    highp vec2 xz = mix(a_color.xy, a_color.zw, pulse / max(total, 1.0e-9));
    v_color = vec4(sky_rgb(xz, total), a_luminance.z);
}

#endif
#ifdef FRAGMENT_SHADER
uniform highp sampler2D u_tex;
#includes "dome.glsl"

// Invert the stereographic lens before looking up the stationary dome.
// Negative elevations sample incident sky for reflections. Direct paths
// below horizontal are resolved later, before the terrain is drawn.
highp vec3 scattered_sky()
{
    highp float r2 = dot(v_lens, v_lens);
    highp vec3 ray = (vec3(2.0 * v_lens, r2 - 1.0) / (1.0 + r2)) * u_observed_to_view;
    return texture2D(u_tex, dome_uv(ray)).rgb * u_sky_exposure;
}

void main()
{
    highp vec3 rgb = v_color.rgb;
    if (u_dome_uv.y > 0.0) rgb += scattered_sky();
    // The lunar aureole has a separate angular profile.
    if (u_moon.w > 0.0 && v_sky_pos.z > -0.07 && dot(v_sky_pos, u_moon.xyz) > 0.96) {
        highp vec3 direction = normalize(v_sky_pos);
        highp vec3 offset = direction - u_moon.xyz;
        highp float r2 = dot(offset, offset);
        highp float core = 0.68 / (1.0 + r2 / 0.00016);
        highp float wings = 0.32 / (1.0 + r2 / 0.00155);
        highp float fade = 1.0 - smoothstep(0.014, 0.045, r2);
        // Extend the glow below the horizon. The panorama occludes the glow.
        highp float horizon = smoothstep(-0.07, 0.0, direction.z);
        highp float signal = u_moon.w * (core + wings) * fade * horizon;
        highp float gain = u_glare_response.x + u_glare_response.y / (1.0 + u_glare_response.z * r2);
        rgb += u_moon_tint * (signal * gain);
    }
    gl_FragColor = vec4(rgb, v_color.a);
}

#endif
