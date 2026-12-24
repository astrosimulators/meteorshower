/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

// Modified 2026-12-20 for single-stroke figures and the compact guide catalog.

#include "swe.h"

// Keep the names legible over the finer strokes.
static const double LINE_OPACITY = 0.10;
static const double LABEL_OPACITY = 0.34;

typedef struct {
    char iau[4], name[64];
    int lines[32][2], nb_lines;
    struct { double start, end, dec; } parallels[32];
    int nb_parallels;
} constellation_infos_t;

/*
 * Type: constellation_t
 * Object representing a single constellation.
 */
typedef struct constellation {
    obj_t       obj;
    constellation_infos_t info;
    fader_t     visible;

    struct {
        int         nb_stars;
        obj_t       **stars;
        double      (*stars_pos)[3]; // ICRF/observer pos for all stars.
        double      cap[4];  // Bounding cap of the lines (ICRF).
    } lines;

    bool error; // Set if we couldn't parse the stars.

    double last_update; // Last update time in TT

    double pvo[2][4];
    // Radius of the constellation, i.e. the one used when fitting zoom
    double radius;

    // True once all the data for this constellation have been lazily loaded
    // There is no valid pvo, radius, cap etc.. for this object until
    // first_update_complete is true
    bool first_update_complete;
} constellation_t;

/*
 * Type: constellations_t
 * The module object.
 */
typedef struct constellations {
    obj_t       obj;
    fader_t     lines_visible;
    fader_t     labels_visible;
    double      guide_color[3]; // sRGB shared by connecting lines and names.
    bool        lines_animation;
    double      samples[4][2]; // RA, Dec at epoch B1875.
} constellations_t;

static int constellation_update(constellation_t *con, const observer_t *obs);


static bool read_integers(const json_value *row, int *values, unsigned count)
{
    if (row->type != json_array || row->u.array.length != count) return false;
    for (unsigned i = 0; i < count; i++) {
        const json_value *v = row->u.array.values[i];
        if (v->type != json_integer || v->u.integer < -324000 ||
            v->u.integer > 324000) return false;
        values[i] = v->u.integer;
    }
    return true;
}

static int constellation_init(obj_t *obj, json_value *args)
{
    constellation_t *con = (constellation_t*)obj;
    constellation_infos_t *info = &con->info;
    const char *iau = json_get_attr_s(args, "iau");
    const char *name = json_get_attr_s(args, "name");
    const json_value *lines = json_get_attr(args, "lines", json_array);
    const json_value *parallels = json_get_attr(args, "parallels", json_array);
    if (!iau || strlen(iau) != 3 || !name || strlen(name) >= sizeof(info->name) ||
        !lines || !lines->u.array.length || lines->u.array.length > ARRAY_SIZE(info->lines) ||
        !parallels || !parallels->u.array.length ||
        parallels->u.array.length > ARRAY_SIZE(info->parallels)) return -1;
    strcpy(info->iau, iau);
    strcpy(info->name, name);
    info->nb_lines = lines->u.array.length;
    for (int i = 0; i < info->nb_lines; i++) {
        if (!read_integers(lines->u.array.values[i], info->lines[i], 2) ||
            info->lines[i][0] <= 0 || info->lines[i][1] <= 0) return -1;
    }
    // B1875 right ascensions in seconds of time, declination in arcseconds.
    info->nb_parallels = parallels->u.array.length;
    for (int i = 0; i < info->nb_parallels; i++) {
        int arc[3];
        if (!read_integers(parallels->u.array.values[i], arc, 3) ||
            arc[0] < 0 || arc[0] >= 86400 || arc[1] < 0 || arc[1] > 86400 ||
            arc[0] == arc[1]) return -1;
        info->parallels[i].start = arc[0] * (2*M_PI / 86400);
        info->parallels[i].end = arc[1] * (2*M_PI / 86400);
        info->parallels[i].dec = arc[2] * (DD2R / 3600);
    }
    fader_init2(&con->visible, false, 0.5);
    strcpy(obj->type, "Con");
    return 0;
}

// Load one complete catalog. A partial set would leave gaps in selection.
EMSCRIPTEN_KEEPALIVE
int prototype_install_guides(const char *data, int size)
{
    obj_t *module = core_get_module("constellations");
    if (module->children) return 1;
    json_value *doc = json_parse(data, size);
    if (!doc) return 0;
    const json_value *list = json_get_attr(doc, "constellations", json_array);
    int status = -1;
    if (list && list->u.array.length == 88) {
        for (int i = 0; i < list->u.array.length; i++) {
            obj_t *figure = obj_create("constellation", list->u.array.values[i]);
            if (!figure) {
                while (module->children) module_remove(module, module->children);
                goto done;
            }
            module_add(module, figure);
            obj_release(figure);
        }
        status = 0;
    }
done:
    if (doc) json_value_free(doc);
    return status == 0;
}

static int constellation_get_info(const obj_t *obj, const observer_t *obs,
                                  int info, void *out)
{
    const constellation_t *con = (const constellation_t*)obj;
    constellation_update((constellation_t*)con, obs);
    if (!con->first_update_complete) return 1;
    switch (info) {
    case INFO_PVO:
        memcpy(out, con->pvo, sizeof(con->pvo));
        assert(vec3_norm2(con->pvo[0]) > 0);
        return 0;
    case INFO_RADIUS:
        *(double*)out = con->radius;
        assert(con->radius > 0);
        return 0;
    default:
        return 1;
    }
}

static void constellation_create_stars(constellation_t *cons)
{
    assert(!cons->lines.stars);
    const int n = cons->info.nb_lines * 2;
    cons->lines.nb_stars = n;
    cons->lines.stars = calloc(n, sizeof(*cons->lines.stars));
    cons->lines.stars_pos = calloc(n, sizeof(*cons->lines.stars_pos));
    for (int i = 0; i < n; i++) {
        const int hip = cons->info.lines[i / 2][i % 2];
        cons->lines.stars[i] = obj_get_by_hip(hip);
        if (!cons->lines.stars[i]) LOG_W("Unknown line star HIP %d", hip);
    }
}

// Extends a cap to include a given point, without changing the cap direction.
static void cap_extends(double cap[4], double p[static 3])
{
    double n[3];
    vec3_normalize(p, n);
    cap[3] = fmin(cap[3], vec3_dot(cap, n));
}

// Make a line shorter so that we don't hide the star.
static void line_truncate(double pos[2][4], double a0, double a1)
{
    double rv[3], rv2[3];       // Rotation vector.
    double u;
    double rvm[3][3];   // Rotation matrix.
    eraPxp(pos[0], pos[1], rv);
    eraPn(rv, &u, rv);

    eraSxp(-a0, rv, rv2);
    eraRv2m(rv2, rvm);
    eraRxp(rvm, pos[0], pos[0]);

    eraSxp(+a1, rv, rv2);
    eraRv2m(rv2, rvm);
    eraRxp(rvm, pos[1], pos[1]);
}

/*
 * Function: line_animation_effect
 *
 * Apply an animation effect to a line.  The effect here is simply to grow
 * the line from one point to the other
 *
 * Parameters:
 *   pos    - The line two points positions.
 *   k      - The effect time from 0 (start) to 1 (end).
 */
static void line_animation_effect(double pos[2][4], double k)
{
    double p[3];
    k = smoothstep(0.0, 1.0, k); // Smooth transition speed.
    vec3_mix(pos[0], pos[1], k, p);
    vec3_normalize(p, pos[1]);
}

static void constellation_compute_best_cap(constellation_t *con)
{
    int seed = -1, opposite_star = -1;
    double v[3], vv[3];
    double cap2[4];
    double max_d = -1;
    int i;

    // Start with the cap around the mean star direction.
    vec3_copy(con->pvo[0], con->lines.cap);
    con->lines.cap[3] = 1.0;
    for (i = 0; i < con->lines.nb_stars; i++) {
        if (!con->lines.stars[i]) continue;
        cap_extends(con->lines.cap, con->lines.stars_pos[i]);
        seed = i;
    }
    // Anchor the alternate cap on the last available endpoint and its
    // opposite. A fixed seed keeps the label stable as the sky moves.
    if (seed == -1) return;
    vec3_sub(con->lines.cap, con->lines.stars_pos[seed], v);
    if (vec3_norm2(v) < 1e-24) return;
    vec3_normalize(v, v);
    for (i = 0; i < con->lines.nb_stars; i++) {
        if (!con->lines.stars[i]) continue;
        vec3_sub(con->lines.stars_pos[i], con->lines.cap, vv);
        const double d = vec3_dot(v, vv);
        if (d > max_d) {
            opposite_star = i;
            max_d = d;
        }
    }
    if (opposite_star == -1) return;
    vec3_copy(con->lines.stars_pos[seed], v);
    vec3_add(con->lines.stars_pos[opposite_star], v, v);
    if (vec3_norm2(v) < 1e-24) return;
    vec3_normalize(v, cap2);
    cap2[3] = 1.0;
    for (i = 0; i < con->lines.nb_stars; i++) {
        if (!con->lines.stars[i]) continue;
        cap_extends(cap2, con->lines.stars_pos[i]);
    }
    // If cap2 is better than the base cap, use it instead
    if (cap2[3] > con->lines.cap[3])
        vec4_copy(cap2, con->lines.cap);
    assert(vec3_norm2(con->lines.cap) > 0);
}

/*
 * Load the stars and compute the line figure.
 * Return 0 if we are ready to render.
 */
static int constellation_update(constellation_t *con, const observer_t *obs)
{
    // The position of a constellation is its middle point.
    double pvo[2][4], pos[4] = {0, 0, 0, 0};
    int i;
    if (con->error) return -1;

    if (con->first_update_complete &&
            fabs(obs->tt - con->last_update) < 365.0) {
        // Constellation shape change cannot be seen over the course of
        // one year
        return 0;
    }
    if (!con->first_update_complete) constellation_create_stars(con);

    if (con->lines.nb_stars > 0) {
        for (i = 0; i < con->lines.nb_stars; i++) {
            if (!con->lines.stars[i]) continue;
            obj_get_pvo(con->lines.stars[i], obs, pvo);
            vec3_normalize(pvo[0], con->lines.stars_pos[i]);
            vec3_add(pos, con->lines.stars_pos[i], pos);
        }
        if (!vec3_norm2(pos)) {
            // We couldn't load any star, so we won't be able to determine
            // a proper direction, just give up with this constellation..
            LOG_E("Could not load constellation %s.", con->info.iau);
            con->error = true;
            return -1;
        }
        vec3_normalize(pos, pos);
        vec3_copy(pos, con->pvo[0]);

        constellation_compute_best_cap(con);

        if (con->lines.cap[3] >= 1) {
            // Lines for this constellation have no proper segments, it's
            // probably a single star constellation, in this case we use a
            // default cap radius of 1 deg
            con->lines.cap[3] = cos(1. * DD2R);
        }
    }

    if (!con->lines.nb_stars) {
        con->error = true;
        return -1;
    }

    // Use the new cap center as constellation position
    vec3_copy(con->lines.cap, con->pvo[0]);
    con->pvo[0][3] = 0; // At infinity.
    vec4_set(con->pvo[1], 0, 0, 0, 0);
    con->radius = acos(con->lines.cap[3]);
    assert(con->radius > 0);

    con->last_update = obs->tt;
    con->first_update_complete = true;
    assert(vec3_norm2(con->lines.cap) > 0);
    return 0;
}

// ERFA eraEpb2jd(1875) and eraPnm06a, row-major rotation.
static const double ICRF_TO_B1875[3][3] = {
        {0.999535020565168, 0.027962538774844, 0.012158909862936},
        {-0.027962067406873, 0.999608963139696, -0.000208799220464},
        {-0.012159993837296, -0.000131286124061, 0.999926055923052},
    };

static int render_lines(constellation_t *con, const painter_t *_painter)
{
    painter_t painter = *_painter;
    int i;
    double (*lines)[4];
    double lines_color[4];
    double mag[2], radius[2], visible;
    const observer_t *obs = painter.obs;
    const constellations_t *cons = (const constellations_t*)con->obj.parent;

    assert(con->first_update_complete);

    visible = cons->lines_visible.value * con->visible.value;
    if (painter.color[3] == 0.0 || visible == 0.0) return 0;
    assert(vec3_norm2(con->lines.cap) > 0);
    if (painter_is_cap_clipped(&painter, FRAME_ICRF, con->lines.cap))
        return 0;

    vec4_set(lines_color, VEC3_SPLIT(cons->guide_color), LINE_OPACITY);
    vec4_emul(lines_color, painter.color, painter.color);

    lines = calloc(con->lines.nb_stars, sizeof(*lines));
    for (i = 0; i < con->lines.nb_stars; i++) {
        if (!con->lines.stars[i]) continue;
        vec3_copy(con->lines.stars_pos[i], lines[i]);
        lines[i][3] = 0; // To infinity.
    }

    for (i = 0; i < con->lines.nb_stars; i += 2) {
        if (!con->lines.stars[i + 0] || !con->lines.stars[i + 1]) continue;
        obj_get_info(con->lines.stars[i + 0], obs, INFO_VMAG, &mag[0]);
        obj_get_info(con->lines.stars[i + 1], obs, INFO_VMAG, &mag[1]);
        core_get_point_for_mag(mag[0], &radius[0], NULL);
        core_get_point_for_mag(mag[1], &radius[1], NULL);
        radius[0] = core_get_apparent_angle_for_point(painter.proj, radius[0]);
        radius[1] = core_get_apparent_angle_for_point(painter.proj, radius[1]);
        // Add some space, using ad-hoc formula.
        line_truncate(&lines[i], radius[0] * 1.0 + 0.2 * DD2R,
                                 radius[1] * 1.0 + 0.2 * DD2R);
        if (cons->lines_animation)
            line_animation_effect(&lines[i], visible * 2);
    }

    for (i = 0; i < con->lines.nb_stars; i += 2) {
        if (!con->lines.stars[i + 0] || !con->lines.stars[i + 1]) continue;
        paint_line(&painter, FRAME_ICRF, lines + i);
    }

    free(lines);

    return 0;
}

// Trace a meridian from the north pole. Every crossing of this
// constellation's B1875 parallels toggles membership. Half-open RA
// intervals count a shared vertex once, including the 24 h wrap.
static bool contains_direction(const constellation_infos_t *info, double ra, double dec)
{
    bool inside = strcasecmp(info->iau, "UMi") == 0;
    for (int i = 0; i < info->nb_parallels; i++) {
        if (info->parallels[i].dec <= dec) continue;
        const double start = info->parallels[i].start, end = info->parallels[i].end;
        if (start < end ? (ra >= start && ra < end) : (ra >= start || ra < end))
            inside = !inside;
    }
    return inside;
}

static bool constellation_is_pointed(const constellation_t *con)
{
    const double (*samples)[2] = ((const constellations_t*)con->obj.parent)->samples;
    for (int i = 0; i < 4; i++) {
        if (contains_direction(&con->info, samples[i][0], samples[i][1])) return true;
    }
    return false;
}

// Use the same small screen footprint for every figure in the frame.
static void sample_center(constellations_t *cons, const painter_t *painter)
{
    const projection_t *proj = painter->proj;
    for (int i = 0; i < 4; i++) {
        double p[4] = {proj->window_size[0] / 2 + (i % 2 ? 5 : -5),
                       proj->window_size[1] / 2 + (i / 2 ? 5 : -5) + core->y_offset};
        unproject(proj, p, p);
        vec3_normalize(p, p);
        convert_frame(painter->obs, FRAME_VIEW, FRAME_ICRF, true, p, p);
        double b1875[3];
        eraRxp(ICRF_TO_B1875, p, b1875);
        vec3_to_sphe(b1875, &cons->samples[i][0], &cons->samples[i][1]);
        cons->samples[i][0] = eraAnp(cons->samples[i][0]);
    }
}

// Extra tests to avoid rendering too many labels.
static bool should_render_label(
        const constellation_t *con, int label_len,
        const painter_t *painter)
{
    const constellations_t *cons = (constellations_t*)con->obj.parent;
    double label_pixel_length, pixel_angular_resolution;
    double win_pos[2], p[3], label_cap[4];


    if (constellation_is_pointed(con))
        return true;

    // Don't render the label if its center is not visible.
    if (painter_is_point_clipped_fast(
                painter, FRAME_ICRF, con->lines.cap, true)) {
        return false;
    }

    // Estimate the label bounding cap.  Only render the label if it fits
    // entirely into the line bounding cap.
    // Add an exception for constellation with a single point line: in
    // that case always render the label (see Kamilaroi sky culture).
    if (con->lines.cap[3] == 1) return true;
    painter_project(painter, FRAME_ICRF, con->lines.cap, true, false, win_pos);
    win_pos[0] += 1;
    painter_unproject(painter, FRAME_ICRF, win_pos, p);
    pixel_angular_resolution = acos(vec3_dot(con->lines.cap, p));
    label_pixel_length = 0.5 * FONT_SIZE_BASE * 1.4 * label_len;
    vec3_copy(con->lines.cap, label_cap);
    label_cap[3] = cos(label_pixel_length / 2 * pixel_angular_resolution);

    if (!cap_contains_cap(con->lines.cap, label_cap))
        return false;

    return true;
}

static int render_label(constellation_t *con, const painter_t *painter_)
{
    painter_t painter = *painter_;
    char label[256];
    constellations_t *cons = (constellations_t*)con->obj.parent;
    int max_label_len;

    assert(con->first_update_complete);
    painter.color[3] *= cons->labels_visible.value * con->visible.value;
    if (painter.color[3] == 0.0) return 0;
    assert(vec3_norm2(con->lines.cap) > 0);
    if (painter_is_cap_clipped(&painter, FRAME_ICRF, con->lines.cap))
        return 0;

    snprintf(label, sizeof(label), "%s", sys_translate("skyculture", con->info.name));
    max_label_len = u8_split_line(label, sizeof(label), label, 15);

    if (!should_render_label(con, max_label_len, &painter))
        return 0;

    vec3_copy(cons->guide_color, painter.color);
    painter.color[3] *= LABEL_OPACITY;

    labels_add_3d(label, FRAME_ICRF,
                  con->lines.cap, true, 0, FONT_SIZE_BASE,
                  painter.color, 0, ALIGN_CENTER | ALIGN_MIDDLE,
                  TEXT_UPPERCASE | TEXT_SPACED |
                  TEXT_MULTILINES,
                  0, &con->obj);

    return 0;
}

static int constellation_render(obj_t *obj, const painter_t *_painter)
{
    constellation_t *con = (constellation_t*)obj;
    painter_t painter = *_painter;
    const constellations_t *cons = (const constellations_t*)con->obj.parent;
    assert(cons);

    if (constellation_update(con, painter.obs))
        return 0;
    if (con->error)
        return 0;

    assert(con->first_update_complete);

    // Early exit if nothing should be rendered.
    if (cons->lines_visible.value == 0.0
            && cons->labels_visible.value == 0.0)
        return 0;

    con->visible.target = constellation_is_pointed(con);
    if (con->visible.value == 0.0) return 0;

    render_lines(con, &painter);
    render_label(con, &painter);

    return 0;
}

static void constellation_del(obj_t *obj)
{
    int i;
    constellation_t *con = (constellation_t*)obj;
    for (i = 0; i < con->lines.nb_stars; i++) {
        obj_release(con->lines.stars[i]);
    }
    free(con->lines.stars);
    free(con->lines.stars_pos);
}

static void constellation_get_designations(
    const obj_t *obj, void *user,
    int (*f)(const obj_t *obj, void *user, const char *cat, const char *str))
{
    const constellation_t *cst = (const constellation_t*)obj;
    f(obj, user, "CON", cst->info.iau);
    f(obj, user, "NAME", cst->info.name);
}

static int constellations_init(obj_t *obj, json_value *args)
{
    constellations_t *conss = (void*)obj;
    conss->lines_animation = true;
    fader_init(&conss->lines_visible, false);
    fader_init(&conss->labels_visible, false);
    return 0;
}

static int constellations_update(obj_t *obj, double dt)
{
    constellation_t *con;
    constellations_t *cons = (constellations_t*)obj;

    fader_update(&cons->lines_visible, dt);
    fader_update(&cons->labels_visible, dt);

    // Skip update if not visible.
    if (cons->lines_visible.value == 0.0 &&
        cons->labels_visible.value == 0.0) return 0;

    MODULE_ITER(obj, con, "constellation") {
        fader_update(&con->visible, dt);
    }
    return 0;
}

static int constellations_render(obj_t *obj, const painter_t *painter)
{
    constellations_t *cons = (constellations_t*)obj;
    constellation_t *con;
    if (cons->lines_visible.value == 0.0 &&
        cons->labels_visible.value == 0.0) return 0;

    sample_center(cons, painter);
    MODULE_ITER(obj, con, "constellation") {
        obj_render((obj_t*)con, painter);
    }
    return 0;
}

static obj_klass_t constellation_klass = {
    .id             = "constellation",
    .size           = sizeof(constellation_t),
    .init           = constellation_init,
    .get_info       = constellation_get_info,
    .render         = constellation_render,
    .del            = constellation_del,
    .get_designations = constellation_get_designations,
    .attributes = (attribute_t[]) {{}},
};
OBJ_REGISTER(constellation_klass)

static obj_klass_t constellations_klass = {
    .id = "constellations",
    .size = sizeof(constellations_t),
    .flags = OBJ_EXPOSE_CHILD | OBJ_MODULE | OBJ_LISTABLE,
    .init = constellations_init,
    .update = constellations_update,
    .render = constellations_render,
    .render_order = 25,
    .attributes = (attribute_t[]) {
        PROPERTY(lines_visible, TYPE_BOOL,
                 MEMBER(constellations_t, lines_visible.target)),
        PROPERTY(labels_visible, TYPE_BOOL,
                 MEMBER(constellations_t, labels_visible.target)),
        PROPERTY(guide_color, TYPE_V3, MEMBER(constellations_t, guide_color)),
        PROPERTY(lines_animation, TYPE_BOOL,
                 MEMBER(constellations_t, lines_animation)),
        {}
    },
};
OBJ_REGISTER(constellations_klass);
