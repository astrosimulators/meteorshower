// SPDX-License-Identifier: AGPL-3.0-only
// Clear-air scenario. Optical depth is dimensionless, distances are km.
// The measurements constrain cumulative columns, not individual layers.
// See docs/daylight-exposure.md for the fit, assumptions and sources.
#pragma once
#include <algorithm>
#include <cmath>
#include "../../engine/src/algos/extinction-data.h"

namespace aerosol {
constexpr double top = 12, freeScale = 8, centre = 20, halfWidth = 8;
constexpr double station = 2.373;
constexpr double magToDepth = 0.4 * M_LN10;
constexpr double total = AEROSOL_MAG * magToDepth;

// Both tropospheric components terminate at the model tropopause.
inline double above(double h, double scale) {
    const double cutoff = std::exp(-top / scale);
    return std::max(0., std::exp(-h / scale) - cutoff) / (1 - cutoff);
}
inline double density(double h, double scale) {
    return h < top ? std::exp(-h / scale) / (scale * (1 - std::exp(-top / scale))) : 0;
}

struct Profile {
    double low, background, sulfate;
};
inline Profile fit(double station500, double sulfate532) {
    // Solve two linear constraints at 550 nm after reserving the Junge layer.
    const double strat = sulfate532 * std::pow(532. / 550, AEROSOL_EXPONENT);
    const double high = station500 * std::pow(500. / 550, AEROSOL_EXPONENT);
    const double local = above(station, AEROSOL_HEIGHT);
    const double free = above(station, freeScale);
    const double bg = (high - strat - local * (total - strat)) / (free - local);
    return {total - strat - bg, bg, strat};
}
inline const Profile profile = fit(.010, .002);

struct Layers {
    double troposphere, stratosphere;
    double sum() const { return troposphere + stratosphere; }
};

// Normalized per-km contributions to the sea-level column. The triangle
// contains most of its area between 15 and 25 km, with no hard edges.
inline Layers layers(double h) {
    const double junge = std::max(0., 1 - std::abs(h - centre) / halfWidth) / halfWidth;
    return {(profile.low * density(h, AEROSOL_HEIGHT) + profile.background * density(h, freeScale)) / total,
            profile.sulfate * junge / total};
}

struct Optics {
    double albedo, g;
    double phase(double cosine) const {
        return (1 - g * g) / std::pow(1 + g * g - 2 * g * cosine, 1.5);
    }
};
constexpr Optics continental{.94, .67}, sulfate{1., .75};
} // namespace aerosol
