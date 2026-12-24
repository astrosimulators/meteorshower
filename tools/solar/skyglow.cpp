// SPDX-License-Identifier: AGPL-3.0-only
// Illumination from a smooth field of emitters around an observer.
// See docs/artificial-skyglow.md for the multiple-scattering approximation.
#include "diffuse.h"

namespace {
constexpr double sigma = 30;       // km, horizontal Gaussian source distribution
constexpr double low_angle = 0.10; // share of emitted photopic flux

struct Column {
    double gas = 0, dust = 0, ozone = 0;
    void add(double h, double ds) {
        const auto d = density(h);
        gas += d.gas * ds;
        dust += d.particles.sum() * ds;
        ozone += d.ozone * ds;
    }
    double depth(const Band &b) const { return b.gas * gas + b.dust * dust + b.ozone * ozone; }
};

// Gauss-Legendre quadrature on [0,1] along the emitter-to-scatterer path.
constexpr double nodes[] = {.01985507175, .1016667613, .237233795,  .4082826788,
                            .5917173212,  .762766205,  .8983332387, .9801449282};
constexpr double weights[] = {.0506142681, .1111905172, .1568533229, .1813418917,
                              .1813418917, .1568533229, .1111905172, .0506142681};

struct Scatter {
    double gas = 0, dust = 0;
    void add(double weight, double rayleigh, double aerosol) {
        gas += weight * rayleigh;
        dust += weight * aerosol;
    }
    double radiance(const Band &b) const { return b.gas * gas + b.dust * dust; }
};
struct Signal {
    double regional = 0, uniform = 0;
};

// Compare the regional footprint to a homogeneous Lambertian surface.
// Use identical angular integration and optical paths for both sources.
vector<Signal> single_scatter(double h, double mu, const vector<Band> &bands) {
    vector<Signal> out(bands.size());
    const double r = R + h, x = sqrt(1 - mu * mu);
    constexpr int n_cosine = 68, n_azimuth = 64;
    const double limit = trace(h, mu).end;
    Column line;
    for (double start = 0; start < limit;) {
        const double ds = min(limit - start, min(12., .035 + start * .21) / 2), s = start + ds * .5;
        const double alt = hypot(r + mu * s, s * x) - R, theta = atan2(s * x, r + mu * s);
        if (alt > height[N - 1] && s + r * mu >= 0)
            break;
        const auto den = density(alt);
        line.add(alt, ds * .5);
        const double m = (r * mu + s) / (R + alt), ms = sqrt(max(0., 1 - m * m));
        const double tangent2 = alt * (2 * R + alt), min_u = sqrt(tangent2) / (R + alt);
        // Concentrate directions near the tangent to the emitting sphere.
        for (int i = 0; i < n_cosine; i++) {
            const double t = (i + .5) / n_cosine, u = min_u + (1 - min_u) * t * t,
                         v = sqrt(1 - u * u);
            const double eye = (R + alt) * u, b = sqrt(max(0., eye * eye - tangent2));
            const double length = tangent2 / (eye + b),
                         beta = atan2(v * length, R + alt - u * length);
            Column both = line;
            for (int k = 0; k < 8; k++) {
                const double z = nodes[k] * length;
                both.add(hypot(R + alt - u * z, z * v) - R, length * weights[k]);
            }
            // Emitter zenith cosine is b/R. Both laws have identical
            // upward flux since 2 integral(u * 15(1-u)^4 du) = 1.
            const double emission = 1 - low_angle + low_angle * 15 * pow(1 - b / R, 4);
            Scatter regional, uniform;
            for (int a = 0; a < n_azimuth; a++) {
                const double c = cos(M_PI * (a + .5) / n_azimuth);
                const double chord2 =
                    2 * R * R * max(0., 1 - cos(theta - beta) + (1 + c) * sin(theta) * sin(beta));
                const double q = ms * v * c - m * u;
                const double gas = .75 * (1 + q * q) * den.gas;
                const double dust = den.particles.troposphere * aerosol::continental.albedo *
                                        aerosol::continental.phase(q) +
                                    den.particles.stratosphere * aerosol::sulfate.albedo *
                                        aerosol::sulfate.phase(q);
                uniform.add(1, gas, dust);
                regional.add(emission * exp(-.5 * chord2 / (sigma * sigma)), gas, dust);
            }
            const double w = ds * (1 - min_u) * t / (n_cosine * n_azimuth);
            for (size_t k = 0; k < bands.size(); k++) {
                const auto &band = bands[k];
                const double gain = w * exp(-both.depth(band));
                out[k].regional += gain * regional.radiance(band);
                out[k].uniform += gain * uniform.radiance(band);
            }
        }
        line.add(alt, ds * .5);
        start += ds;
    }
    return out;
}
} // namespace
int main() {
    int count;
    if (scanf("%d", &count) != 1 || count <= 0)
        return 1;
    const DiffuseTransport transport;
    vector<Band> bands(count);
    vector<Field> fields;
    for (auto &b : bands) {
        b.ground_source = true;
        if (scanf("%lf%lf%lf", &b.gas, &b.dust, &b.ozone) != 3)
            return 2;
        fields.push_back(transport.solve(b));
    }
    double h, mu;
    while (scanf("%lf%lf", &h, &mu) == 2) {
        const auto direct = single_scatter(h, mu, bands);
        const auto ray = sight(h, mu);
        for (int k = 0; k < count; k++) {
            if (!(direct[k].uniform > 0))
                return 3;
            const double ratio = direct[k].regional / direct[k].uniform;
            printf("%.15g ", received(ray, bands[k], fields[k]) * ratio);
        }
        printf("\n");
    }
}
