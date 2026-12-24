// SPDX-License-Identifier: AGPL-3.0-only
uniform highp sampler2D u_surface;
uniform highp vec2 u_face;
uniform highp sampler2D u_incident;
uniform highp vec3 u_sun_dir;
uniform highp vec3 u_direct;      // solar horizontal RGB lux / pi
uniform highp vec3 u_indirect;    // remaining horizontal RGB lux / pi
uniform highp vec3 u_depth;       // local extinction per km

// Sample incident light before exposure. As in the surface model,
// approach hemispherical diffuse illumination at the twilight join.
highp vec3 reflected_sky(highp vec3 view)
{
    highp vec3 incident = texture2D(u_incident, dome_uv(view)).rgb * 16.0;
    highp float y = max(.00001, dot(incident, photopic));
    highp vec3 diffuse = incident * (dot(u_indirect, photopic) / y);
    return mix(diffuse, incident, smoothstep(.88, 1.0, u_meter.x));
}

float fresnel(float cosine)
{
    float x = 1.0-clamp(cosine, 0.0, 1.0);
    return .0204 + .9796 * x*x*x*x*x;
}

// Isotropic Cox-Munk slope approximation for a light breeze (3 m/s).
// View points out from the observer. Include a rough grazing-angle floor
// for the projected area of wave facets near the geometric horizon.
vec3 sea_light(vec3 view, vec3 sky, vec3 plate)
{
    const float variance = .003 + .00512*3.0;
    float mu = max(-view.z, 0.0);
    float area = sqrt(mu*mu + variance);
    float reflection = fresnel(area);
    vec3 h = u_sun_dir - view;
    float slope2 = dot(h.xy,h.xy) / max(1e-6, h.z*h.z);
    float density = exp(-slope2/variance) * (1.0+slope2)*(1.0+slope2) / variance;
    float glint = fresnel(.5*length(h)) * density / (4.0*area*max(.08,u_sun_dir.z));
    // Retain colour and fine spatial variation of the water-leaving term.
    // Broad sky highlights baked into the plate carry little local detail.
    float y = dot(plate, photopic);
    vec3 water = plate * (.17 / (1.0 + 1.7*y));
    // Limit incident light on sheltered water. A dark channel among
    // cliffs sees less of the solar disk than unobstructed open water.
    float detail = clamp(y / (.11 + .72*y), .18, 1.4);
    float shelter = smoothstep(.0, .20, y);
    return mix(water*(u_indirect+u_direct), sky * detail, reflection)
           + u_direct * glint * detail * shelter;
}

// Decode the panorama-specific material priors separately from lighting.
vec3 surface_material(vec3 rgb, vec3 view, vec3 plate, out float distance_km,
                      out float water)
{
    // Guard the boundaries between the twelve independent HiPS faces.
    vec2 uv = (u_face + clamp(v_tex_pos, vec2(.5/128.0), vec2(1.0-.5/128.0))) * .25;
    vec4 material = texture2D(u_surface, uv);
    distance_km = 32.0 * material.g * material.g;
    vec3 albedo = min(vec3(.94), plate*(4.0*material.r*material.r));
    // Refine material edges on the source plate. The distant land in
    // these panoramas includes large amounts of photographic airlight.
    // Estimate the underlying diffuse return with a low reflectance prior,
    // retaining tonal detail and a fraction of the original chroma.
    float cyan = min(rgb.g, rgb.b) - rgb.r;
    // Near the sea horizon use continuous range through bright coastal
    // highlights. Away from it, resolve boats and rocks on the plate.
    float coast = smoothstep(.72, 1.0, material.b) * (1.0 - smoothstep(.005, .02, abs(view.z)));
    float cool = mix(smoothstep(-.025, .055, cyan), 1.0, coast);
    // Keep the coast on the geometric horizon even where a material
    // texel straddles it. Use the same transition as the atlas generator.
    float classified = max(material.a, material.b);
    float marine = material.b * (1.0 - smoothstep(-.004, .005, view.z));
    float ridge = (classified - marine) * cool;
    float y = dot(albedo, photopic);
    vec3 diffuse = mix(vec3(y), albedo, .24);
    // Preserve local contrast with a half-slope in log reflectance.
    vec3 remote = diffuse * (.075 * inversesqrt(.30 * max(.01, y)));
    albedo = mix(albedo, remote, ridge);
    distance_km *= 1.0 - classified * (1.0 - cool);
    water = marine * mix(smoothstep(.008, .095, cyan), 1.0, coast);
    return albedo;
}

vec3 terrain_light(vec3 rgb, vec3 view)
{
    vec3 plate = scene_light(rgb);
    float distance_km, water;
    vec3 albedo = surface_material(rgb, view, plate, distance_km, water);
    // Broad slopes tend toward the observer at positive elevations.
    // This is a relief prior, not a reconstruction of cast shadows.
    float slope = smoothstep(-.14,.24,view.z) * .38;
    float cosine = max(0.0, dot(normalize(vec3(-slope*view.xy,1.0)),u_sun_dir));
    float beam = mix(1.0, cosine / max(.06,u_sun_dir.z), smoothstep(.0,.14,u_sun_dir.z));
    vec3 light = albedo * (u_indirect + u_direct*beam);
    vec3 sky = reflected_sky(view);
    if (water > 0.0) light = mix(light, sea_light(view, sky, plate), water);
    vec3 trans = exp(-u_depth * distance_km);
    // blit already blends the twilight image with this daylight response.
    return expose_surface(mix(sky, light, trans), 1.0);
}
