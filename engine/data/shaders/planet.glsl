/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.



#ifdef GL_ES
precision mediump float;
#endif

uniform lowp    vec4      u_color;
uniform mediump sampler2D u_tex;
uniform mediump mat3      u_tex_transf;
uniform highp vec3 u_beam, u_slope, u_curve;
uniform highp vec4 u_vertical;
varying highp vec3 v_beam;
uniform lowp    int       u_is_moon; // Set to 1 for the Moon only.
uniform highp   vec2      u_lunar_chroma; // Direct and reflected illumination.
uniform highp   vec3      u_lunar_light; // Sunlight, earthshine, display exposure.

uniform highp vec4 u_lunar_disk; // centre.xy, projected radius, cos(phase)
uniform highp vec2 u_lunar_axis;
uniform highp vec2 u_viewport;

// Use coverage filtering while the maximum thickness of the bright
// crescent spans only a few framebuffer pixels. No camera-FOV cutoff.
highp float lunar_filter()
{
    // At high magnification retain the atlas relief and atmospheric
    // distortion of the actual mesh, even close to new Moon.
    highp float width = u_lunar_disk.z * min(1.0, 1.0 + u_lunar_disk.w);
    return (1.0 - smoothstep(2.0, 6.0, width))
         * (1.0 - smoothstep(80.0, 160.0, u_lunar_disk.z));
}

uniform highp   vec4      u_sun; // Sun pos (xyz) and radius (w).

#ifdef HAS_SHADOW
// Up to four spheres for illumination ray tracing.
uniform mediump sampler2D u_shadow_color_tex; // Used for the Moon.
uniform lowp    int       u_shadow_spheres_nb;
uniform highp   mat4      u_shadow_spheres;
#endif

varying highp   vec3 v_mpos;
varying mediump vec2 v_tex_pos;
varying lowp    vec4 v_color;
varying highp   vec3 v_normal;

#ifdef VERTEX_SHADER

#includes "projections.glsl"

attribute highp   vec3 a_pos;     // View position.
attribute highp   vec3 a_mpos;    // Model position.
attribute mediump vec2 a_tex_pos;
attribute lowp    vec3 a_color;
attribute highp   vec3 a_normal;

void main()
{
    gl_Position = proj(a_pos);
    highp float dz = dot(normalize(a_pos), u_vertical.xyz) - u_vertical.w;
    v_beam = u_beam * exp(dz * (u_slope + dz * u_curve));
    if (u_is_moon == 1 && u_lunar_disk.z > 0.0) {
        // Reserve a pixel at the limb for partial coverage. This does
        // not change the radius used for illumination or occultation.
        highp vec2 centre = 2.0 * u_lunar_disk.xy / u_viewport - 1.0;
        gl_Position.xy += (gl_Position.xy - centre * gl_Position.w)
                        * (lunar_filter() / u_lunar_disk.z);
    }

    v_mpos = a_mpos;
    v_tex_pos = (u_tex_transf * vec3(a_tex_pos, 1.0)).xy;
    v_color = vec4(a_color, 1.0) * u_color;

    v_normal = normalize(a_normal);
}

#endif
#ifdef FRAGMENT_SHADER

/*
 * Compute the illumination if we only consider a single sphere in the scene.
 * Parameters:
 *   p       - The surface point where we compute the illumination.
 *   sphere  - A sphere: xyz -> pos, w -> radius.
 *   sun_pos - Position of the sun.
 *   sun_r   - Precomputed sun angular radius from the given point.
 */
float illumination_sphere(highp vec3 p, highp vec4 sphere,
                          highp vec3 sun_pos, highp float sun_r)
{
    // Sphere angular radius as viewed from the point.
    highp float sph_r = asin(sphere.w / length(sphere.xyz - p));
    // Angle <sun, pos, sphere>
    highp float d = acos(min(1.0, dot(normalize(sun_pos - p),
                                normalize(sphere.xyz - p))));

    if (d >= sun_r + sph_r) return 1.0;
    if (d <= sph_r - sun_r) return d / (sph_r - sun_r) * 0.6;
    if (d <= sun_r - sph_r) return 1.0 - sph_r * sph_r / (sun_r * sun_r);
    return ((d - abs(sun_r - sph_r)) /
            (sun_r + sph_r - abs(sun_r - sph_r))) * 0.4 + 0.6;
}

/*
 * Compute the illumination at a given point.
 * Parameters:
 *   p       - The surface point where we compute the illumination.
 */
float illumination(highp vec3 p)
{
#ifndef HAS_SHADOW
    return 1.0;
#else
    if (u_shadow_spheres_nb == 0) return 1.0;
    mediump float ret = 1.0;
    highp float sun_r = asin(u_sun.w / length(u_sun.xyz - p));
    for (int i = 0; i < 4; ++i) {
        if (u_shadow_spheres_nb > i) {
            highp vec4 sphere = u_shadow_spheres[i];
            ret = min(ret, illumination_sphere(p, sphere, u_sun.xyz, sun_r));
        }
    }
    return ret;
#endif
}

#includes "scene_light.glsl"
#includes "surface_exposure.glsl"
uniform highp vec3 u_background;
uniform highp vec3 u_lunar_response;

// Lommel-Seeliger reflection normalized to unity at full Moon.
highp float lunar_reflectance(highp float incidence, highp float emergence)
{
    return 2.0 * incidence / max(incidence + emergence, 1e-6);
}

// Average radiance before the nonlinear exposure, with independent
// detection for the lit surface and the region receiving only earthshine.
highp vec3 lunar_radiance(vec3 albedo_texel, highp vec3 area)
{
    highp float sunlight = u_lunar_light.x * area.z / max(area.y, 1e-8);
#ifdef HAS_SHADOW
    float illu = illumination(v_mpos);
    sunlight *= illu * smoothstep(0.60, 0.66, illu);
#endif

    // The existing atlas supplies terrain contrast around its mean albedo.
    highp vec3 albedo = 0.36 + 1.45 * albedo_texel;
    highp vec3 surface = albedo * v_beam;
    highp float y = dot(surface, photopic);
    highp vec3 lit = mix(vec3(y), surface, u_lunar_chroma.x) * sunlight;
    highp vec3 earth = mix(vec3(y), surface, u_lunar_chroma.y) * u_lunar_light.y;
    highp vec3 luminance = lit * area.y + earth * area.x;
    highp float excess = dot(luminance, photopic);
    highp float exposure = 0.32 * sqrt(excess / u_lunar_light.z);
    highp vec3 color = luminance * (exposure / max(excess, 1e-10));

#ifdef HAS_SHADOW
    if (illu < 0.99) {
        vec4 shadow_col = texture2D(u_shadow_color_tex, vec2(illu, 0.5));
        color = mix(color, scene_light(shadow_col.rgb), shadow_col.a);
    }
#endif
    if (u_lunar_response.z > 0.0) {
        // Finite-area detection in physical units, before exposure. Keep the
        // lit and Earth-lit areas distinct even at very small phase angles.
        highp vec2 contrast = vec2(sunlight + u_lunar_light.y, u_lunar_light.y)
                            * y / max(u_lunar_response.xy, vec2(1e-10));
        highp vec2 detected = smoothstep(vec2(.5), vec2(1.5), contrast);
        highp vec3 signal = (lit + earth) * (area.y * detected.x)
                          + earth * ((area.x - area.y) * detected.y);
        // The subsequent sky pass adds the background exactly once.
        highp vec3 increment = expose_surface(u_background + signal, u_meter.x)
                             - expose_surface(u_background, u_meter.x);
        color = mix(color, increment, u_lunar_response.z);
    }
    return color;
}

// In sunward coordinates a row of the projected sphere extends from
// -h to +h. Its lit interval starts at -h*cos(phase). Clip both spans
// analytically across a pixel so even an extremely thin arc keeps its area.
// The other axis uses quadrature, confined to the lunar footprint.
highp vec3 lunar_coverage(highp vec2 pixel)
{
    highp float r = u_lunar_disk.z, c = u_lunar_disk.w;
    highp float s = sqrt(max(0.0, 1.0 - c*c));
    highp vec2 axis = u_lunar_axis;
    highp float x = dot(pixel, axis);
    highp float y = dot(pixel, vec2(-axis.y, axis.x));
    highp float left = x - .5, right = x + .5;
    highp float lo = max(-r, y - .5), hi = min(r, y + .5);
    highp float stepY = max(0.0, hi - lo) / 6.0;
    highp vec3 sum = vec3(0.0);
    for (int i = 0; i < 6; ++i) {
        highp float row = lo + (float(i) + .5) * stepY;
        highp float h = sqrt(max(0.0, r*r - row*row));
        highp float a = max(-c*h, left), b = min(h, right);
        highp float lit = max(0.0, b - a);
        highp float mid = (a + b) * .5;
        highp float z = sqrt(max(0.0, h*h - mid*mid));
        highp float incidence = max(0.0, s*mid + c*z);
        sum += vec3(max(0.0, b - max(-h, left)), lit,
                    lit * lunar_reflectance(incidence, z));
    }
    return sum * stepY;
}

highp vec4 lunar_surface(vec3 albedo, highp vec3 normal, highp vec3 light_dir)
{
    highp float incidence = max(0.0, dot(normal, light_dir));
    highp float emergence = max(0.0, dot(normal, normalize(-v_mpos)));
    highp float value = lunar_reflectance(incidence, emergence);
    highp vec3 area = vec3(1.0, step(1e-8, incidence), value);
    highp float amount = lunar_filter();
    if (amount > 0.0 && u_lunar_disk.z > 0.0) {
        highp vec2 p = gl_FragCoord.xy - u_lunar_disk.xy;
        highp float inside = step(dot(p, p), u_lunar_disk.z * u_lunar_disk.z);
        area = mix(area * inside, lunar_coverage(p), amount);
        if (area.x < 1e-6) discard;
    }
    // Alpha occludes the background stars, not the lunar light a second time.
    return vec4(lunar_radiance(albedo, area) / area.x, area.x);
}

void main()
{
    vec3 n = normalize(v_normal);
    if (u_is_moon == 1) {
        vec4 albedo = texture2D(u_tex, v_tex_pos) * v_color;
        highp vec4 disk = lunar_surface(albedo.rgb, n, normalize(u_sun.xyz - v_mpos));
        gl_FragColor = vec4(disk.rgb, disk.a * albedo.a);
    } else {
        // Grey-atmosphere limb darkening. The projected mean of 0.4 + 0.6μ
        // is 0.8. Keep extinction in the shared beam and glare in the compositor.
        highp float mu = max(0.0, dot(normalize(-v_mpos), n));
        gl_FragColor = vec4(scene_light(sqrt(v_beam * (0.4 + 0.6 * mu))), v_color.a);
    }
}

#endif
