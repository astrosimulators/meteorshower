/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20 for wide-field viewing from Earth.
// Modified 2026-12-16 to separate atmospheric scattering from optical glare.

#include "swe.h"
#include "prototype.h"
#include "algos/extinction.h"
#include "skycolor.h"

// Modified 2026-12-12 to match the photometry of unresolved stellar points.
#include "ini.h"

typedef struct planet planet_t;

// The planet object klass.
struct planet {
    obj_t       obj;

    // Constant data.
    const char  *name;
    double      radius_m;  // (meter)
    double      color[4];
    int         id; // Uniq id number, as defined in JPL HORIZONS.
    // Optimizations vars
    float update_delta_s;    // Number of seconds between 2 orbits full update
    double last_full_update; // Time of last full orbit update (TT)
    double last_full_pvh[2][3]; // equ, J2000.0, AU heliocentric pos and speed.

    // Cached pvo value and the observer hash used for the computation.
    uint64_t pvo_obs_hash;
    double pvo_obs_tt;
    bool pvo_valid;
    double pvo[2][3];

    // Rotation elements
    struct {
        double obliquity;   // (rad)
        double period;      // (day)
        double offset;      // (rad)
        double pole_ra;     // (rad)
        double pole_de;     // (rad)
    } rot;

    double ring_radius_m; // Angular extent for wide-field culling.

};

// Planets layer object type;
typedef struct planets {
    obj_t       obj;
    fader_t     visible;
    planet_t    *sun;
    planet_t    *earth;

    // Earth shadow on a lunar eclipse.
    texture_t *earth_shadow_tex;
    hips_t *moon_surface;
} planets_t;

// Static instance.
static planets_t *g_planets = NULL;

/*
 * List of known bodies id.
 * We use them to quickly test for a given planet.  They follow the ids
 * used by JPL HORIZONS service.
 */
enum {
    SUN = 10,
    MERCURY = 199,
    VENUS = 299,
    MOON = 301,
    EARTH = 399,
    MARS = 499,
    JUPITER = 599,

    SATURN = 699,

    URANUS = 799,

    NEPTUNE = 899,
};

/* visual elements of planets
 * [planet][0] = angular size at 1 AU
 * [planet][1] = magnitude at 1 AU from sun and earth and 0 deg phase angle
 * [planet][2] = A
 * [planet][3] = B
 * [planet][4] = C
 *   where mag correction = A*(i/100) + B*(i/100)^2 + C*(i/100)^3
 *      i = angle between sun and earth from planet, degrees
 * from Explanatory Supplement, 1992
 */
static const double VIS_ELEMENTS[][5] = {
        /*         */   {},
        /* Mercury */   {6.74, -0.36, 3.8, -2.73, 2.00},
        /* Venus */     {16.92, -4.29, 0.09, 2.39, -.65},
        /* Earth */     {},
        /* Mars */      {9.36, -1.52, 1.60, 0., 0.},
        /* Jupiter */   {196.74, -9.25, 0.50, 0., 0.},
        /* Saturn */    {165.6, -8.88, 4.40, 0., 0.},
        /* Uranus */    {70.481, -7.19, 0.28, 0., 0.},
        /* Neptune */   {68.294, -6.87, 0., 0., 0.},
};

#define PLANETS_ITER(o, p) \
    for (   p = (planet_t*)(((const obj_t*)o)->children); \
            p; \
            p = (planet_t*)p->obj.next)

// Modified 2026-12-21. Apparent position, magnitude and phase all need
// the same lunar ephemeris. Retain both reception and light-time epochs.
// Only the geocentric solution depends solely on TT. Never reuse the
// observer's Earth vector, and never extrapolate between instants.
static void lunar_geocentric(double tt, double pv[2][3])
{
    static struct {
        bool valid;
        double tt, pv[2][3];
    } epochs[2];
    static int next;
    for (int i = 0; i < 2; ++i) {
        if (epochs[i].valid && epochs[i].tt == tt) {
            eraCpv(epochs[i].pv, pv);
            return;
        }
    }
    eraMoon98(DJM0, tt, pv);
    epochs[next].valid = true;
    epochs[next].tt = tt;
    eraCpv(pv, epochs[next].pv);
    next = 1 - next;
}

static void planet_get_pvh(const planet_t *planet, const observer_t *obs,
                           double pvh[2][3])
{
    double dt;
    int n;

    // Use cached value if possible.
    if (planet->last_full_update) {
        dt = obs->tt - planet->last_full_update;
        if (fabs(dt) < planet->update_delta_s / ERFA_DAYSEC) {
            eraPvu(dt, planet->last_full_pvh, pvh);
            return;
        }
    }

    switch (planet->id) {
    case EARTH:
        eraCpv(obs->earth_pvh, pvh);
        return;
    case SUN:
        eraZpv(pvh);
        return;
    case MOON:
        lunar_geocentric(obs->tt, pvh);
        eraPvppv(pvh, obs->earth_pvh, pvh);
        return;

    case MERCURY:
    case VENUS:
    case MARS:
    case JUPITER:
    case SATURN:
    case URANUS:
    case NEPTUNE:
        n = (planet->id - MERCURY) / 100 + 1;
        eraPlan94(DJM0, obs->tt, n, pvh);
        break;

    default:
        assert(false);
        eraZpv(pvh);
        return;
    }

    // Cache the value for next time.
    eraCpv(pvh, ((planet_t*)planet)->last_full_pvh);
    ((planet_t*)planet)->last_full_update = obs->tt;
}

/*
 * Function: planet_get_pvo
 * Return observed apparent position of a planet (ICRF, centered on observer).
 *
 * The returned apparent position includes light speed effect applied on the
 * planet's position and observer position (i.e. aberrations).
 *
 * Relativity effects and light deflection by the Sun are not simulated for the
 * moment.
 */
static void planet_get_pvo(const planet_t *planet, const observer_t *obs,
                           double pvo[2][3])
{
    double pvh[2][3];
    double ldt;

    // For a ground observer, rotating the camera leaves apparent ICRF positions unchanged.
    const uint64_t hash = obs->space ? obs->hash : obs->hash_partial;
    if (planet->pvo_valid && planet->pvo_obs_hash == hash &&
        planet->pvo_obs_tt == obs->tt) {
        eraCpv(planet->pvo, pvo);
        return;
    }

    planet_get_pvh(planet, obs, pvh);
    eraPvppv(pvh, obs->sun_pvb, pvo);
    eraPvmpv(pvo, obs->obs_pvb, pvo);

    // Apply light speed adjustment.
    ldt = vec3_norm(pvo[0]) * DAU2M / LIGHT_YEAR_IN_METER * DJY;
    observer_t obs2 = *obs;
    obs2.tt -= ldt;
    observer_update(&obs2, true);
    planet_get_pvh(planet, &obs2, pvh);

    // Recenter position on earth center to obtain astrometric position
    eraPvppv(pvh, obs->sun_pvb, pvo);
    eraPvmpv(pvo, obs->earth_pvb, pvo);

    astrometric_to_apparent(obs, pvo[0], false, pvo[0]);

    // Copy value into cache to speed up next access.
    ((planet_t*)planet)->pvo_obs_hash = hash;
    ((planet_t*)planet)->pvo_obs_tt = obs->tt;
    ((planet_t*)planet)->pvo_valid = true;
    eraCpv(pvo, ((planet_t*)planet)->pvo);
}

// Same as get_pvo, but return homogenous 4d coordinates.
static void planet_get_pvo4(const planet_t *planet, const observer_t *obs,
                            double pvo4[2][4])
{
    double pvo[2][3];
    planet_get_pvo(planet, obs, pvo);
    vec3_copy(pvo[0], pvo4[0]);
    vec3_copy(pvo[1], pvo4[1]);
    pvo4[0][3] = 1;
    pvo4[1][3] = 1;
}

/*
 * Compute the illumination from the sun taking into possible eclipses.
 */
static double compute_sun_eclipse_factor(const planet_t *sun,
                                         const observer_t *obs)
{
    // For the moment we assume the observer is always on Earth!
    double sun_r;   // Sun radius as seen from observer.
    double sph_r;   // Blocking body radius as seen from observer.
    double sep;     // Separation angle between sun and body.
    double pvo[2][3];
    planet_t *p;

    sun_r = asin(sun->radius_m * DM2AU / vec3_norm(obs->sun_pvo[0]));

    PLANETS_ITER(sun->obj.parent, p) {
        if (p->id != MOON) continue; // Only consider the Moon.
        planet_get_pvo(p, obs, pvo);
        sph_r = asin(p->radius_m * DM2AU / vec3_norm(pvo[0]));
        sep = vec3_sep(obs->sun_pvo[0], pvo[0]);
        // Compute shadow factor.
        if (sep >= sun_r + sph_r) return 1.0; // Outside of shadow.
        if (sep <= sph_r - sun_r) return 0.0; // Umbra.
        if (sep <= sun_r - sph_r) // Penumbra completely inside.
            return 1.0 - sph_r * sph_r / (sun_r * sun_r);
        // Penumbra partially inside.
        double x = (sun_r * sun_r + sep * sep - sph_r * sph_r) / (2.0 * sep);
        double alpha = acos(clamp(x / sun_r, -1, 1));
        double beta = acos(clamp((sep - x) / sph_r, -1, 1));
        double AR = sun_r * sun_r * (alpha - 0.5 * sin(2.0 * alpha));
        double Ar = sph_r * sph_r * (beta - 0.5 * sin(2.0 * beta));
        double AS = sun_r * sun_r * M_PI;
        return clamp(1.0 - (AR + Ar) / AS, 0, 1);
    }
    return 1.0;
}

static double planet_get_phase(const planet_t *planet, const observer_t *obs)
{
    double i;   // Phase angle.
    double pvh[2][3], pvo[2][3];
    if (planet->id == EARTH || planet->id == SUN)
        return NAN;
    planet_get_pvh(planet, obs, pvh);
    planet_get_pvo(planet, obs, pvo);
    i = vec3_sep(pvh[0], pvo[0]);
    return 0.5 * cos(i) + 0.5;
}

static double sun_get_vmag(const planet_t *sun, const observer_t *obs)
{
    double eclipse_factor;
    double dist_pc; // Distance in parsec.
    // Compute the apparent magnitude for the absolute mag (V: 4.83) and
    // observer's distance
    dist_pc = vec3_norm(obs->earth_pvh[0]) * (M_PI / 648000);
    eclipse_factor = fmax(compute_sun_eclipse_factor(sun, obs), 0.000128);
    return 4.83 + 5.0 * (log10(dist_pc) - 1.0) - 2.5 * (log10(eclipse_factor));
}

static double moon_get_vmag(const planet_t *moon, const observer_t *obs)
{
    double pvh[2][3], pvo[2][3];
    planet_get_pvh(moon, obs, pvh);
    planet_get_pvo(moon, obs, pvo);
    const double phase = vec3_sep(pvh[0], pvo[0]);
    const double distance = vec3_norm(pvo[0]) / (384400000.0 * DM2AU);
    return -12.73 - 2.5 * log10(fmax(moon_phase_flux(phase), 1e-10))
        + 5.0 * log10(distance * vec3_norm(pvh[0]));
}

// The projected area of the rings scales with the absolute cosine of
// the viewing angle to the pole. Both vectors are in ICRF. Use the IAU
// pole at J2000 from planets.ini and the secular rates in JPL pck00011.
static double rings_vmag(const planet_t *planet, const observer_t *obs)
{
    if (planet->id != SATURN) return 0;
    const double centuries = (obs->tt - 51544.5) / 36525;
    double pole[3], pvh[2][3], sight[3];
    vec3_from_sphe(planet->rot.pole_ra - .036 * DD2R * centuries,
                   planet->rot.pole_de - .004 * DD2R * centuries, pole);
    planet_get_pvh(planet, obs, pvh);
    vec3_sub(obs->earth_pvh[0], pvh[0], sight);
    const double opening = fabs(vec3_dot(pole, sight)) / vec3_norm(sight);
    return (-2.60 + 1.25 * opening) * opening;
}

static double planet_get_vmag(const planet_t *planet, const observer_t *obs)
{
    const double *vis;  // Visual element of planet.
    double rho; // Distance to Earth (AU).
    double rp;  // Distance to Sun (AU).
    double i;   // Phase angle.
    int n;
    double pvh[2][3], pvo[2][3];

    switch (planet->id) {
    case SUN:
        return sun_get_vmag(planet, obs);
    case MOON:
        return moon_get_vmag(planet, obs);
    case EARTH:
        return 0.0;

    case MERCURY:
    case VENUS:
    case MARS:
    case JUPITER:
    case SATURN:
    case URANUS:
    case NEPTUNE:
        planet_get_pvh(planet, obs, pvh);
        planet_get_pvo(planet, obs, pvo);
        n = (planet->id - MERCURY) / 100 + 1;
        i = vec3_sep(pvh[0], pvo[0]);
        // Compute visual magnitude.
        i *= DR2D / 100;
        rho = vec3_norm(pvh[0]);
        rp = vec3_norm(pvo[0]);
        vis = VIS_ELEMENTS[n];
        return vis[1] + 5 * log10(rho * rp) +
               i * (vis[2] + i * (vis[3] + i * vis[4])) +
               rings_vmag(planet, obs);

    default:
        assert(false);
        return INFINITY;
    }
}

static void planet_get_mat(const planet_t *planet, const observer_t *obs,
                           double mat[4][4])
{
    double radius = planet->radius_m * DM2AU;
    double pvo[2][3];
    double tmp_mat[4][4];
    double tt, ldt, a;

    mat4_set_identity(mat);
    planet_get_pvo(planet, obs, pvo);
    mat4_itranslate(mat, pvo[0][0], pvo[0][1], pvo[0][2]);
    mat4_iscale(mat, radius, radius, radius);

    // Apply the rotation.
    // Use pole ra/de position if available, else try with obliquity.
    // XXX: Probably need to remove obliquity.
    if (planet->rot.pole_ra || planet->rot.pole_de) {
        mat4_rz(planet->rot.pole_ra, mat, mat);
        mat4_ry(M_PI / 2 - planet->rot.pole_de, mat, mat);
    } else {
        mat3_to_mat4(obs->re2i, tmp_mat);
        mat4_mul(mat, tmp_mat, mat);
        mat4_rx(-planet->rot.obliquity, mat, mat);
    }

    // Apply the rotation, making sure to take into account the light
    // speed.
    if (planet->rot.period) {
        ldt = vec3_norm(pvo[0]) * DAU2M / LIGHT_YEAR_IN_METER * DJY;
        tt = obs->tt - ldt;
        a = (tt - DJM00) / planet->rot.period * 2 * M_PI + planet->rot.offset;
        mat4_rz(a, mat, mat);
    }
}

static int planet_get_info(const obj_t *obj, const observer_t *obs, int info,
                           void *out)
{
    const planet_t *planet = (const planet_t*)obj;
    double pvo[2][3];
    double mat[4][4];

    switch (info) {
    case INFO_PVO:
        planet_get_pvo4(planet, obs, out);
        return 0;
    case INFO_VMAG:
        *(double*)out = planet_get_vmag(planet, obs);
        return 0;
    case INFO_PHASE:
        *(double*)out = planet_get_phase(planet, obs);
        return 0;
    case INFO_RADIUS:
        planet_get_pvo(planet, obs, pvo);
        *(double*)out = planet->radius_m * DM2AU / vec3_norm(pvo[0]);
        return 0;
    case INFO_MAT:
        planet_get_mat(planet, obs, (void*)out);
        return 0;
    case INFO_POLE:
        planet_get_mat(planet, obs, mat);
        vec3_copy(mat[2], (double*)out);
        return 0;
    default:
        return 1;
    }
}

static void planet_get_designations(
    const obj_t *obj, void *user,
    int (*f)(const obj_t *obj, void *user,
             const char *cat, const char *str))
{
    const planet_t *planet = (const planet_t*)obj;
    f(obj, user, "NAME", planet->name);
}

// Only Earth can cast a shadow on the lunar disk. Test the Moon
// against the penumbra cone before enabling the per-fragment eclipse pass.
static bool lunar_eclipse(const planets_t *system, const observer_t *obs,
                          const double moon[3], double radius, double earth[4])
{
    double offset[3], axis[3];
    const double distance = vec3_norm(obs->earth_pvh[0]);
    const double earth_r = system->earth->radius_m * DM2AU;
    vec3_normalize(obs->earth_pvh[0], axis);
    vec3_sub(moon, obs->earth_pvh[0], offset);
    const double behind = vec3_dot(offset, axis);
    if (behind <= 0) return false;
    const double cone = earth_r + behind * (system->sun->radius_m * DM2AU + earth_r) / distance;
    if (vec3_norm2(offset) - behind * behind > (cone + radius) * (cone + radius))
        return false;
    double pvo[2][3];
    planet_get_pvo(system->earth, obs, pvo);
    vec3_copy(pvo[0], earth);
    earth[3] = earth_r;
    return true;
}

// Project the solar tangent locally. Projecting the Sun itself would
// rotate the terminator incorrectly near the edge of a wide field.
static void lunar_footprint(const painter_t *painter, const double position[3],
                            double radius, double phase, lunar_surface_t *moon)
{
    double dir[3], tangent[3], edge[3], view[3], win[2], limb[2];
    vec3_normalize(position, dir);
    const double *sun = painter->obs->sun_pvo[0];
    vec3_addk(sun, dir, -vec3_dot(dir, sun), tangent);
    if (vec3_norm2(tangent) < 1e-20) vec3_get_ortho(dir, tangent);
    vec3_addk(dir, tangent, radius / vec3_norm(tangent), edge);
    convert_frame(painter->obs, FRAME_ICRF, FRAME_VIEW, false, dir, view);
    if (!project_to_win_xy(painter->proj, view, win)) return;
    convert_frame(painter->obs, FRAME_ICRF, FRAME_VIEW, false, edge, view);
    if (!project_to_win_xy(painter->proj, view, limb)) return;
    const double sx = painter->fb_size[0] / painter->proj->window_size[0];
    const double sy = painter->fb_size[1] / painter->proj->window_size[1];
    const double dx = (limb[0] - win[0]) * sx;
    const double dy = (win[1] - limb[1]) * sy;
    const double r = hypot(dx, dy);
    if (!(r > 0)) return;
    moon->disk[0] = win[0] * sx;
    moon->disk[1] = painter->fb_size[1] - win[1] * sy;
    moon->disk[2] = r;
    moon->disk[3] = cos(phase);
    moon->axis[0] = dx / r;
    moon->axis[1] = dy / r;
}

// Both resolved disks share physical geometry, optical path and depth.
// Only the lunar surface requires a texture survey.
static void render_disk(const planet_t *planet, double alpha, const painter_t *view)
{
    planets_t *planets = (planets_t*)planet->obj.parent;
    painter_t painter = *view;
    double mat[4][4], pvo[2][3], sun_pos[4], earth[4];
    const double radius = planet->radius_m * DM2AU;
    hips_t *surface = planet->id == MOON ? planets->moon_surface : NULL;

    memset(&painter.planet, 0, sizeof(painter.planet));
    painter.color[3] *= alpha;
    painter.flags |= PAINTER_PLANET_SHADER | PAINTER_ENABLE_DEPTH;
    planet_get_mat(planet, painter.obs, mat);
    planet_get_pvo(planet, painter.obs, pvo);
    const double angle = 2 * radius / vec3_norm(pvo[0]);

    // Compute sun position.
    vec3_copy(painter.obs->sun_pvo[0], sun_pos);
    sun_pos[3] = planets->sun->radius_m * DM2AU;
    painter.planet.sun = &sun_pos;

    if (planet->id == MOON) {
        painter.flags |= PAINTER_IS_MOON;
        double pvh[2][3];
        planet_get_pvh(planet, painter.obs, pvh);
        if (lunar_eclipse(planets, painter.obs, pvh[0], radius, earth)) {
            painter.planet.shadow_spheres_nb = 1;
            painter.planet.shadow_spheres = &earth;
        }
        const double phase = vec3_sep(pvh[0], pvo[0]);
        const double solar_distance2 = vec3_norm2(pvh[0]);
        const double distance_ratio = (384400000.0 * DM2AU) / vec3_norm(pvo[0]);
        // 0.315 lx over the mean lunar solid angle gives about 4900 cd/m².
        // Normalize the resolved disk profile to the disk-integrated V curve.
        const double reflectance = moon_phase_flux(phase) / fmax(moon_disk_phase(phase), 1e-10);
        painter.planet.lunar.light[0] = 4900.0 * reflectance / solar_distance2;
        // Schaefer (1993), Eq. 13: a near-full Earth yields ~1 cd/m² of earthshine.
        painter.planet.lunar.light[1] = moon_phase_flux(M_PI - phase) / moon_phase_flux(0)
            * distance_ratio * distance_ratio / solar_distance2;
        // Retain more highlight detail when a brighter disk is resolved.
        const double disk_white = mix(42.0, 580.0, smoothstep(0.14, 0.88, reflectance));
        painter.planet.lunar.light[2] = disk_white;
        lunar_footprint(&painter, pvo[0], angle * .5, phase, &painter.planet.lunar);
        // Upload before submitting any draw that binds the shadow sampler.
        if (!planets->earth_shadow_tex) {
            int size, w, h;
            const void *data = asset_get_data("asset://textures/earth_shadow.png", &size);
            uint8_t *rgba = decode_png(data, size, &w, &h);
            if (rgba) {
                planets->earth_shadow_tex = texture_from_data(rgba, w, h, 4, 0, 0, w, h);
                free(rgba);
            }
        }
        painter.planet.shadow_color_tex = planets->earth_shadow_tex;
    }

    const double pixels = core_get_point_for_apparent_angle(painter.proj, angle);
    const int splits = ceil(mix(2, 5, smoothstep(100, 600, pixels)));
    // At small angular diameters the 64 px overview already oversamples
    // the Moon. Keep the same sampling cutoff as the original HiPS LOD.
    const double r = vec3_norm(mat[0]), d = vec3_norm(mat[3]);
    const double scale = painter.proj->mat[1][1] * painter.proj->window_size[1];
    const bool preview = scale * M_PI * r <= 4 * sqrt(2.0) * (HIPS_SIDE / 64.0) * (d - r);
    for (int pix = 0; pix < HIPS_FACES; pix++) {
        if (painter_is_planet_healpix_clipped(&painter, mat, 0, pix)) continue;
        painter_t tile = painter;
        if (surface) {
            texture_t *tex = hips_texture(surface, pix, preview);
            if (!tex) vec3_copy(planet->color, tile.color);
            painter_set_texture(&tile, PAINTER_TEX_COLOR, tex, mat3_identity);
        }
        uv_map_t map;
        uv_map_init_healpix(&map, 0, pix, true, false);
        map.transf = (const void*)mat;
        paint_quad(&tile, FRAME_ICRF, &map, 1 << splits);
    }
}

static bool planets_is_point_occulted(
        const obj_t *module, const double pos[3], bool at_inf,
        const observer_t *obs, const obj_t *ignore)
{
    const planet_t *p;
    double pvo[2][3], d, r, dir[3], t, l2, d2;
    d = vec3_norm(pos);
    vec3_normalize(pos, dir);
    PLANETS_ITER(g_planets, p) {
        if (!obs->space && p->id == EARTH) continue;
        if (&p->obj == ignore) continue;
        planet_get_pvo(p, obs, pvo);
        t = vec3_dot(dir, pvo[0]);
        if (t < 0) continue;
        l2 = vec3_norm2(pvo[0]);
        if (!at_inf && d * d < l2) continue;
        d2 = l2 - t * t;
        r = p->radius_m * DM2AU;
        if (d2 < r * r) return true;
    }
    return false;
}

static void planet_render(const planet_t *planet, const painter_t *painter_)
{
    double pos[4], p_view[3];
    double color[4];
    double vmag;             // Observed magnitude.
    double point_chroma = 1.0;
    double point_size;       // Radius size of point (pixel).
    double point_r;          // Size (rad) and luminance if the planet is seen
    double point_luminance;  // as a point source (like a star).
    double radius_m;
    double dist;
    double diam;                // Angular diameter (rad).
    painter_t painter = *painter_;
    point_3d_t point;
    const bool stellar_point = planet->id != SUN && planet->id != MOON;
    double cap[4];
    double pvo[2][3], dir[3];
    double phy_angular_radius;

    if (!painter.obs->space && planet->id == EARTH) return;

    vmag = planet_get_vmag(planet, painter.obs);

    // Match catalog completeness. Local visibility belongs to the same
    // received-magnitude response as stars, independent of label limits.
    if (stellar_point && vmag > painter.hard_limit_mag)
        return;

    // Unresolved planets use the same display profile and local sky
    // contrast as stars. The Sun and Moon have their own rendering.
    planet_get_pvo(planet, painter.obs, pvo);
    convert_frame(painter.obs, FRAME_ICRF, FRAME_VIEW, false, pvo[0], p_view);
    convert_frame(painter.obs, FRAME_VIEW, FRAME_OBSERVED, false, p_view, pos);
    const celestial_beam_t *beam = planet->id == MOON ? prototype_moon_beam()
                                 : planet->id == SUN ? prototype_sun_beam() : NULL;
    optical_path_t path;
    double loss;
    if (stellar_point) {
        vec3_normalize(pos, dir);
        double geometric[3];
        convert_frame(painter.obs, FRAME_ICRF, FRAME_OBSERVED_GEOM, false, pvo[0], geometric);
        path = optical_path(geometric[2] / vec3_norm(geometric), painter.obs->extinction, NULL);
        loss = visual_loss(path);
        const double mag = core_stellar_display_mag(vmag + loss, dir, 0, &point_chroma);
        point_size = core_stellar_radius(mag);
        point_luminance = point_size > 0 ? 1.0 : 0.0;
    } else {
        loss = beam->loss;
        core_get_point_for_mag(vmag + loss, &point_size, &point_luminance);
    }
    const double flash_contrast = planet->id == SUN ? 1.0 : prototype_background_contrast();
    point_luminance *= flash_contrast;
    point_r = core_get_apparent_angle_for_point(painter.proj, point_size * 2.0);

    // Compute max radius of the planet, taking into account the
    // ring and the point size if it is bigger than the planet.
    radius_m = fmax(planet->radius_m, planet->ring_radius_m);

    // Compute planet's pos and bounding cap in ICRF
    dist = vec3_norm(pvo[0]);
    vec3_normalize(pvo[0], dir);

    // Return if the planet is clipped.
    if (radius_m * DM2AU < dist) {
        phy_angular_radius = asin(radius_m * DM2AU / dist);
        vec3_copy(dir, cap);
        // A point emits at its center. Only a resolved disk can straddle
        // the limb. The optical footprint is relevant to the viewport only.
        const double disk = planet->radius_m * DM2AU / dist;
        const double physical_cos_radius = stellar_point ? 1 : sqrt(1.0 - disk*disk);
        cap[3] = cos(fmax(phy_angular_radius, point_r));
        if (painter_is_source_clipped(&painter, FRAME_ICRF, cap, physical_cos_radius))
            return;
    }

    // Planet apparent diameter in rad
    diam = 2.0 * planet->radius_m * DM2AU / dist;

    // At least 1 px of the planet is visible, report it for tonemapping
    // Exclude the sun because it is already taken into account by the
    // atmosphere luminance feedback
    if (planet->id != SUN) {
        const double clear = stellar_point
            ? !terrain_blocked(prototype_foreground(), painter.obs->limb.apparent_z,
                              atan2(pos[1], pos[0]), pos[2] / vec3_norm(pos))
            : prototype_disk_visibility();
        field_disk(&core->field, core_mag_to_illuminance(vmag + loss) *
                   core->telescope.light_grasp * clear, diam / 2, core->telescope.magnification);
    }

    if (!stellar_point) {
        render_disk(planet, flash_contrast, &painter);
        return;
    }

    vec4_copy(planet->color, color);
    if (!color[3]) vec4_set(color, 1, 1, 1, 1);
    redden_point(color, path);
    skycolor_tint(color, point_chroma);
    color[3] *= point_luminance;

    if (color[3] <= 0.001)
        point_size = 0;

    // Lower point halo effect for objects with large radius.
    painter.points_halo *= mix(1.0, 0.25,
                               smoothstep(0.5, 3.0, point_r * DR2D));
    point = (point_3d_t) {
        .pos = {p_view[0], p_view[1], p_view[2]},
        .size = point_size,
        .color = {color[0] * 255, color[1] * 255, color[2] * 255,
                  color[3] * 255},
    };
    painter.flags |= PAINTER_ENABLE_DEPTH;
    painter.flags |= PAINTER_STELLAR_PSF;
    if (point_size > 0) paint_3d_points(&painter, 1, &point);

}

static int sort_cmp(const obj_t *a, const obj_t *b)
{
    const planet_t *pa = (const planet_t*)a;
    const planet_t *pb = (const planet_t*)b;
    double apvo[2][3], bpvo[2][3];
    observer_t *obs = core->observer;
    planet_get_pvo(pa, obs, apvo);
    planet_get_pvo(pb, obs, bpvo);
    return cmp(eraPm(bpvo[0]), eraPm(apvo[0]));
}

static int planets_render(obj_t *obj, const painter_t *painter)
{
    planets_t *planets = (planets_t*)obj;
    planet_t *p;

    // First sort all the planets by distance to the observer.
    DL_SORT(planets->obj.children, sort_cmp);

    if (planets->visible.value <= 0) return 0;
    painter_t painter_ = *painter;
    painter_.color[3] = planets->visible.value;
    PLANETS_ITER(planets, p) {
        planet_render(p, &painter_);
    }

    return 0;
}

obj_t *core_get_planet(int horizons_id)
{
    planet_t *p;
    PLANETS_ITER(g_planets, p) {
        if (p->id == horizons_id)
            return obj_retain(&p->obj);
    }
    return NULL;
}

static int planets_list(const obj_t *obj,
                        double max_mag, uint64_t hint, const char *source,
                        void *user, int (*f)(void *user, obj_t *obj))
{
    planet_t *p;
    PLANETS_ITER(obj, p) {
        if (p->id == EARTH) continue; // Skip Earth.
        if (f(user, (obj_t*)p)) break;
    }
    return 0;
}

// Parse an orbit line as returned by HORIZONS online service.
static planet_t *planet_get_by_name(planets_t *planets, const char *name)
{
    planet_t *p;
    PLANETS_ITER(planets, p) {
        if (strcasecmp(p->name, name) == 0)
            return p;
    }
    return NULL;
}

// Parse the planet data.
static int planets_ini_handler(void* user, const char* section,
                               const char* attr, const char* value)
{
    planets_t *planets = user;
    planet_t *planet;
    char id[64], name[64], unit[32];
    float v;

    str_to_upper(section, id);

    planet = planet_get_by_name(planets, section);
    if (!planet) {
        planet = (void*)module_add_new(&planets->obj, "planet", NULL);
        strcpy(name, section);
        name[0] += 'A' - 'a';
        planet->name = strdup(name);
        if (strcmp(id, "SUN") == 0) planets->sun = planet;
        if (strcmp(id, "EARTH") == 0) planets->earth = planet;
        planet->update_delta_s = 1.f + 1.f * rand() * 1.f / (float)RAND_MAX;
    }
    if (strcmp(attr, "horizons_id") == 0) {
        sscanf(value, "%d", &planet->id);
    }
    if (strcmp(attr, "type") == 0) {
        strncpy(planet->obj.type, value, 4);
    }
    if (strcmp(attr, "radius") == 0) {
        sscanf(value, "%f km", &v);
        planet->radius_m = v * 1000;
    }
    if (strcmp(attr, "color") == 0) {
        sscanf(value, "%lf, %lf, %lf",
               &planet->color[0], &planet->color[1], &planet->color[2]);
        planet->color[3] = 1.0;
    }
    if (strcmp(attr, "rot_obliquity") == 0) {
        if (sscanf(value, "%f deg", &v) != 1) goto error;
        planet->rot.obliquity = v * DD2R;
    }
    if (strcmp(attr, "rot_period") == 0) {
        if (sscanf(value, "%f %s", &v, unit) != 2) goto error;
        if (strcmp(unit, "h") == 0) v /= 24.0;
        planet->rot.period = v;
    }
    if (strcmp(attr, "rot_offset") == 0) {
        sscanf(value, "%f", &v);
        planet->rot.offset = v * DD2R;
    }
    if (strcmp(attr, "rot_pole_ra") == 0) {
        sscanf(value, "%f", &v);
        planet->rot.pole_ra = v * DD2R;
    }
    if (strcmp(attr, "rot_pole_de") == 0) {
        sscanf(value, "%f", &v);
        planet->rot.pole_de = v * DD2R;
    }
    if (strcmp(attr, "rings_outer_radius") == 0) {
        sscanf(value, "%f km", &v);
        planet->ring_radius_m = v * 1000;
    }
    return 0;

error:
    LOG_W("Cannot parse planet attribute: [%s] %s = %s",
          section, attr, value);
    return -1;
}

static int planets_init(obj_t *obj, json_value *args)
{
    planets_t *planets = (void*)obj;
    const char *data;

    g_planets = planets;
    planets->moon_surface = hips_create("sso/moon");
    fader_init(&planets->visible, true);
    data = asset_get_data("asset://planets.ini", NULL);
    ini_parse_string(data, planets_ini_handler, planets);
    assert(planets->sun);
    assert(planets->earth);

    return 0;
}

static int planets_update(obj_t *obj, double dt)
{
    planets_t *planets = (void*)obj;
    fader_update(&planets->visible, dt);
    return 0;
}

/*
 * Meta class declarations.
 */

static obj_klass_t planet_klass = {
    .id = "planet",
    .size = sizeof(planet_t),
    .get_info = planet_get_info,
    .get_designations = planet_get_designations,
};
OBJ_REGISTER(planet_klass)

static obj_klass_t planets_klass = {
    .id     = "planets",
    .size   = sizeof(planets_t),
    .flags  = OBJ_EXPOSE_CHILD | OBJ_MODULE | OBJ_LISTABLE,
    .init   = planets_init,
    .update = planets_update,
    .render = planets_render,
    .list   = planets_list,
    .is_point_occulted = planets_is_point_occulted,
    .render_order = 30,
    .attributes = (attribute_t[]) {
        PROPERTY(visible, TYPE_BOOL, MEMBER(planets_t, visible.target)),
        {}
    },
};
OBJ_REGISTER(planets_klass)
