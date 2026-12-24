/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Modified to support plain strokes at the current framebuffer scale.
uniform   highp     vec2    u_win_size;
uniform   lowp      float   u_line_width;
uniform   mediump   float   u_pixel_scale;
uniform   lowp      vec4    u_color;



varying   mediump   vec2    v_uv;

#ifdef VERTEX_SHADER

#includes "projections.glsl"

attribute highp     vec3    a_pos;
attribute highp     vec2    a_wpos;
attribute highp     vec2    a_tex_pos;

void main()
{
    gl_Position = proj(a_pos);
    gl_Position.xy = (a_wpos / u_win_size - 0.5) * vec2(2.0, -2.0);
    gl_Position.xy *= gl_Position.w;
    v_uv = a_tex_pos;

}

#endif
#ifdef FRAGMENT_SHADER
#includes "scene_light.glsl"

void main()
{
    mediump float dist = abs(v_uv.y);
    mediump float edge = 0.5 * u_line_width - dist;
    // Fraction of a framebuffer pixel covered across the stroke.
    mediump float coverage = clamp(edge * u_pixel_scale + 0.5, 0.0,
                                   min(1.0, u_line_width * u_pixel_scale));
    gl_FragColor = vec4(u_color.rgb, u_color.a * coverage);


    gl_FragColor.rgb = scene_light(gl_FragColor.rgb);
}

#endif
