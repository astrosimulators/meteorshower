// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
// Spherical, azimuth-independent transport for a luminous upper or lower boundary.
// Integrate the azimuth-averaged field in its first three angular moments.
#include "atmosphere.h"
#include <array>
#include <cassert>
#include <cstdio>

namespace {
struct Step {
    double length, mu, gas, dust, scatter, ozone;
    Interp l;
};
struct Sight {
    vector<Step> seg;
    double b2, mu, weight;
    bool ground;
};
constexpr int N = 41; // through 70 km
using Field = array<double, 3 * N + 1>;
Sight sight(double h, double mu, double wt = 0) {
    Path path = trace(h, mu);
    Sight r{{}, pow(R + h, 2) * (1 - mu * mu), mu, wt, path.ground};
    for (auto p : path.steps) {
        if (p.alt > height[N - 1])
            break;
        auto d = density(p.alt);
        double k = d.particles.troposphere * aerosol::continental.albedo +
                   d.particles.stratosphere * aerosol::sulfate.albedo;
        r.seg.push_back({p.km, p.mu, d.gas, d.particles.sum(), k, d.ozone, bracket(height, p.alt)});
    }
    return r;
}
struct Band {
    double shell, gas, dust, ozone, other;
    bool ground_source = false;
};
struct Row {
    Field coef{};
    double direct = 0;
};
// One path has a direct shell term plus a linear response to light
// scattered into the ray. The final coefficient is ground reflection.
Row build(const Sight &ray, const Band &b) {
    Row op;
    double t = 1;
    for (const Step &x : ray.seg) {
        double s = x.gas * b.gas, d = x.scatter * b.dust;
        double k = s + x.dust * b.dust + x.ozone * b.ozone + x.gas * b.other;
        if (k == 0)
            continue;
        double loss = -expm1(-k * x.length);
        double g = .75 * t * loss / k;
        t *= 1 - loss;
        // Azimuth average of 3/4(1+cos²theta) and 3/4(1+cos theta)².
        // Integrate each phase law against 1, mu and mu² at the local altitude.
        double a = .5 * (1 - x.mu * x.mu);
        double c[] = {g * (s + d) * (1 + a), 2 * g * d * x.mu, g * (s + d) * (1 - 3 * a)};
        for (int j = 0; j < 3; ++j) {
            op.coef[3 * x.l.i + j] += c[j] * (1 - x.l.f);
            op.coef[3 * x.l.i + 3 + j] += c[j] * x.l.f;
        }
        if (t < 1.e-14)
            break;
    }
    if (ray.ground)
        op.coef.back() = t;
    else if (!b.ground_source)
        op.direct = b.shell > 0 ? t / sqrt(1 - ray.b2 / pow(R + b.shell, 2)) : t;
    return op;
}
double applyRow(const Row &row, const Field &field) {
    double out = row.direct;
    for (size_t i = 0; i < field.size(); i++)
        out += field[i] * row.coef[i];
    return out;
}

struct DiffuseTransport {
    static constexpr int res = 3, orders = 10;
    vector<Sight> raysByLevel[N];
    DiffuseTransport() {
        const auto rays = angles();
        assert(height[N - 1] == 70);
        for (int i = 0; i < N; i++) {
            // Shared angular cells, subdivided uniformly in solid angle.
            for (auto &a : rays[i]) {
                double half = a.weight * sectors;
                for (int j = 0; j < res; j++)
                    raysByLevel[i].push_back(
                        sight(height[i], a.mu + half * ((2. * j + 1) / res - 1), half / res));
            }
        }
    }
    Field solve(const Band &b) const {
        // Compress angular integration into a linear map of the three moments.
        array<Row, 3 * N + 1> matrix{};
        for (int i = 0; i < N; i++)
            for (auto &ray : raysByLevel[i]) {
                auto row = build(ray, b);
                for (int j = 0; j < (i == 0 && ray.mu > 0 ? 4 : 3); j++) {
                    auto &dest = matrix[j == 3 ? 3 * N : 3 * i + j];
                    double w = ray.weight * (j == 3   ? 4 * albedo * ray.mu
                                             : j == 2 ? ray.mu * ray.mu
                                             : j == 1 ? ray.mu
                                                      : 1);
                    dest.direct += w * row.direct;
                    for (int k = 0; k <= 3 * N; k++)
                        dest.coef[k] += w * row.coef[k];
                }
            }
        // The lower boundary emits unit radiance and reflects downwelling light.
        if (b.ground_source)
            matrix.back().direct = 1;
        Field f{}, next{};
        f.back() = b.ground_source ? 1 : 0;
        for (int n = 0; n < orders; n++) {
            for (int i = 0; i <= 3 * N; i++)
                next[i] = applyRow(matrix[i], f);
            f = next;
        }
        return f;
    }
};

// Omit direct lamp radiance along a ground-terminated ray. The panorama
// supplies surface radiance. Ground reflection remains in the diffuse field.
double received(const Sight &ray, const Band &b, const Field &f) {
    auto row = build(ray, b);
    row.coef.back() = 0;
    return applyRow(row, f);
}
} // namespace
