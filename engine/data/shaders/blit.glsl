/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

uniform mediump vec4        u_color;
uniform mediump sampler2D   u_tex;

varying highp   vec2        v_tex_pos;
#ifdef SURFACE
varying highp vec3 v_direction;
#endif
#ifdef SKY_CONTRAST
varying highp vec3 v_beam;
#endif

#ifdef VERTEX_SHADER

#includes "projections.glsl"

#ifdef OBSERVED_MESH
uniform highp mat3 u_observed_to_view;
#endif
attribute highp     vec3    a_pos;
attribute mediump   vec2    a_tex_pos;
#ifdef SKY_CONTRAST
attribute highp vec3 a_color;
#endif

void main()
{
#ifdef OBSERVED_MESH
    gl_Position = proj(u_observed_to_view * a_pos);
#else
    gl_Position = proj(a_pos);
#endif
    v_tex_pos = a_tex_pos;
#ifdef SURFACE
    v_direction = a_pos;
#endif
#ifdef SKY_CONTRAST
    v_beam = a_color;
#endif
}

#endif
#ifdef FRAGMENT_SHADER

#ifdef SKY_CONTRAST
uniform highp float u_chroma;
uniform highp sampler2D u_sky;
uniform highp vec2 u_sky_step;
#endif

#ifdef TERRAIN
precision highp float;
uniform highp vec3 u_terrain_chroma;
#endif
#includes "scene_light.glsl"
#ifdef SURFACE
#includes "surface_exposure.glsl"
#includes "dome.glsl"
#includes "terrain.glsl"
#endif

void main()
{
#ifndef TEXTURE_LUMINANCE
    highp vec4 texel = texture2D(u_tex, v_tex_pos);
#ifdef TERRAIN
    // Adapt material color at local reflectance, then apply the shared
    // illuminant. Both texture and gains use square-root encoding.
    vec3 energy = texel.rgb * texel.rgb;
    const vec3 weights = vec3(0.2126, 0.7152, 0.0722);
    float rho = dot(energy, weights);
    vec2 t = clamp((vec2(rho) - vec2(0.0, 0.18)) / vec2(0.18, 0.47), 0.0, 1.0);
    float retention = u_terrain_chroma.x + dot(t, u_terrain_chroma.yz - u_terrain_chroma.xy);
    gl_FragColor = vec4(sqrt(mix(vec3(rho), energy, retention)), texel.a) * u_color;
#else
#ifdef SKY_CONTRAST
    // Preserve luminance while tinting. Coverage carries the V loss.
    const highp vec3 weights = vec3(0.2126, 0.7152, 0.0722);
    highp vec3 energy = texel.rgb * texel.rgb;
    highp float y = dot(energy, weights);
    energy *= v_beam;
    energy *= y / max(dot(energy, weights), 1e-12);
    texel.rgb = sqrt(mix(vec3(y), energy, u_chroma));
#endif
    gl_FragColor = texel * u_color;
#endif
#else
    // Luminance mode: the texture only applies to the alpha channel.
    gl_FragColor = u_color;
    gl_FragColor.a *= texture2D(u_tex, v_tex_pos).r;
#endif
#ifdef SKY_CONTRAST
    // Decode the square-root diffuse gain stored in the sky texture.
    highp float gain = texture2D(u_sky, gl_FragCoord.xy * u_sky_step).a;
    highp float coverage = gl_FragColor.a * gain * gain
        * dot(v_beam, vec3(0.2126, 0.7152, 0.0722));
    highp vec3 signal = gl_FragColor.rgb * coverage;
    gl_FragColor = vec4(excess_light(signal), coverage);
#else
    gl_FragColor.rgb = scene_light(gl_FragColor.rgb);
#ifdef SURFACE
    if (texel.a > 0.0) {
        highp vec3 day = terrain_light(texel.rgb, normalize(v_direction));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, day, u_meter.x);
    }
#endif
#endif
}

#endif
