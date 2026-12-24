// SPDX-License-Identifier: AGPL-3.0-only
// Offline, scalar, spherical radiative transfer. Every direction here points
// from the receiver toward the light source. Distances are in kilometres.
#pragma once
#include <algorithm>
#include <cmath>
#include <vector>
#include "aerosols.h"
#include "molecular.h"
using namespace std;

namespace {
constexpr double rad = M_PI / 180, R = 6371, top = 100;
constexpr double albedo = .10;
constexpr int sectors = 8;
const vector<double> height = {0,  .25, .5, .75, 1,  1.5, 2,  2.635, 3,  3.5, 4,  4.5, 5,  6,  7,
                               8,  9,   10, 11,  12, 14,  16, 18,    20, 22,  24, 26,  28, 30, 32,
                               34, 36,  39, 42,  45, 48,  52, 56,    60, 65,  70, 76,  84, 92, 100};

struct Ray {
    double km, alt, mu;
};
struct Path {
    vector<Ray> steps;
    bool ground;
    double end;
};

// Ray positions are measured from the viewer. Split on shell crossings
// and subdivide grazing paths to resolve the moving terminator.
Path trace(double h, double mu) {
    const double r = R + h, along = r * mu, b2 = max(0., r * r - along * along);
    const bool ground = mu < 0 && b2 <= R * R;
    const double end =
        ground ? -along - sqrt(R * R - b2) : sqrt((R + top) * (R + top) - b2) - along;
    Path path{{}, ground, end};
    vector<double> cuts = {0, end};
    for (double level : height) {
        const double z2 = (R + level) * (R + level) - b2;
        if (z2 <= 0)
            continue;
        for (double t : {-along - sqrt(z2), -along + sqrt(z2)})
            if (t > 1.e-7 && t < end - 1.e-7)
                cuts.push_back(t);
    }
    sort(cuts.begin(), cuts.end());
    for (size_t i = 1; i < cuts.size(); i++) {
        const double length = cuts[i] - cuts[i - 1];
        if (length <= 0)
            continue;
        int n = ceil(length / 32.);
        for (int j = 0; j < n; j++) {
            const double t = cuts[i - 1] + (j + .5) * length / n;
            const double radius = sqrt(b2 + (along + t) * (along + t));
            path.steps.push_back({length / n, radius - R, (along + t) / radius});
        }
    }
    return path;
}

struct Density {
    double gas, ozone;
    aerosol::Layers particles;
};
Density density(double h) {
    // A triangular 10–40 km ozone layer integrates to one vertical column.
    return {molecular(h), max(0., 1. - abs(h - 25.) / 15.) / 15., aerosol::layers(h)};
}

struct Interp {
    int i;
    double f;
};
Interp bracket(const vector<double> &axis, double x) {
    int i = clamp(int(upper_bound(axis.begin(), axis.end(), x) - axis.begin()) - 1, 0,
                  int(axis.size()) - 2);
    return {i, clamp((x - axis[i]) / (axis[i + 1] - axis[i]), 0., 1.)};
}

struct Direction {
    double mu, weight;
    Path path;
};
vector<vector<Direction>> angles() {
    vector<vector<Direction>> result(height.size());
    for (size_t i = 0; i < height.size(); i++) {
        double h = height[i];
        vector<double> cuts = {-1,   -.8, -.58, -.38, -.24, -.16, -.1, -.06, -.03, -.012, 0,
                               .012, .03, .06,  .1,   .16,  .24,  .38, .58,  .8,   1};
        // Resolve both sides of the tangent and the thin lower atmosphere.
        for (double dh : {0., 1., 4., 10., 18., 30.})
            if (dh < h)
                cuts.push_back(-sqrt(1 - pow((R + dh) / (R + h), 2)));
        sort(cuts.begin(), cuts.end());
        for (size_t j = 1; j < cuts.size(); j++) {
            double mu = .5 * (cuts[j] + cuts[j - 1]);
            result[i].push_back({mu, (cuts[j] - cuts[j - 1]) / (2 * sectors), trace(h, mu)});
        }
    }
    return result;
}
} // namespace
