// SPDX-License-Identifier: AGPL-3.0-only
// Finite isotropic source. All queries in a batch share its height.
// Output is per unit of unattenuated light normal to the direct beam.
#include "directional.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <thread>
#include <map>

struct Query {
    double site, elevation, view, azimuth;
};
namespace point {
constexpr double normalization = 10000.; // per vacuum lux at 100 km
constexpr double minR2 = .04;            // km², numerical inner cell, bounded near-field quadrature
double source;
vector<double> axis; // cos of geocentric arc, decreasing distance
void setup(double h) {
    source = R + h;
    for (double d = 0; d < 3500; d += d < 100    ? 10
                                      : d < 300  ? 15
                                      : d < 700  ? 25
                                      : d < 1300 ? 40
                                      : d < 2100 ? 80
                                                 : 200)
        axis.push_back(cos(d / R));
    reverse(axis.begin(), axis.end());
}
double distance2(double r, double u) {
    return max(minR2, (source - r) * (source - r) + 2 * source * r * max(0., 1 - u));
}
struct Incident {
    Column c;
    bool clear;
};
Incident direct(double r, double u) {
    double d = sqrt(distance2(r, u)), mu = clamp((source * u - r) / d, -1., 1.);
    auto path = trace(r - R, mu);
    if (path.ground && path.end < d - 1e-6) return {{}, false};
    Column c;
    double t = 0;
    for (auto &step : path.steps) {
        const double ds = min(step.km, d - t);
        if (ds <= 0) break;
        auto rho = density(step.alt);
        c.gas += rho.gas * ds;
        c.ozone += rho.ozone * ds;
        c.dust += rho.particles.sum() * ds;
        t += ds;
    }
    return {c, true};
}
// u = cos(observer-to-footpoint arc), v = sightline dot geocentric source axis.
// The two cosines below have different roles: rotation into the local frame
// for incoming diffuse moments, and deflection toward the finite source.
double intensity(const WeightedRay &path, double u, double v, const vector<Light> &field) {
    double sum = 0;
    for (const auto &p : path.steps) {
        const double local = clamp((path.rr * u + p.t * v) / p.radius, -1., 1.);
        const Lookup w = locate(axis, p.radius - R, local);
        const double x = clamp((v - local * p.mu) / sqrt(max(1e-14, 1 - local * local)), -1., 1.);
        const double d2 = distance2(p.radius, local);
        const double c = clamp((source * v - p.radius * p.mu) / sqrt(d2), -1., 1.);
        double phase = .75 * (1 + c * c) * p.ray + p.mie.troposphere * aerosol::continental.phase(c) +
                       p.mie.stratosphere * aerosol::sulfate.phase(c);
        sum +=
            phase * lookup(field, w, &Light::direct) * normalization / d2 + scattered(field, w, p, x);
    }
    if (path.trans > 0) {
        sum += path.trans * reflected(axis, (path.rr * u + path.end * v) / R, field);
    }
    return sum;
}
struct Source {
    double d, u, v;
};
Source geometry(const Query &q) {
    double r = R + q.site, mu = sin(q.elevation * rad);
    double d = sqrt(source * source - r * r * (1 - mu * mu)) - r * mu;
    double u = (r + d * mu) / source;
    double v = u * sin(q.view * rad) +
               d * cos(q.elevation * rad) / source * cos(q.view * rad) * cos(q.azimuth * rad);
    return {d, u, v};
}
void compute(const Band &band, const vector<Query> &qs, const vector<Incident> &beams,
             vector<double> &out, int orders) {
    vector<Light> base(beams.size());
    for (int i = 0; i < int(beams.size()); i++) {
        base[i].direct = beams[i].clear ? exp(-depth(beams[i].c, band)) / (4 * M_PI) : 0.;
        if (i < int(axis.size())) {
            double d2 = distance2(R, axis[i]);
            base[i].ground = 4 * albedo * max(0., source * axis[i] - R) / sqrt(d2) * base[i].direct *
                             normalization / d2;
        }
    }
    // The same receiver paths serve every source height and bearing.
    map<pair<double, double>, WeightedRay> paths;
    const auto field = propagate(axis, band, base, orders, intensity);
    for (size_t j = 0; j < qs.size(); j++) {
        const auto g = geometry(qs[j]);
        auto &path = paths[{qs[j].site, qs[j].view}];
        if (path.steps.empty())
            path = weight(trace(qs[j].site, sin(rad * qs[j].view)), qs[j].site, band);
        out.push_back(intensity(path, g.u, g.v, field) * g.d * g.d / normalization);
    }
}
} // namespace point

int main(int argc, char **argv) {
    if (argc != 6) return 2;
    point::setup(atof(argv[1]));
    int threads = atoi(argv[2]), orders = atoi(argv[3]);
    auto in = fopen(argv[4], "r");
    if (!in || threads < 1 || orders < 1) return 2;
    vector<Band> bands;
    Band b{};
    while (fscanf(in, "%lf%lf%lf", &b.gas, &b.dust, &b.ozone) == 3)
        bands.push_back(b);
    fclose(in);
    vector<Query> qs;
    Query q;
    while (scanf("%lf%lf%lf%lf", &q.site, &q.elevation, &q.view, &q.azimuth) == 4)
        qs.push_back(q);
    vector<point::Incident> beams;
    for (double h : height)
        for (double u : point::axis)
            beams.push_back(point::direct(R + h, u));
    vector<vector<double>> results(bands.size());
    atomic<int> cursor{0};
    vector<thread> pool;
    for (int i = 0; i < threads; i++)
        pool.emplace_back([&]() {
            for (int j = cursor++; j < int(bands.size()); j = cursor++) {
                point::compute(bands[j], qs, beams, results[j], orders);
                fprintf(stderr, "%g km, band %d complete\n", point::source - R, j);
            }
        });
    for (auto &t : pool)
        t.join();
    auto file = fopen(argv[5], "wb");
    if (!file) return 2;
    for (auto &v : results)
        if (fwrite(v.data(), sizeof(double), v.size(), file) != v.size()) return 2;
    return fclose(file);
}
