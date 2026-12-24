// SPDX-License-Identifier: AGPL-3.0-only
// Offline solar transfer. Shared spherical paths, atmosphere and quadrature.
#include "directional.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <thread>

namespace {
vector<double> sunGrid() {
    vector<double> axis;
    for (double s = -28; s < 90; s += s < -18   ? 1.
                                      : s < -10 ? .5
                                      : s < 4   ? .25
                                      : s < 10  ? 1.
                                      : s < 30  ? 2.
                                                : 5.)
        axis.push_back(sin(rad * s));
    axis.push_back(1);
    return axis;
}
const vector<double> sun = sunGrid();
const int ns = sun.size(), nodes = height.size() * ns;

double integrate(const WeightedRay &path, double s, double cosine, const vector<Light> &field) {
    // Direct solar term. Rayleigh and Henyey-Greenstein normalized to 4π.
    const double ray = .75 * (1 + cosine * cosine);
    const double continental = aerosol::continental.phase(cosine);
    const double sulfate = aerosol::sulfate.phase(cosine);
    const double origin = path.rr * s;
    double result = 0;
    for (const auto &p : path.steps) {
        double local = (origin + p.t * cosine) / p.radius;
        Lookup w = locate(sun, p.radius - R, local);
        const double x =
            clamp((cosine - local * p.mu) / sqrt(max(1.e-12, 1 - local * local)), -1., 1.);
        const double direct = lookup(field, w, &Light::direct);
        const double mie = p.mie.troposphere * continental + p.mie.stratosphere * sulfate;
        result += (p.ray * ray + mie) * direct +
                  scattered(field, w, p, x);
    }
    if (path.trans > 0) {
        result += path.trans * reflected(sun, (origin + path.end * cosine) / R, field);
    }
    return result;
}

// Disk-average direct transmittance. Five horizontal strips with area
// weights smooth the Earth's shadow at every scattering altitude.
struct Beam {
    Column c;
    double area;
};
vector<vector<Beam>> directPaths() {
    vector<vector<Beam>> paths(nodes);
    for (size_t j = 0; j < height.size(); j++)
        for (int k = 0; k < ns; k++) {
            for (int l = -2; l <= 2; l++) {
                auto area = [](double x) {
                    return (asin(x) + x * sqrt(max(0., 1 - x * x))) / M_PI;
                };
                auto ray = trace(height[j], sin(asin(sun[k]) + rad * .2664 * l / 2.5));
                if (ray.ground)
                    continue;
                Column c;
                for (auto p : ray.steps) {
                    auto rho = density(p.alt);
                    c.gas += rho.gas * p.km;
                    c.dust += rho.particles.sum() * p.km;
                    c.ozone += rho.ozone * p.km;
                }
                paths[j * ns + k].push_back({c, area((l + .5) / 2.5) - area((l - .5) / 2.5)});
            }
        }
    return paths;
}

const auto paths = directPaths();


vector<Light> solve(const Band &band, int orders) {
    vector<Light> field(nodes);
    for (int i = 0; i < nodes; i++) {
        double trans = 0;
        for (auto &p : paths[i])
            trans += p.area * exp(-depth(p.c, band));
        field[i].direct = trans / (4 * M_PI);
        if (i < ns)
            field[i].ground = albedo * max(0., sun[i]) * trans / M_PI;
    }
    return propagate(sun, band, field, orders, integrate);
}
struct Query {
    double altitude, elevation, view, azimuth;
};

// Direct solar beam, in magnitudes at 550 nm. Use the same curved rays
// as the diffuse solver. The viewer handles apparent rise and set separately.
double solarColumn(double km, double elevation) {
    double mass = 0;
    for (auto step : trace(km, sin(rad * max(0., elevation))).steps)
        mass += aerosol::layers(step.alt).sum() * step.km;
    return mass * AEROSOL_MAG;
}
} // namespace

int main(int argc, char **argv) {
    if (argc != 4 && argc != 5)
        return 2;
    if (min({aerosol::profile.low, aerosol::profile.background, aerosol::profile.sulfate}) < 0) {
        fprintf(stderr, "Incompatible aerosol column constraints\n");
        return 1;
    }
    int orders = atoi(argv[1]), threads = atoi(argv[2]);
    FILE *input = fopen(argv[3], "r");
    if (!input || orders < 1 || threads < 1)
        return 2;
    Band b;
    vector<Band> bands;
    while (fscanf(input, "%lf%lf%lf%lf%lf%lf", &b.X, &b.Y, &b.Z, &b.gas, &b.dust, &b.ozone) == 6)
        bands.push_back(b);
    fclose(input);
    Query q;
    vector<Query> queries;
    while (scanf("%lf%lf%lf%lf", &q.altitude, &q.elevation, &q.view, &q.azimuth) == 4)
        queries.push_back(q);
    vector<vector<double>> results(bands.size(), vector<double>(queries.size()));
    atomic<int> cursor{0};
    vector<thread> pool;
    for (int n = 0; n < threads; n++)
        pool.emplace_back([&]() {
            for (int i = cursor++; i < int(bands.size()); i = cursor++) {
                auto field = solve(bands[i], orders);
                for (size_t j = 0; j < queries.size(); j++) {
                    auto p = queries[j];
                    const double s = p.elevation * rad, v = p.view * rad, a = p.azimuth * rad;
                    const double dot = sin(s) * sin(v) + cos(s) * cos(v) * cos(a);
                    auto ray = weight(trace(p.altitude, sin(v)), p.altitude, bands[i]);
                    results[i][j] = integrate(ray, sin(s), dot, field);
                }
                fprintf(stderr, "band %d/%zu complete\n", i + 1, bands.size());
            }
        });
    for (auto &t : pool)
        t.join();
    // Optional transfer matrix for relighting by other incident spectra.
    // Rows match the spectral bins, columns match the geometry queries.
    if (argc == 5) {
        FILE *out = fopen(argv[4], "wb");
        if (!out) return 2;
        for (auto &band : results)
            if (fwrite(band.data(), sizeof(double), band.size(), out) != band.size()) return 2;
        if (fclose(out)) return 2;
    }
    for (size_t j = 0; j < queries.size(); j++) {
        double x = 0, y = 0, z = 0;
        for (size_t i = 0; i < bands.size(); i++) {
            double a = results[i][j];
            x += bands[i].X * a;
            y += bands[i].Y * a;
            z += bands[i].Z * a;
        }
        const auto &p = queries[j];
        printf("%.11g %.11g %.11g %.11g\n", x, y, z, solarColumn(p.altitude, p.elevation));
    }
}
