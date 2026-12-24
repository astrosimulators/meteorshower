// SPDX-License-Identifier: AGPL-3.0-only
#pragma once
#include <algorithm>
#include <cmath>
// US Standard Atmosphere (1976), Table 1, density at 5 km intervals.
// Normalize the log-linear interpolant to one vertical Rayleigh column.
inline double molecular(double h) {
    static constexpr double rho[] = {
        1.225,     .73643,    .41351,    .19476,    .088910,   .040084,   .018410,
        .0084634,  .0039957,  .0019663,  .0010269,  .00056810, .00030968, .00016321,
        8.2829e-5, 3.9921e-5, 1.8458e-5, 8.2195e-6, 3.44e-6,   1.3873e-6, 5.6044e-7};
    static const double column = [] {
        double sum = 0;
        for (int i = 0; i < 20; i++)
            sum += 5 * (rho[i] - rho[i + 1]) / std::log(rho[i] / rho[i + 1]);
        return sum;
    }();
    int i = std::clamp(int(h / 5), 0, 19);
    return rho[i] * std::pow(rho[i + 1] / rho[i], h / 5 - i) / column;
}
