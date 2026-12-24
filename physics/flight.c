// SPDX-License-Identifier: AGPL-3.0-only
// Unresolved meteor entry along one topocentric chord. Coordinates and
// distances are in km, speeds and component dynamics use SI units.
#include <math.h>
#include <stdbool.h>
#include <stddef.h>
#include "algos/extinction.h"

#define EXPORT(name) __attribute__((export_name(#name)))

typedef struct {
    double x, y, z;
} Vector;

typedef struct {
    Vector start, incoming;
    double observer_radius, length, horizon_z;
    extinction_site_t extinction;
} Path;

typedef struct {
    double area, fraction;
} Grain;

typedef struct {
    double ablation, onset, erosion;
    double debris, coarse_area, survivor, core_density, core_dust;
    Grain grains[2];
} Material;

typedef struct {
    double mass, erosion_ratio, onset, heat;
} Layer;

typedef enum { SOLID, EROSION_CLOUD, BREAKUP_CLOUD } Phase;
typedef struct {
    double mass, speed, distance, area, strength, dust;
    Phase phase;
} Body;

typedef struct {
    double vapor, loss, motion, drag;
} Light;

// Contiguous f64 recording shared with meteor-fragments.js. Keep the
// breakup flag numeric so the view has a single element type.
typedef struct {
    Vector position;
    double flux, altitude, speed, mass, energy, power;
    double breakup, dust_area_loss, dust_fraction, vapor, deposition_altitude, drag_fraction;
} Sample;

typedef struct {
    double peak, peak_index, peak_power;
} Summary;

// A worker owns one instance. Shared environment data are installed once.
// A trajectory and material remain fixed through all trials of the mass fit.
static double gradient;
static const double minimum_speed = 2500; // m/s

static double earth_radius, floor_km, dt, zero_watts, grain_density;
enum { DENSITY_SAMPLES = 13 };
static double log_density[DENSITY_SAMPLES];
static Path path;
static Material material;
static double entry_speed, efficiency;
static Summary summary;

EXPORT(environment)
double *environment(double earth, double floor, double step, double watts, double grains,
                    int density_count, double density_gradient)
{
    if (density_count != DENSITY_SAMPLES) return NULL;
    earth_radius = earth;
    floor_km = floor;
    dt = step;
    zero_watts = watts;
    grain_density = grains;
    gradient = density_gradient;
    return log_density;
}

EXPORT(trajectory)
void trajectory(double x, double y, double z, double dx, double dy, double dz, double observer_radius,
                double length, double gas, double aerosol, double ozone, double curvature,
                double speed, double luminous_efficiency, double horizon_z)
{
    path = (Path){{x, y, z}, {dx, dy, dz}, observer_radius, length, horizon_z,
                  {{gas, aerosol, ozone}, curvature}};
    entry_speed = speed;
    efficiency = luminous_efficiency;
}

EXPORT(composition)
void composition(double ablation, double onset, double erosion, double debris, double coarse_area,
                 double survivor, double core_density, double core_dust, double fine_area,
                 double fine_fraction, double large_area, double large_fraction)
{
    material = (Material){
        ablation,     onset,       erosion,
        debris,       coarse_area, survivor,
        core_density, core_dust,   {{fine_area, fine_fraction}, {large_area, large_fraction}}};
}

EXPORT(result)
Summary *result(void)
{
    return &summary;
}

EXPORT(sample_stride)
int sample_stride(void)
{
    return sizeof(Sample) / sizeof(double);
}

static inline double square(double x)
{
    return x * x;
}

static inline Vector position_at(double d)
{
    return (Vector){path.start.x + path.incoming.x * d, path.start.y + path.incoming.y * d,
                    path.start.z + path.incoming.z * d};
}

static inline double altitude_at(Vector p)
{
    return sqrt(p.x * p.x + p.y * p.y + square(path.observer_radius + p.z)) - earth_radius;
}

static inline double density_at(double altitude)
{
    const double h = (altitude - floor_km) / 10;
    const double limit = DENSITY_SAMPLES - 1.00001;
    const double index = h < 0 ? 0 : h > limit ? limit : h;
    const int i = (int)index;
    return exp(log_density[i] + (log_density[i + 1] - log_density[i]) * (index - i));
}

// Direct transmission along the geometric trajectory to the observer.
static inline double transmission(Vector p)
{
    const double range2 = p.x * p.x + p.y * p.y + p.z * p.z;
    const double s = p.z / sqrt(range2);
    if (s < path.horizon_z) return 0;
    const double loss = visual_loss(optical_path(s, path.extinction, NULL));
    return 10000 / range2 * exp((-0.4 * M_LN10) * loss);
}

// Sites in the exposed interior have a distribution of binding energies.
// Integrate the activation ramp so a divided exposure conserves the dose.
static double active_dose(double heat, double onset)
{
    if (heat <= 0.5 * onset) return 0;
    if (heat >= 1.5 * onset) return heat - onset;
    return 0.5 * square(heat - 0.5 * onset) / onset;
}

static double recession_at(const Body *body, double dose, Layer *layer)
{
    const double rate = 2 * material.erosion * body->area / (3 * body->mass);
    if (!layer || !rate) return rate * dose;
    // Charge only the unused part of a crossing step to the inner layer.
    const double shell = body->mass <= layer->mass ? 0 : 1 - cbrt(layer->mass / body->mass);
    if (rate * dose <= shell) return rate * dose;
    const double before = layer->heat;
    layer->heat += fmax(0, dose - shell / rate);
    const double active = active_dose(layer->heat, layer->onset) - active_dose(before, layer->onset);
    return shell + rate * layer->erosion_ratio * active;
}

// Merge equal-size grain releases at fixed area, centre of mass and energy.
static void erode(Body *body, Body clouds[2], double dose, Layer *layer)
{
    const double d = recession_at(body, dose, layer);
    const double recession = d > 1 ? 1 : d;
    if (!recession) return;
    const double radius = 1 - recession;
    const double released = body->mass * recession * (1 + radius + radius * radius);
    for (int i = 0; i < 2; i++) {
        Body *cloud = &clouds[i];
        const double added = released * material.grains[i].fraction;
        const double f = added / (cloud->mass + added);
        cloud->speed = sqrt(square(cloud->speed) + f * (square(body->speed) - square(cloud->speed)));
        cloud->distance += f * (body->distance - cloud->distance);
        cloud->area += added * material.grains[i].area;
        cloud->mass += added;
    }
    body->mass *= radius * radius * radius;
    body->area *= radius * radius;
}

static double speed_after(const Body *body, double rho, double interval)
{
    return body->speed / (1 + rho * body->speed * body->area * interval / body->mass);
}

// Step mass and area fractions. With x in [-0.01, 0], the omitted
// Taylor terms are bounded by 0.01^7/7! < 2e-18. Avoid two calls to
// libm on the many steps with small fractional losses.
static inline double retention(double x)
{
    if (x < -0.01) return exp(x);
    return 1 + x * (1 + x * (0.5 + x * (1.0 / 6 + x * (1.0 / 24 + x * (1.0 / 120 + x / 720)))));
}

// Freeze rho*A/m during a substep. For quadratic drag without erosion,
// ln(m'/m) = sigma*(v'²-v²)/2 for a solid or a cloud of equal grains.
static inline double ablate(Body *body, double rho, double interval, Light *light, bool record)
{
    const double v = body->speed;
    const double next = speed_after(body, rho, interval);
    const double loss = (v - next) * (v + next);
    const double log_ratio = -0.5 * material.ablation * loss;
    const double remaining = body->mass * retention(log_ratio);
    const double vapor = body->mass - remaining;
    const double energy = 0.5 * (vapor * v * v + remaining * loss);
    if (record) {
        // Keep deceleration and vapor kinetic energy distinct for spectroscopy.
        // Sum over surviving bodies, erosion grains and breakup debris alike.
        light->vapor += vapor;
        light->drag += 0.5 * remaining * loss;
    }
    light->loss += energy;
    if (record) light->motion += energy * (v + next) * 0.5;
    body->distance += (v + next) * interval / 2000;
    body->speed = next;
    body->mass = remaining;
    body->area *= retention(log_ratio * (2.0 / 3));
    return energy;
}

// Find the pressure crossing within the exposure. Density cannot grow
// 25% over one step (at most 0.9 km at the maximum entry speed).
static double time_to_failure(const Body *body, double rho, double pressure, double interval)
{
    if (pressure >= body->strength) return 0;
    if (pressure * 1.25 < body->strength) return interval;
    const double speed = speed_after(body, rho, interval);
    const double end = body->distance + (body->speed + speed) * interval / 2000;
    const double next = density_at(altitude_at(position_at(end))) * speed * speed;
    return next > body->strength ? interval * (body->strength - pressure) / (next - pressure)
                                 : interval;
}

static double sphere_area(double mass, double density)
{
    const double radius = cbrt(3 * mass / (4 * M_PI * density));
    return M_PI * radius * radius;
}

// Mass transfer itself releases no light. Only the parent creates new
// components, which inherit its speed and distance at failure.
enum { PARENT, COARSE, SURVIVOR, FINE_CLOUD, LARGE_CLOUD, BODY_COUNT };
static void disrupt(Body bodies[], int i, Layer *layer, double survivor_strength)
{
    Body *body = &bodies[i];
    if (i == PARENT) {
        const double grains = body->mass * material.debris;
        const double piece = body->mass * material.survivor;
        const double area = fmax(sphere_area(grains, grain_density), grains * material.coarse_area);
        bodies[COARSE] = (Body){grains, body->speed, body->distance, area, 0, 0, BREAKUP_CLOUD};
        bodies[SURVIVOR] = (Body){piece,
                                  body->speed,
                                  body->distance,
                                  sphere_area(piece, material.core_density),
                                  survivor_strength,
                                  material.core_dust,
                                  SOLID};
        if (layer) layer->mass = piece;
        body->mass *= 1 - material.debris - material.survivor;
    }
    body->area = body->mass * body->dust;
    body->phase = BREAKUP_CLOUD;
}

// Only trial masses can stop early. Clouds lose area and speed. Bound
// the energy in every future exposure on the remaining chord. See
// docs/physics-audit.md for the density and drag inequality.
static double remaining_light(Body bodies[], double min_mass)
{
    double sum = 0;
    for (int i = 0; i < BODY_COUNT; ++i) {
        const Body *b = &bodies[i];
        if (b->mass <= min_mass || b->speed < minimum_speed || b->distance > path.length) continue;
        if (b->phase == SOLID) return INFINITY;
        const Vector p = position_at(b->distance), d = path.incoming;
        const double rho = density_at(altitude_at(p)), v = b->speed;
        const double along = p.x * d.x + p.y * d.y + p.z * d.z;
        const double slope = fmax(0, -(along + path.observer_radius * d.z) / (earth_radius + floor_km));
        const double g = gradient * slope * v * dt;
        // Above this density rho*v^3 cannot increase. Below it allow
        // one step of growth. Use perfect transmission at closest approach.
        const double critical = expm1(g / 3) * b->mass / (b->area * v * dt);
        const double envelope = fmax(rho, critical * exp(g));
        const double nearest = fmax(square(earth_radius + floor_km - path.observer_radius),
                                    square(p.x) + square(p.y) + square(p.z) - square(fmin(0, along)));
        sum += envelope * b->area * dt * v * v * v * (1 + 0.5 * material.ablation * v * v) * 10000 /
               nearest;
    }
    return sum;
}

// Specialize the same dynamics for peak searches and recording. A trial
// has no need for snapshots, deposition or light-weighted motion.
static inline __attribute__((always_inline)) int solve(double initial_mass, double area,
                                                       double strength, double dust, double core_mass,
                                                       double erosion_ratio, double onset,
                                                       double survivor_strength, Sample *samples,
                                                       int capacity, bool record)
{
    Body bodies[BODY_COUNT] = {
        [PARENT] = {initial_mass, entry_speed, 0, area, strength, dust, SOLID},
        [FINE_CLOUD] = {.phase = EROSION_CLOUD},
        [LARGE_CLOUD] = {.phase = EROSION_CLOUD},
    };
    Layer inner = {core_mass, erosion_ratio, onset, 0};
    Layer *layer = core_mass ? &inner : NULL;
    double heat = 0, distance = 0;
    int count = 1;
    summary = (Summary){0};

    for (int step = 0;; step++) {
        if (!record && step % 8 == 0 && summary.peak && step - summary.peak_index >= 8 &&
            remaining_light(bodies, initial_mass * 1.e-12) * efficiency <
                summary.peak * dt * zero_watts)
            return step;
        Light light = {0};
        double received = 0, vapor_height = 0, dust_loss = 0, dust_area_loss = 0;
        double remaining = dt;
        bool breakup = false;
        double mass = 0, energy = 0;
        if (record) {
            for (int i = 0; i < count; i++) {
                mass += bodies[i].mass;
                energy += 0.5 * bodies[i].mass * square(bodies[i].speed);
            }
        }
        // Specialize the five component roles at compile time. The loop
        // still visits them in order, including components released in
        // this very exposure. Only the parent and survivor can fail.
#pragma clang loop unroll(full)
        for (int i = 0; i < BODY_COUNT; i++) {
            if (i >= count) continue;
            Body *body = &bodies[i];
            if (body->mass <= initial_mass * 1e-12 || body->speed < minimum_speed ||
                body->distance > path.length)
                continue;
            const Vector p = position_at(body->distance);
            const double altitude = altitude_at(p);
            if (altitude < floor_km) continue;
            const double rho = density_at(altitude);
            double interval = i == PARENT || i >= FINE_CLOUD ? dt : remaining;
            const double before = light.vapor;
            double loss = 0;
            if ((i == PARENT || i == SURVIVOR) && body->phase == SOLID) {
                const double pressure = rho * square(body->speed);
                const double until = time_to_failure(body, rho, pressure, interval);
                const double incident = 0.5 * pressure * body->speed * until;
                heat += incident;
                if (heat > material.onset && incident > 0) {
                    // Newly released material participates in this step.
                    count = BODY_COUNT;
                    erode(body, &bodies[FINE_CLOUD], fmin(heat - material.onset, incident), layer);
                    if (body->mass == 0) continue;
                }
                if (until < interval) {
                    if (until > 0) loss += ablate(body, rho, until, &light, record);
                    interval -= until;
                    if (i == PARENT) remaining = interval;
                    breakup = true;
                    if (i == PARENT && count == 1) count = SURVIVOR + 1;
                    disrupt(bodies, i, layer, survivor_strength);
                }
            }
            const double area_before = body->area;
            const double final_loss = ablate(body, rho, interval, &light, record);
            loss += final_loss;
            if (record) {
                vapor_height += (light.vapor - before) * altitude;
                if (body->phase == BREAKUP_CLOUD) {
                    dust_loss += final_loss;
                    dust_area_loss += area_before - body->area;
                }
            }
            received += loss * transmission(p);
        }
        if (light.loss == 0) return step;
        const double flux = received * efficiency / (dt * zero_watts);
        if (flux > summary.peak) {
            summary.peak = flux;
            summary.peak_index = step;
        }
        if (record) {
            if (step >= capacity) return -1;
            const double power = light.loss * efficiency / dt;
            summary.peak_power = fmax(summary.peak_power, power);
            // Advance the unresolved head with the light-weighted velocity.
            const double speed = light.motion / light.loss / 1000;
            const Vector centre = position_at(distance);
            const double altitude = altitude_at(centre);
            samples[step] =
                (Sample){centre,         flux,
                         altitude,       speed,
                         mass,           energy,
                         power,          breakup,
                         dust_area_loss, dust_loss / light.loss,
                         light.vapor,    light.vapor > 0 ? vapor_height / light.vapor : altitude,
                         light.drag / light.loss};
            distance += speed * dt;
        }
    }
}

EXPORT(integrate)
int integrate(double initial_mass, double area, double strength, double dust, double core_mass,
              double erosion_ratio, double onset, double survivor_strength, Sample *samples,
              int capacity)
{
    if (!samples)
        return solve(initial_mass, area, strength, dust, core_mass, erosion_ratio, onset,
                     survivor_strength, NULL, 0, false);
    return solve(initial_mass, area, strength, dust, core_mass, erosion_ratio, onset, survivor_strength,
                 samples, capacity, true);
}
