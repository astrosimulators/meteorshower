/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "swe.h"
#include "prototype.h"
#include "algos/extinction.h"
#include "skycolor.h"

// Modified 2026-12-12 for stellar optics, extinction, and bright meteor flashes.

#include "hip.h"

static obj_klass_t star_klass;

typedef struct stars stars_t;
typedef struct {
    obj_t   obj;
    int     hip;    // HIP number.
    float   vmag;
    float   bv;
    double position[3]; // J2000 barycentric position in AU.
    double distance;
    uint64_t sky_revision, astrom_revision;
    double astrom[3], observed[3], color[3];
    double airmass, attenuated_illuminance, display_mag, observed_length;
    double chroma;
    uint64_t point_revision;
    double tone_p, light_grasp, tone_input;
    double point_radius;
    uint64_t projection_revision;
    double window_pos[2];
    bool in_view;
} star_t;

/*
 * Type: stars_t
 * The module object.
 */
struct stars {
    obj_t           obj;
    point_t         batch[512]; // Reused for every catalog tile.
    bool            visible;
    bool            rendered;
};

// A single immutable set of tile ranges. The mutable star cache lives for
// the lifetime of the viewer. Guides and rendering share these same records.
static stars_t *g_stars;
static star_t *sources;
static uint16_t first[HIP_TILES + 1];
static uint16_t by_hip[HIP_LIMIT]; // one-based index, zero for absent stars

// HIP2 stores positions and parallax, with no proper or radial motion.
// This is the position part of ERFA eraStarpv with zero velocity.
static void set_position(star_t *s, const hip_record_t *r)
{
    // Preserve the catalog's 2 mas cutoff and ERFA's effective infinity.
    const bool measured = r->plx >= 0.002;
    const double distance = ERFA_DR2AS / (measured ? r->plx : 1e-7);
    const double equatorial = distance * cos((double)r->de);
    s->position[0] = equatorial * cos((double)r->ra);
    s->position[1] = equatorial * sin((double)r->ra);
    s->position[2] = distance * sin((double)r->de);
    s->distance = measured ? distance : NAN;
}

static void star_get_astrom(const star_t *s, const observer_t *obs, double v[3])
{
    vec3_sub(s->position, obs->earth_pvb[0], v);
    vec3_normalize(v, v);
}

// Return position and velocity in ICRF with origin on observer (AU).
static int star_get_pvo(const obj_t *obj, const observer_t *obs,
                        double pvo[2][4])
{
    const star_t *s = (const star_t*)obj;
    star_get_astrom(s, obs, pvo[0]);
    convert_frame(obs, FRAME_ASTROM, FRAME_ICRF, true, pvo[0], pvo[0]);
    pvo[0][3] = 0.0;
    pvo[1][0] = pvo[1][1] = pvo[1][2] = pvo[1][3] = 0.0;
    return 0;
}

static int star_get_info(const obj_t *obj, const observer_t *obs, int info,
                         void *out)
{
    const star_t *star = (const star_t*)obj;
    switch (info) {
    case INFO_PVO:
        star_get_pvo(obj, obs, out);
        return 0;
    case INFO_VMAG:
        *(double*)out = star->vmag;
        return 0;
    case INFO_DISTANCE:
        *(double*)out = star->distance;
        return 0;
    default:
        return 1;
    }
}

static double observe_star(const observer_t *obs, int frame, const double source[3],
                           double observed[3], double color[3], double *airmass)
{
    double geometric[3];
    convert_frame(obs, frame, FRAME_OBSERVED_GEOM, true, source, geometric);
    convert_frame(obs, FRAME_OBSERVED_GEOM, FRAME_OBSERVED, true, geometric, observed);
    const optical_path_t path = optical_path(geometric[2], obs->extinction, airmass);
    redden_point(color, path);
    return visual_loss(path);
}

static double catalog_star_radius(star_t *star)
{
    const double p = core->tonemapper.p;
    const double grasp = core->telescope.light_grasp;
    if (star->tone_p != p || star->light_grasp != grasp) {
        star->tone_p = p;
        star->light_grasp = grasp;
        star->tone_input = core_stellar_signal(star->display_mag);
    }
    return core_stellar_tone_radius(star->display_mag, star->tone_input);
}

static uint64_t catalog_projection_revision(const painter_t *painter)
{
    static uint64_t revision, observer_hash, sky_revision;
    static const observer_t *observer;
    static projection_t projection;
    static bool hide_horizon;
    const projection_t *proj = painter->proj;
    const bool hide = (painter->flags & PAINTER_HIDE_BELOW_HORIZON) != 0;
    const uint64_t sky = prototype_sky_revision();
    if (!revision || observer != painter->obs || observer_hash != painter->obs->hash ||
        sky_revision != sky || hide_horizon != hide ||
        memcmp(projection.mat, proj->mat, sizeof(proj->mat)) ||
        memcmp(projection.window_size, proj->window_size, sizeof(proj->window_size))) {
        observer = painter->obs;
        observer_hash = observer->hash;
        sky_revision = sky;
        hide_horizon = hide;
        projection = *proj;
        revision++;
    }
    return revision;
}

// Radius carries the signal. Alpha is reserved for flash contrast.
static point_t star_point(const star_t *star, const double pos[2], double size,
                          double contrast, double airmass, double chroma, double color[3])
{
    const double ripple = prototype_star_scintillation(
        airmass, star->vmag, star->hip, color);
    skycolor_tint(color, chroma);
    const uint32_t hash = star->hip * 2654435761u;
    return (point_t) {
        .pos = {pos[0], pos[1]},
        .size = size,
        .color = {color[0] * 255, color[1] * 255, color[2] * 255, contrast * 255},
        .pattern = (int)(hash >> 24) - 128,
        .scintillation = round(ripple * 127),
    };
}

// Called before core initialization. Take ownership only on success.
bool hip_register(void *data, size_t size)
{
    if (sources) return false;
    hip_catalog_t *catalog = hip_decode(data, size);
    if (!catalog) return false;
    star_t *stars = calloc(HIP_COUNT, sizeof(*stars));
    if (!stars) {
        free(catalog);
        return false;
    }
    for (int i = 0; i < HIP_COUNT; i++) {
        const hip_record_t *r = &catalog->rows[i];
        star_t *s = &stars[i];
        s->obj.ref = 1;
        s->obj.klass = &star_klass;
        s->obj.type[0] = '*';
        s->hip = r->hip;
        s->vmag = r->vmag;
        s->bv = r->bv;
        set_position(s, r);
        by_hip[r->hip] = i + 1;
    }
    memcpy(first, catalog->start, sizeof(first));
    sources = stars;
    free(catalog);
    free(data);
    return true;
}

static int stars_init(obj_t *obj, json_value *args)
{
    stars_t *stars = (stars_t*)obj;
    assert(!g_stars);
    g_stars = stars;
    stars->visible = true;
    return 0;
}

static void prepare_catalog_star(star_t *star, const observer_t *obs, uint64_t revision)
{
    bv_to_rgb(star->bv, star->color);
    const double extinction = observe_star(obs, FRAME_ASTROM, star->astrom, star->observed,
                                           star->color, &star->airmass);
    star->observed_length = vec3_norm(star->observed);
    const double received = star->vmag + extinction;
    star->attenuated_illuminance = core_mag_to_illuminance(received);
    star->display_mag = core_stellar_display_mag(received, star->observed, 0, &star->chroma);
    star->sky_revision = revision;
    star->point_revision = 0;
    star->tone_p = NAN;
}

static bool project_catalog_star(const painter_t *painter, const star_t *star, double pos[2])
{
    const projection_t *proj = painter->proj;
    const double *observed = star->observed;
    if ((painter->flags & PAINTER_HIDE_BELOW_HORIZON) &&
        observed[2] < painter->obs->limb.apparent_z * star->observed_length)
        return false;
    double v[3];
    mat3_mul_vec3(painter->obs->ro2v, observed, v);
    // The rotation preserves vector length, which depends on the observer and
    // refraction. Reuse it for every camera angle at those same conditions.
    const double divisor = star->observed_length - v[2];
    if (divisor < 1e-12)
        return painter_project(painter, FRAME_OBSERVED, observed, true, false, pos);
    // For unit catalog directions, the perspective depth is inside the clip volume.
    const double width = proj->window_size[0], height = proj->window_size[1];
    pos[0] = (0.5 + proj->mat[0][0] * v[0] / divisor) * width;
    pos[1] = (0.5 - proj->mat[1][1] * v[1] / divisor) * height;
    return pos[0] >= 0 && pos[0] < width && pos[1] >= 0 && pos[1] < height;
}

static int render_group(stars_t *stars,
                          int order, int pix,
                          const painter_t *painter_,
                          double *illuminance, uint64_t point_revision,
                          uint64_t projection_revision)
{
    painter_t painter = *painter_;
    const int group = order == 0 ? pix : 12 + pix;
    const int end = first[group + 1];
    int n = 0;
    star_t *s;
    double color[3];
    const double limit_mag = painter.hard_limit_mag;
    const double contrast = prototype_background_contrast();
    const uint64_t revision = prototype_sky_revision();
    painter.flags |= PAINTER_STELLAR_PSF;

    if (first[group] == end || painter_is_healpix_clipped(&painter, FRAME_ASTROM, order, pix))
        return 0;

    for (int i = first[group]; i < end; i++) {
        s = &sources[i];
        if (s->vmag > limit_mag) break;

        if (s->projection_revision != projection_revision) {
            if (s->astrom_revision != revision) {
                star_get_astrom(s, painter.obs, s->astrom);
                s->astrom_revision = revision;
            }
            s->in_view = !painter_is_point_clipped_fast(&painter, FRAME_ASTROM, s->astrom, true);
            if (s->in_view) {
                if (s->sky_revision != revision) prepare_catalog_star(s, painter.obs, revision);
                s->in_view = project_catalog_star(&painter, s, s->window_pos);
            }
            s->projection_revision = projection_revision;
        }
        if (!s->in_view) continue;

        (*illuminance) += s->attenuated_illuminance;
        if (s->point_revision != point_revision) {
            s->point_radius = catalog_star_radius(s);
            s->point_revision = point_revision;
        }
        const double size = s->point_radius;
        if (!size) continue;
        vec3_copy(s->color, color);
        stars->batch[n++] = star_point(s, s->window_pos, size, contrast, s->airmass,
                                       s->chroma, color);
        if (n == ARRAY_SIZE(stars->batch)) {
            paint_2d_points(&painter, n, stars->batch);
            n = 0;
        }
    }
    if (n) paint_2d_points(&painter, n, stars->batch);

    // Child groups can only contribute if the root reaches its last entry.
    return sources[end-1].vmag <= limit_mag;
}

EMSCRIPTEN_KEEPALIVE
bool prototype_star_catalog_ready(void)
{
    return g_stars && g_stars->rendered;
}

static int stars_render(obj_t *obj, const painter_t *painter_)
{
    stars_t *stars = (stars_t*)obj;
    double illuminance = 0;
    painter_t painter = *painter_;

    if (!stars->visible || !sources) return 0;
    const uint64_t point_revision = core_stellar_revision();
    const uint64_t projection_revision = catalog_projection_revision(&painter);

    // Keep the catalog draw order, roots first then their fainter groups.
    unsigned visible = 0;
    for (int i = 0; i < 12; i++) {
        if (render_group(stars, 0, i, &painter, &illuminance,
                           point_revision, projection_revision))
            visible |= 1u << i;
    }
    for (int i = 0; i < HIP_TILES - 12; i++) {
        if (visible & (1u << (i / 4)))
            render_group(stars, 1, i, &painter, &illuminance,
                           point_revision, projection_revision);
    }

    stars->rendered = true;
    field_catalog(&core->field, core_illuminance_to_lum_apparent(illuminance, 0));

    return 0;
}

obj_t *obj_get_by_hip(int hip)
{
    if (hip <= 0 || hip >= HIP_LIMIT || !by_hip[hip]) return NULL;
    return obj_retain(&sources[by_hip[hip] - 1].obj);
}

/*
 * Meta class declarations.
 */

static obj_klass_t star_klass = {
    .id         = "star",
    .size       = sizeof(star_t),
    .get_info   = star_get_info,
};
OBJ_REGISTER(star_klass)

static obj_klass_t stars_klass = {
    .id             = "stars",
    .size           = sizeof(stars_t),
    .flags          = OBJ_EXPOSE_CHILD | OBJ_MODULE,
    .init           = stars_init,
    .render         = stars_render,
    .render_order   = 20,
    .attributes = (attribute_t[]) {
        PROPERTY(visible, TYPE_BOOL, MEMBER(stars_t, visible)),
        {},
    },
};
OBJ_REGISTER(stars_klass);
