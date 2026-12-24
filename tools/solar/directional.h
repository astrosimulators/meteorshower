// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
// Spectral, directional illumination of a spherical atmosphere. The source
// supplies the direct field and geometry. Both geometries use the same
// attenuated paths, diffuse angular moments and reflecting lower boundary.
#include "atmosphere.h"

namespace {
struct Band {
    double X, Y, Z, gas, dust, ozone;
};
struct Column {
    double gas = 0, dust = 0, ozone = 0;
};
double depth(const Column &c, const Band &b) {
    return b.gas * c.gas + b.dust * c.dust + b.ozone * c.ozone;
}
// Radiance moments in the local tangent frame, +x toward the source axis, +z up.
// Mirror symmetry cancels all terms odd in y. The Rayleigh integral is
// exact in these moments. For diffuse aerosol scattering use the positive
// quadratic phase 3/4 (1 + cos theta)^2, retaining its forward bias.
struct Light {
    double direct, mean, x, z, xx, zz, xz, ground;
};
struct Lookup {
    int lo, hi;
    double a, b, c, d;
};
Lookup locate(const vector<double> &axis, double h, double s) {
    const int ns = axis.size();
    auto v = bracket(height, h), u = bracket(axis, s);
    return {v.i * ns + u.i,  (v.i + 1) * ns + u.i, (1 - v.f) * (1 - u.f),
            (1 - v.f) * u.f, v.f * (1 - u.f),      v.f * u.f};
}
double lookup(const vector<Light> &field, Lookup w, double Light::*x) {
    return w.a * (field[w.lo].*x) + w.b * (field[w.lo + 1].*x) + w.c * (field[w.hi].*x) +
           w.d * (field[w.hi + 1].*x);
}

struct Segment {
    double radius, t, mu, ray;
    aerosol::Layers mie;
};
struct WeightedRay {
    double rr, trans, end;
    vector<Segment> steps;
};
WeightedRay weight(const Path &path, double alt, const Band &b) {
    WeightedRay result{R + alt, 1, path.end, {}};
    result.steps.reserve(path.steps.size());
    double t = 0;
    for (auto p : path.steps) {
        auto rho = density(p.alt);
        double gas = rho.gas * b.gas, dust = rho.particles.sum() * b.dust,
               k = gas + dust + rho.ozone * b.ozone;
        double fraction = -expm1(-k * p.km), scale = result.trans * fraction / k;
        result.steps.push_back(
            {R + p.alt,
             t + .5 * p.km,
             p.mu,
             scale * gas,
             {scale * b.dust * rho.particles.troposphere * aerosol::continental.albedo,
              scale * b.dust * rho.particles.stratosphere * aerosol::sulfate.albedo}});
        result.trans *= 1 - fraction;
        t += p.km;
    }
    if (!path.ground) result.trans = 0;
    return result;
}

double scattered(const vector<Light> &field, Lookup w, const Segment &p, double x) {
    const double m = lookup(field, w, &Light::mean);
    const double xx = lookup(field, w, &Light::xx), zz = lookup(field, w, &Light::zz);
    const double second = x * x * xx + p.mu * p.mu * zz + 2 * x * p.mu * lookup(field, w, &Light::xz) +
                          max(0., 1 - x * x - p.mu * p.mu) * (m - xx - zz);
    const double first = x * lookup(field, w, &Light::x) + p.mu * lookup(field, w, &Light::z);

    return .75 * ((p.ray + p.mie.sum()) * (m + second) + 2 * p.mie.sum() * first);
}

double reflected(const vector<double> &axis, double u, const vector<Light> &field) {
    auto z = bracket(axis, u);
    return (1 - z.f) * field[z.i].ground + z.f * field[z.i + 1].ground;
}

const auto rays = angles();

// One iteration adds a scattering order. Re-inject the original
// direct light and its ground reflection at every iteration.
template <class Integrate>
vector<Light> propagate(const vector<double> &axis, const Band &band, const vector<Light> &base,
                        int orders, Integrate integrate) {
    const int ns = axis.size();
    auto field = base, next = base;
    vector<vector<WeightedRay>> dirs(height.size());
    for (size_t i = 0; i < height.size(); i++)
        for (auto &dir : rays[i])
            dirs[i].push_back(weight(dir.path, height[i], band));

    for (int order = 1; order < orders; ++order) {
        for (size_t i = 0; i < height.size(); i++)
            for (int k = 0; k < ns; k++) {
                const int index = i * ns + k;
                const double s = axis[k], horizontal = sqrt(1 - s * s);
                Light f = base[index];
                for (size_t j = 0; j < dirs[i].size(); j++) {
                    const auto &ray = rays[i][j];
                    double z = ray.mu, r = sqrt(1 - z * z);
                    for (int m = 0; m < sectors; m++) {
                        double x = r * cos(M_PI * (m + .5) / sectors);
                        double v = ray.weight * integrate(dirs[i][j], s, x * horizontal + s * z, field);
                        f.mean += v;
                        f.x += v * x;
                        f.z += v * z;
                        f.xx += v * x * x;
                        f.zz += v * z * z;
                        f.xz += v * x * z;
                        if (!i && z > 0) f.ground += 4 * albedo * v * z;
                    }
                }
                next[index] = f;
            }
        field.swap(next);
    }
    return field;
}
} // namespace
