/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-12 for compact stellar cores, scatter and head motion.

uniform lowp vec4 u_color;

// Size of the core point, not including the halo relative to the total
// size of the rendered point.
// 0 -> only halo (not supported), 1 -> no halo
uniform lowp float u_core_size;

varying mediump vec4 v_color;
#ifdef STELLAR
varying mediump vec4 v_profile; // quadratic term, wing weight, quartic term, extent
// Maximal extent and fade scale of the resolved profile.
const mediump float pointRadius = 2.25;
// Scale only the scattered light. Core sampling and magnitude stay independent.
const mediump float haloScale = 0.90;
#ifdef STAR
varying mediump float v_detail;
varying mediump vec3 v_spikes; // phase direction and blended ray count
varying mediump vec4 v_distortion; // angular offset and ray strength gradient
#endif
#ifdef MOTION
varying mediump vec3 v_shape;   // symmetric, unit-determinant inverse stretch
varying mediump vec2 v_wake;    // offset toward the trail
#endif
#endif

#ifdef VERTEX_SHADER

#ifdef STELLAR
// One effective point response for stars, unresolved planets and meteor heads.
// Radius squared carries the tone-mapped light down to subpixel scales.
// Smooth the transition to a fixed sampling footprint in framebuffer pixels.
const highp float samplingRadius = 2.1;

highp float sampledRadius(highp float radius)
{
    const highp float blend = 0.6;
    highp float overlap = max(0.0, blend - abs(radius - samplingRadius));
    return max(radius, samplingRadius) + overlap * overlap / (4.0 * blend);
}

highp float sampledAmplitude(highp float ratio)
{
    // Spread the same light over the larger footprint. The additive buffer
    // uses display codes. Invert the measured integral on a dark background
    // (0.30 a + 0.70 a²), then correct its small midtone residual.
    highp float fraction = ratio * ratio;
    highp float a = 2.0 * fraction / (sqrt(0.09 + 2.8 * fraction) + 0.30);
    return a * (1.0 + 0.10 * a * (1.0 - a));
}
#endif

attribute lowp    vec4  a_color;
attribute highp float a_size;
#ifdef STAR
attribute highp vec2 a_star_optics; // catalog seed, signed scintillation
uniform highp float u_spike_time; // seconds modulo 64, negative when disabled
#endif
#ifdef MOTION
attribute highp vec2 a_motion;
#endif

#ifdef IS_3D
    #include "projections.glsl"
    attribute highp   vec3  a_pos;
#else
    attribute highp   vec2  a_pos;
#endif

void main()
{
    #ifdef IS_3D
        gl_Position = proj(a_pos);
    #else
        gl_Position = vec4(a_pos, 1.0, 1.0);
    #endif

    v_color = a_color * u_color;
    #ifdef STELLAR
    #ifdef STAR
    highp float radius = a_size / 256.0;
    #else
    highp float radius = a_size;
    #endif
    highp float size = sampledRadius(radius);
    v_color.a *= sampledAmplitude(radius / size);
    mediump float resolved = smoothstep(2.4, 9.5, size);
    // Decode square-root catalog tints at unit Y. Calibrate the scalar
    // profile against the RMS brightness of the catalog A0 reference.
    mediump vec3 energy = v_color.rgb * v_color.rgb;
    v_color.rgb = energy / max(dot(energy, vec3(0.2126, 0.7152, 0.0722)), 0.00001);
    v_color.a *= 0.86;
    // A flatter center reduces peak variation as a faint source crosses a
    // pixel boundary. Steepen the shoulder to avoid adding a diffuse halo.
    // The gain fits the same integrated light through the transition.
    mediump float pixel = 1.0 - smoothstep(samplingRadius, 3.7, size);
    mediump float gain = 1.0 - 0.215 * (1.0 - resolved) / (1.0 + 9.0 * resolved);
    v_color.a *= gain - 0.194 * pixel + 0.025 * pixel * (1.0 - pixel);
    mediump float wingGain = 0.649 + 0.075 * (1.0 - resolved);
    mediump float wings = wingGain * (6.0 * resolved) / (1.0 + 5.0 * resolved);
    // The compact core contributes less than half a display step beyond
    // 1.45 radii. Expand the sprite only as the resolved wings appear.
    mediump float extent = mix(1.45, pointRadius, smoothstep(2.4, 2.6, size));
    v_profile = vec4(0.80 * (1.0 + 4.75 * resolved) - 0.675 * pixel, wings, 0.80 * pixel, extent);
    gl_PointSize = 2.0 * size * extent;
    #ifdef STAR
    v_detail = smoothstep(2.6, 8.0, size);
    // A catalog seed fixes the resting orientation and the range of counts.
    highp float seed = a_star_optics.x;
    highp float phase = 6.2831853 * seed;
    highp float pattern = fract(seed * 13.0 + 0.17);
    highp float count = 3.0 + floor(5.0 * pattern);
    mediump vec2 direction = vec2(cos(phase), sin(phase));
    v_distortion = vec4(0.105 * direction, 0.09 * direction.yx);
    // Odd orders use the reflected phase so adjacent patterns don't all
    // share a ray on the same side of the star.
    if (mod(count, 2.0) > 0.5) direction = direction.yx;
    if (size > 2.6 && u_spike_time >= 0.0) {
        // Integer cycles keep the wrap continuous. Reuse the two slower
        // waves for count changes, independent of the faster angle jitter.
        highp vec4 cycles = vec4(83.0, 137.0, 39.0, 15.0) + floor(11.0 * (seed + 1.0));
        highp vec4 wave = sin(phase * vec4(3.0, -7.0, 13.0, 19.0)
                            + (6.2831853 / 64.0) * u_spike_time * cycles);
        v_distortion += vec4(0.071, 0.071, 0.14, 0.14) * wave;
        count = clamp(4.0 + 2.0 * pattern + dot(wave.zw, vec2(0.34, 1.12)), 3.0, 7.0);
        count = floor(count) + smoothstep(0.0, 1.0, fract(count));
    }
    v_spikes = vec3(direction, count);
    v_color.a *= 1.0 + a_star_optics.y;
    #endif
    #ifdef MOTION
    // Stretch the compact core along the projected flight and narrow it
    // across the path. Zero travel gives the identity, including at the radiant.
    highp float d2 = dot(a_motion, a_motion);
    highp float stretch = 1.0 + 0.14 * resolved * d2 / (0.023 + d2);
    highp float k = (1.0 / stretch - stretch) / max(d2, 0.000001);
    v_shape = vec3(stretch, 0.0, stretch) + k * a_motion.xxy * a_motion.xyy;
    // Keep the wake bias slight, even for a fast transverse flight.
    v_wake = a_motion * inversesqrt(d2 + 0.017) * 0.09 * resolved;
    #endif
    #else
    gl_PointSize = a_size * 2.0 / u_core_size;
    #endif
}

#endif
#ifdef FRAGMENT_SHADER

#includes "scene_light.glsl"

#ifdef STAR
// A direction at angle a times a direction at angle b gives angle a + b.
mediump vec2 rotateDir(mediump vec2 a, mediump vec2 b)
{
    return mat2(a.x, a.y, -a.y, a.x) * b;
}
#endif

void main()
{
    mediump float k;
    #ifdef STELLAR
    mediump vec2 point = gl_PointCoord * 2.0 - 1.0;
    mediump vec2 uv = point * v_profile.w;
    mediump float r2 = dot(uv, uv);
    #ifdef MOTION
    mediump vec2 axis = vec2(dot(uv, v_shape.xy), dot(uv, v_shape.yz));
    mediump float core2 = dot(axis, axis);
    #else
    mediump float core2 = r2;
    #endif
    // Moffat beta from Trujillo et al. (2001). The sampling correction
    // vanishes once the core is well resolved.
    mediump float core = pow(1.0 + (v_profile.x + v_profile.z * core2) * core2, -4.765);
    #ifdef STAR
    // Ease the outer shoulder into the same radial scale as the spikes.
    const mediump float wingScale = 0.8;
    mediump float radial = r2 / (haloScale * haloScale);
    mediump float scatter = radial * mix(1.0, 1.0 / (wingScale * wingScale),
                                         smoothstep(0.0, 0.6, radial));
    if (v_detail > 0.0) {
        // Perturb the angular coordinate only. Its length never sets brightness.
        mediump vec2 skew = uv + 0.125 * v_spikes.y * uv.yx + sqrt(r2) * v_distortion.xy;
        mediump vec2 dir = skew * inversesqrt(max(dot(skew, skew), 0.0001));
        // Use order 4 or 6 and its nearest odd neighbor. Both branches
        // meet at order 5 with the same phase, so no ray snaps into place.
        mediump vec2 two = rotateDir(dir, dir);
        mediump vec2 even = rotateDir(two, two);
        mediump float delta = v_spikes.z - 4.0;
        if (delta > 1.0) {
            even = rotateDir(even, two);
            delta -= 2.0;
        }
        mediump vec2 odd = rotateDir(even, vec2(dir.x, sign(delta) * dir.y));
        mediump vec2 lobes = vec2(dot(even, v_spikes.xy), dot(odd, v_spikes.yx));
        lobes = clamp(0.5 + 0.5 * lobes, 0.0, 1.0);
        lobes *= lobes * lobes;
        lobes *= lobes;
        mediump float ray = mix(lobes.x, lobes.y, abs(delta));
        ray *= min(1.0, 0.85 + dot(dir, v_distortion.zw));
        mediump float envelope = scatter / (0.10 + scatter);
        mediump float shape = -0.25 + 1.10 * scatter
                            - (0.46 + 0.39 * scatter) * ray;
        scatter *= 1.0 + v_detail * envelope * shape;
    }
    mediump float falloff = 0.672 * scatter;
    const mediump float recovery = 0.90;
    #else
    // Smooth heads and unresolved planets have no rays. Match the stellar
    // integral with a continuous shoulder, keeping a faint outer skirt.
    #ifdef MOTION
    mediump vec2 skew = axis + v_wake * min(0.6, core2 / (0.43 + core2));
    mediump float d2 = dot(skew, skew);
    #else
    mediump float d2 = r2;
    #endif
    d2 /= haloScale * haloScale;
    mediump float falloff = (0.85 + 0.11 * d2) * d2;
    const mediump float recovery = 0.74;
    #endif
    mediump float wing = 1.0 / (1.0 + falloff);
    wing *= wing;
    wing *= wing;
    // Restore light in the shoulder without raising the peak or cutting off
    // the tail. Each profile is fitted to the same integrated linear light.
    wing *= 1.0 + recovery * wing * (1.0 - wing);
    k = mix(core, wing, v_profile.y);
    k *= 1.0 - smoothstep(0.49, 1.0, r2 / (pointRadius * pointRadius));
    highp float signal = min(1.0, v_color.a * clamp(k, 0.0, 1.0));
    highp float energy = excess_light(vec3(signal)).r;
    gl_FragColor = vec4(energy * v_color.rgb, 1.0);
#else
    mediump float dist = 2.0 * distance(gl_PointCoord, vec2(0.5, 0.5));
    // Center bright point.
    k = smoothstep(u_core_size * 1.25, u_core_size * 0.75, dist);

    // Halo
    k += smoothstep(1.0, 0.0, dist) * 0.08;
    gl_FragColor.rgb = scene_light(v_color.rgb);
    gl_FragColor.a = min(1.0, v_color.a * clamp(k, 0.0, 1.0));
    #endif
}

#endif
