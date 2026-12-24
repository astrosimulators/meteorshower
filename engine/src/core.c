/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// Modified for atmospheric pressure, rendering and bounded camera navigation.

#include "swe.h"
#include "visibility.h"
#include "algos/utctt.h"
#include "navigation.h"
#include "prototype.h"
#include "render.h"
#include "skybrightness.h"
#include "algos/extinction.h"

core_t *core;   // The global core object.

#define exp10(x) exp((x) * log(10.))

static json_value *core_fn_fov(obj_t *obj, const attribute_t *attr,
                               const json_value *args)
{
    if (args) {
        double fov = core->fov;
        args_get(args, TYPE_ANGLE, &fov);
        core_zoomto(fov, 0);
    }
    return args_value_new(TYPE_ANGLE, core->fov);
}

EMSCRIPTEN_KEEPALIVE
obj_t *core_get_module(const char *id)
{
    return strcmp(id, "core") == 0 ? &core->obj : module_get_child(&core->obj, id);
}

static int modules_sort_cmp(void *a, void *b)
{
    obj_t *at, *bt;
    at = a;
    bt = b;
    return cmp(module_get_render_order(at), module_get_render_order(bt));
}

bool core_is_point_occulted(const double pos[3], bool at_inf,
                            const observer_t *obs, const obj_t *ignore)
{
    obj_t *module;
    DL_FOREACH(core->obj.children, module) {
        if (!module->klass->is_point_occulted) continue;
        if (module->klass->is_point_occulted(module, pos, at_inf, obs, ignore))
            return true;
    }
    return false;
}

/*
 * Function: core_get_proj
 * Get the core current view projection
 *
 * Parameters:
 *   proj   - Pointer to a projection_t instance that get initialized.
 */
void core_get_proj(projection_t *proj)
{
    projection_init(proj, core->fov, core->win_size[0], core->win_size[1]);
}

// Set the default init values.
static void core_set_default(void)
{
    observer_t *obs = core->observer;

    // Reset to Taipei.
    obj_set_attr(&obs->obj, "latitude", 25.066667 * DD2R);
    obj_set_attr(&obs->obj, "longitude", 121.516667 * DD2R);
    obj_set_attr(&obs->obj, "elevation", 0.0);
    obs->tt = utc2tt(unix_to_mjd(sys_get_unix_time()));

    obs->pressure = pressure_at_elevation(obs->hm);
    fader_init(&core->refraction, true);

    core->fov = 50 * DD2R;
    core->min_fov = CORE_MIN_FOV;
    core->max_fov = 185 * DD2R;
    core->clock = sys_get_unix_time();

    // Adjust those values to make the sky look good.
    core->star_linear_scale = 0.8;
    core->star_scale_screen_factor = 0.5;
    core->star_relative_scale = 1.1;
    core->bortle_index = 3;

    core->max_point_radius = 50.0;
    core->min_point_radius = 0.6;
    core->skip_point_radius = 0.25;
    core->exposure_scale = 2;
    core->tonemapper_p = 2.2;     // Setup using atmosphere as reference

    tonemapper_update(&core->tonemapper, core->tonemapper_p, 1, 1, 5000);

    core->telescope_auto = true;
    core->mount_frame = FRAME_OBSERVED;

    observer_update(core->observer, false);
}

EMSCRIPTEN_KEEPALIVE
void core_init(double win_w, double win_h, double pixel_scale)
{
    obj_klass_t *module;
    obj_t *m;

    // Why do we even need those attributes?
    assert(!isnan(win_w) && !isnan(win_h) && !isnan(pixel_scale));

    if (core) {
        // Already initialized.
        core_set_default();
        return;
    }

    core = (core_t*)obj_create("core", NULL);
    core->obj.id = "core";
    core->win_size[0] = win_w;
    core->win_size[1] = win_h;
    core->win_pixels_scale = pixel_scale;
    core->display_limit_mag = 99;

    core->observer = (observer_t*)obj_create("observer", NULL);
    core->observer->obj.id = "observer";

    for (module = obj_get_all_klasses(); module; module = module->next) {
        if (!(module->flags & OBJ_MODULE)) continue;
        m = module_add_new(&core->obj, module->id, NULL);
        m->id = module->id;
    }
    DL_SORT(core->obj.children, modules_sort_cmp);


    core_set_default();
}

/*
 * Get a projection scaling factor in the Y direction.
 */
static double proj_get_scaling_y(const projection_t *proj)
{
    return 1 / fabs(proj->mat[1][1]);
}

// Smoothly update the observer pressure for refraction effect.
static void update_refraction(double dt, bool on)
{
    observer_t *obs = core->observer;
    core->refraction.target = on;
    fader_update(&core->refraction, dt);
    obs->pressure = pressure_at_elevation(obs->hm) * core->refraction.value;
}

EMSCRIPTEN_KEEPALIVE
int core_update(void)
{
    bool atm_visible;
    double now, dt;
    int r;
    obj_t *atm, *module;

    now = sys_get_unix_time();
    dt = now - core->clock;
    dt = fmax(dt, 0.001); // Prevent bug in case the clock goes backward.
    core->clock = now;

    atm = core_get_module("atmosphere");
    assert(atm);
    obj_get_attr(atm, "visible", &atm_visible);
    update_refraction(dt, atm_visible);
    observer_update(core->observer, true);
    // Update telescope according to the fov.
    if (core->telescope_auto)
        telescope_auto(&core->telescope, core->fov);

    // Settle the previous complete field before submitting new samples.
    const double peak = field_settle(&core->field, core->tonemapper.lwmax, dt);
    tonemapper_update(&core->tonemapper, core->tonemapper_p, -1,
                      core->exposure_scale, peak);

    // Adjust star linear scale in function of screen pixel size
    // It ranges from 0.7 for a small screen to 1.5 for large screens
    double screen_s = fmin(core->win_size[0], core->win_size[1]);
    double fact = screen_s / 600;
    core->star_scale_screen_factor = fmin(fmax(0.7, fact), 1.5);

    // Defined in navigation.c
    core_update_observer(dt);

    DL_SORT(core->obj.children, modules_sort_cmp);
    DL_FOREACH(core->obj.children, module) {
        if (module->klass->update) {
            r = module->klass->update(module, dt);
            if (r < 0) LOG_E("Error updating module '%s'", module->id);
        }
    }

    return 0;
}

// Test whether the landscape hides the view below the horizon.
static bool is_below_horizon_hidden(void)
{
    bool visible;
    obj_get_attr(core_get_module("landscapes"), "visible", &visible);
    return visible;
}

// Get point for mag without any radius lower limit.
static void core_get_point_for_mag_(
        double mag, double linear_scale, double *radius, double *luminance)
{
    double ld;
    // Compute apparent luminance, i.e. the luminance percieved by the eye
    // when looking in the telescope eyepiece.
    double lum_apparent = core_mag_to_lum_apparent(mag, 0);
    // Apply eye adaptation.
    ld = tonemapper_map(&core->tonemapper, lum_apparent);
    if (ld < 0) ld = 0; // Prevent math error.
    // Compute r, using both manual adjustement factors.
    *radius = linear_scale * core->star_scale_screen_factor
        * pow(ld, core->star_relative_scale / 2.0);
    if (luminance) *luminance = clamp(ld, 0, 1);
}

static double point_scale(void)
{
    // Generic markers, extended bodies and their label thresholds.
    return core->star_linear_scale + (3.0 - core->bortle_index) / 11.0;
}

/*
 * Function: get_display_point
 * Compute a point radius and luminosity from a observed magnitude.
 *
 * The function is almost linear, but when the points get too small,
 * I make the curve go to zero faster, so that the bright stars get a
 * higher contrast.  Also for very small points, we use a minimum radius
 * and instead lower the luminance.
 *
 * Parameters:
 *   mag       - The observed magnitude.
 *   radius    - Output radius in window pixels.
 *   luminance - Output luminance from 0 to 1, gamma corrected.  Ignored if
 *               set to NULL.
 */
static bool limit_display_point(double r, double ld, double *radius, double *luminance)
{
    double r_min = core->min_point_radius;
    const double r_skip = core->skip_point_radius;

    // Fix aliasing on low res screen
    if (r_min * core->win_pixels_scale < 1.0)
        r_min = 1.0;

    // If the radius is really too small, we don't render the star.
    if (r < r_skip) {
        *radius = 0;
        if (luminance) *luminance = 0;
        return false;
    }

    // If the radius is too small, we adjust the luminance.
    if (r > 0 && r < r_min) {
        ld *= pow((r - r_skip) / (r_min - r_skip), 2);
        r = r_min;
    }

    ld = pow(ld, 1 / 2.2); // Gama correction.
    // Saturate radius after a certain point.
    // XXX: make it smooth.
    r = fmin(r, core->max_point_radius);
    *radius = r;
    if (luminance) *luminance = clamp(ld, 0, 1);
    return true;
}

static bool get_display_point(double mag, double scale, double *radius, double *luminance)
{
    double r, ld;
    core_get_point_for_mag_(mag, scale, &r, &ld);
    return limit_display_point(r, ld, radius, luminance);
}

bool core_get_point_for_mag(double mag, double *radius, double *luminance)
{
    return get_display_point(mag, point_scale(), radius, luminance);
}

double core_point_response(double received_mag, const double observed[3],
                           double speed2, double *chroma, double *gain)
{
    // Reference the display exposure to one clear zenith column. The
    // catalog ceiling and zoom-dependent fade are applied after this.
    const double threshold = prototype_stellar_threshold_ratio(observed);
    if (gain) *gain = 1.0 / threshold;
    if (chroma) {
        const double lux = core_mag_to_illuminance(received_mag);
        *chroma = skycolor_point(lux, threshold, speed2);
    }
    return received_mag - SKY_REFERENCE_MAG + 2.5 * log10(threshold);
}

double core_stellar_display_mag(double received_mag, const double observed[3],
                                double speed2, double *chroma)
{
    return core_point_response(received_mag, observed, speed2, chroma, NULL);
}

double core_stellar_signal(double display_mag)
{
    // Compress highlights smoothly above -3 without clipping bright fireballs
    // to the same radius. Glare and scattered light use the original flux.
    const double shoulder = 7.0;
    if (display_mag < -3.0)
        display_mag = -3.0 - shoulder * log1p((-3.0 - display_mag) / shoulder);
    // Give bright points a little more headroom without lifting the faint
    // sky. log1p(k*x)/k retains the same slope at zero for any knee k.
    const double knee = 0.76;
    const double input = core->tonemapper.p * core_mag_to_lum_apparent(display_mag, 0);
    return log1p(knee * input) / knee;
}

double core_stellar_radius(double mag)
{
    return core_stellar_tone_radius(mag, core_stellar_signal(mag));
}

uint64_t core_stellar_revision(void)
{
    // Match the inputs to the core's stellar tone mapping.
    // Scintillation and meteor flashes are still applied on every frame.
    const double state[] = {
        core->display_limit_mag, core->tonemapper.p, core->tonemapper.lwmax,
        core->tonemapper.exposure, core->telescope.light_grasp,
        core->star_linear_scale, core->star_scale_screen_factor,
        core->win_pixels_scale, core->min_point_radius, core->max_point_radius,
        core->skip_point_radius,
    };
    static double previous[ARRAY_SIZE(state)];
    static uint64_t revision;
    if (!revision || memcmp(previous, state, sizeof(state))) {
        memcpy(previous, state, sizeof(state));
        revision++;
    }
    return revision;
}

// Build a small, static table for the overlay. Index it by the exact
// display offset already sampled for points. The point fit is monotone,
// so no second background map or per-frame threshold fit is necessary.
// The other axis is the log of the angular Gaussian width in radians.
EMSCRIPTEN_KEEPALIVE
double prototype_target_contrast(float *out, int columns, int rows,
                               double mag_step, double sigma_min, double octaves)
{
    const double dark = SKY_DARK_REFERENCE;
    const double reference = visibility_point_source_threshold(dark);
    for (int x = 0; x < columns; ++x) {
        const double target = reference * pow(10, 0.4 * x * mag_step);
        double lo = dark, hi = 1e6;
        for (int i = 0; i < 32; ++i) {
            const double mid = sqrt(lo * hi);
            if (visibility_point_source_threshold(mid) < target) lo = mid;
            else hi = mid;
        }
        for (int y = 0; y < rows; ++y) {
            const double sigma = y ? sigma_min * exp2((y - 1) * octaves) : 0;
            const double area = 2 * M_PI * sigma * sigma;
            const double base = visibility_target_threshold(dark, area);
            const double local = visibility_target_threshold(lo, area);
            // Small reversals occur where the empirical q fits join.
            // Keep the exact fit in skybrightness and constrain only the
            // display table. More glare or spreading cannot restore contrast.
            const int index = y * columns + x;
            double gain = fmin(1.0, base / local);
            if (x) gain = fmin(gain, out[index - 1]);
            if (y) gain = fmin(gain, out[index - columns]);
            out[index] = gain;
        }
    }
    // The map offset at zero penalty anchors the table's first column.
    return -SKY_REFERENCE_MAG;
}

// Display detectability before the raster floor, gamma and opacity packing.
// Sample this same response for trails and the in-view rate integral.
static double stellar_visibility(double mag, double log_signal, double *projected)
{
    const double limit = fmin(core->display_limit_mag, 6.5);
    const double contrast = 1.0 - smoothstep(limit - 0.25, limit + 0.25, mag);
    if (!(contrast > 0.0 && log_signal > 0.0)) {
        *projected = 0.0;
        return 0.0;
    }

    const tonemapper_t *tone = &core->tonemapper;
    // Cache the exposure shared by catalog stars and transient heads.
    static float previous_p, previous_lwmax;
    static double denominator;
    if (previous_p != tone->p || previous_lwmax != tone->lwmax || !denominator) {
        previous_p = tone->p;
        previous_lwmax = tone->lwmax;
        denominator = log1p(tone->p * tone->lwmax);
    }
    const double signal = log_signal / denominator * tone->exposure;
    // Zoom already changes the signal via Stellarium's telescope gain.
    // A short screen resolves fewer faint points. Cap the detection scale
    // at unity so display enlargement alone cannot reveal fainter stars.
    const double scale = 1.48 * core->star_linear_scale * core->star_scale_screen_factor;
    *projected = scale * scale * signal;
    const double sample_area = fmin(signal, *projected);
    const double skip = core->skip_point_radius;
    const double minimum = core->min_point_radius;
    // Fade before enforcing the raster floor, once for the stricter limit.
    const double sampling = smoothstep(skip * skip, minimum * minimum, sample_area);
    return fmin(contrast, sampling);
}

EMSCRIPTEN_KEEPALIVE
void prototype_visibility_curve(float *out, int count, double start, double step)
{
    for (int i = 0; i < count; i++) {
        const double mag = start + i * step;
        double projected;
        out[i] = stellar_visibility(mag, core_stellar_signal(mag), &projected);
    }
}

double core_stellar_tone_radius(double mag, double log_signal)
{
    double projected;
    const double visibility = stellar_visibility(mag, log_signal, &projected);
    const double area = projected * visibility;
    // On the reference sky a neutral point this small adds less than
    // half an 8-bit step at its peak. Cull below that display floor.
    const double min_radius_px = 1.0 / 16.0;
    const double scale = core->win_pixels_scale;
    if (area * scale * scale < min_radius_px * min_radius_px) return 0;
    return fmin(sqrt(area), core->max_point_radius);
}

/*
 * Function: compute_vmag_for_radius
 * Compute the vmag for a given screen radius.
 *
 * Parameters:
 *   target_r   - Radius in windows pixel unit.
 *
 * Return:
 *   A vmag such as core_get_point_for_vmag_ returns the target radius.
 */
static double compute_vmag_for_radius(double target_r)
{
    // Compute by dichotomy.
    const int max_iter = 32;
    double m = 0.0, m1 = -192.0, m2 = 64.0;
    double r;
    const double delta = 0.001;
    int i;

    /*
     * If the lowest magnitude is already too high for the target, then
     * just return it, since the dichotomy algo will fail anyway.  It would be
     * nice to use a better algo to avoid that at some point.
     */
    const double scale = point_scale();
    core_get_point_for_mag_(m1, scale, &r, NULL);
    if (r < target_r) return m1;

    for (i = 0; i < max_iter; i++) {
        m = (m1 + m2) / 2;
        core_get_point_for_mag_(m, scale, &r, NULL);
        if (fabs(r - target_r) < delta) return m;
        *(r > target_r ? &m1 : &m2) = m;
    }
    if (i >= max_iter) {
        LOG_D("Too many iterations! target_r: %f, mag:%f -> r:%f",
              target_r, m, r);
    }
    return m;
}

#ifdef __EMSCRIPTEN__
static bool profile_sky_render;

EMSCRIPTEN_KEEPALIVE
void prototype_profile_sky_render(bool enabled)
{
    profile_sky_render = enabled;
}
#endif

EMSCRIPTEN_KEEPALIVE
int core_render(double win_w, double win_h, double pixel_scale)
{
    obj_t *module;
    projection_t proj;
    double max_vmag;

    // Used to make sure some values are not touched during render.
    struct {
        observer_t obs;
        double fov;
    } bck = {
        .obs = *core->observer,
        .fov = core->fov,
    };
    (void)bck;

    core->win_size[0] = win_w;
    core->win_size[1] = win_h;
    core->win_pixels_scale = pixel_scale;
    core_get_proj(&proj);

    observer_update(core->observer, true);
    max_vmag = compute_vmag_for_radius(core->skip_point_radius);

    if (!core->rend)
        core->rend = render_create();
    labels_reset();

    painter_t painter = {
        .rend = core->rend,
        .obs = core->observer,
        // Match the canvas backing store at fractional pixel ratios.
        .fb_size = {round(win_w * pixel_scale), round(win_h * pixel_scale)},
        .pixel_scale = pixel_scale,
        .proj = &proj,
        .stars_limit_mag = max_vmag,
        .hard_limit_mag = core->display_limit_mag,
        .points_halo = 7.0,
        .color = {1.0, 1.0, 1.0, 1.0},
        .flags = (is_below_horizon_hidden() ? PAINTER_HIDE_BELOW_HORIZON : 0),
    };
    painter_update_clip_info(&painter);
    paint_prepare(&painter);
    prototype_prepare_atmosphere(painter.obs);

#ifdef __EMSCRIPTEN__
    double layer_ms[5] = {0};
    const char *layers[] = {"stars", "planets", "landscapes", "atmosphere", "milkyway"};
#endif
    DL_FOREACH(core->obj.children, module) {
#ifdef __EMSCRIPTEN__
        if (profile_sky_render && module->id) {
            int layer;
            for (layer = 0; layer < ARRAY_SIZE(layers); layer++) {
                if (!strcmp(module->id, layers[layer])) break;
            }
            if (layer < ARRAY_SIZE(layers)) {
                const double start = emscripten_get_now();
                obj_render(module, &painter);
                layer_ms[layer] = emscripten_get_now() - start;
                continue;
            }
        }
#endif
        obj_render(module, &painter);
    }

    // Flush all rendering pipeline
#ifdef __EMSCRIPTEN__
    const double flush_start = profile_sky_render ? emscripten_get_now() : 0;
#endif
    paint_finish(&painter);
#ifdef __EMSCRIPTEN__
    if (profile_sky_render) {
        const double flush_ms = emscripten_get_now() - flush_start;
        EM_ASM({
            Module.frameProfiler.sky($0, $1, $2, $3, $4, $5);
        }, flush_ms, layer_ms[0], layer_ms[1], layer_ms[2], layer_ms[3], layer_ms[4]);
    }
#endif

    assert(bck.obs.tt == core->observer->tt);
    assert(bck.obs.yaw == core->observer->yaw);
    assert(bck.obs.pitch == core->observer->pitch);
    assert(bck.fov == core->fov);

    return 0;
}

EMSCRIPTEN_KEEPALIVE
void core_on_mouse(int id, int state, double x, double y, int buttons)
{
    obj_t *module;
    int r;
    DL_FOREACH(core->obj.children, module) {
        if (!module->klass->on_mouse) continue;
        r = module->klass->on_mouse(module, id, state, x, y, buttons);
        if (r == 0) return;
    }
}

EMSCRIPTEN_KEEPALIVE
void core_on_key(int key, int action)
{
    if (key >= 0 && key < ARRAY_SIZE(core->inputs.keys))
        core->inputs.keys[key] = (action != KEY_ACTION_UP);
}

EMSCRIPTEN_KEEPALIVE
void core_on_zoom(double k, double x, double y)
{
    obj_t *module;
    DL_FOREACH(core->obj.children, module) {
        if (module->klass->on_zoom) {
            if (module->klass->on_zoom(module, k, x, y) == 0)
                return;
        };
    }
}

double core_mag_to_illuminance(double vmag)
{
    // V-band illuminance zero point (Crumey 2014), also used for meteors.
    return SKY_V_ZERO_LUX * exp10(-0.4 * vmag);
}

double core_illuminance_to_lum_apparent(double illum, double surf)
{
    const telescope_t *tel = &core->telescope;
    /*
     * Apply optic from telescope light grasp (Gl).
     *
     * E' = E * Gl
     */
    illum *= tel->light_grasp;

    // Scale the object apparent area to transform it into apparent
    // area in the eyepiece.
    surf *= tel->magnification * tel->magnification;

    // Assumes point objects (unresolved stars) has a radius of 2.5 arcmin,
    // roughly corresponding to human eye Point Spread Function.
    const double pr = 2.5 / 60 * DD2R;
    const double min_point_area = M_PI * pr * pr;

    surf = fmax(surf, min_point_area);

    /*
     * Compute luminance
     *
     * L = E / A   |  in sr, E in lux, L in cd/m²
     */
    return illum / surf;
}

double core_mag_to_lum_apparent(double mag, double surf)
{
    double illum = core_mag_to_illuminance(mag);
    return core_illuminance_to_lum_apparent(illum, surf);
}


/*
 * Function: core_get_apparent_angle_for_point
 * Get angular radius of a round object from its pixel radius on screen.
 *
 * For example this can be used after core_get_point_for_mag to estimate the
 * angular size a circle should have to exactly fit the object.
 *
 * Parameters:
 *   proj   - The projection used.
 *   r      - Radius on screen in window pixels.
 *
 * Return:
 *   Angular radius in radian.  This is the physical radius, not scaled by
 *   the fov.
 */
double core_get_apparent_angle_for_point(const projection_t *proj, double r)
{
    const double win_h = proj->window_size[1];
    const double scaling_y = proj_get_scaling_y(proj);
    return r * scaling_y / win_h * 2;
}

/*
 * Function: core_get_point_for_apparent_angle
 * Get the pixel radius of a circle with a given apparent angle
 *
 * This is the inverse of <core_get_apparent_angle_for_point>
 *
 * Parameters:
 *   proj   - The projection used.
 *   angle  - Apparent angle (rad).
 *
 * Return:
 *   Point radius in window pixel.
 */
double core_get_point_for_apparent_angle(const projection_t *proj,
                                         double angle)
{
    const double win_h = proj->window_size[1];
    const double scaling_y = proj_get_scaling_y(proj);
    return angle / scaling_y * win_h / 2;
}

EMSCRIPTEN_KEEPALIVE
void core_lookat(const double *pos, double duration)
{
    double az, al, now;
    typeof(core->target) *anim = &core->target;

    // Direct lookat.
    if (duration == 0.0) {
        vec3_to_sphe(pos, &core->observer->yaw, &core->observer->pitch);
        memset(anim, 0, sizeof(*anim));
        return;
    }

    now = sys_get_unix_time();
    quat_set_identity(anim->src_q);
    quat_rz(core->observer->yaw, anim->src_q, anim->src_q);
    quat_ry(-core->observer->pitch, anim->src_q, anim->src_q);

    vec3_to_sphe(pos, &az, &al);
    quat_set_identity(anim->dst_q);
    quat_rz(az, anim->dst_q, anim->dst_q);
    quat_ry(-al, anim->dst_q, anim->dst_q);

    anim->src_time = now;
    anim->dst_time = now + duration;
}

static void on_designation(const obj_t *obj, void *user, const char *dsgn)
{
    const char *query = USER_GET(user, 0);
    obj_t **result = USER_GET(user, 1);
    if (*result) return;
    if (strcasecmp(query, dsgn) == 0) {
        *result = obj_retain((obj_t*)obj);
    }
}

static int on_search(void *user, obj_t *obj)
{
    obj_t **result = USER_GET(user, 1);
    if (*result) return 1;
    obj_get_designations(obj, user, on_designation);
    return (*result) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE
obj_t *core_search(const char *query)
{
    obj_t *module, *ret = NULL;
    DL_FOREACH(core->obj.children, module) {
        module_list_objs(module, NAN, 0, NULL, USER_PASS((void*)query, &ret),
                         on_search);
    }
    return ret;
}

static obj_klass_t core_klass = {
    .id = "core",
    .size = sizeof(core_t),
    .flags = OBJ_EXPOSE_CHILD,
    .attributes = (attribute_t[]) {
        PROPERTY(observer, TYPE_OBJ, MEMBER(core_t, observer)),
        PROPERTY(fov, TYPE_ANGLE, .fn = core_fn_fov),
        PROPERTY(exposure_scale, TYPE_FLOAT, MEMBER(core_t, exposure_scale)),
        PROPERTY(star_linear_scale, TYPE_FLOAT,
                 MEMBER(core_t, star_linear_scale)),
        PROPERTY(star_relative_scale, TYPE_FLOAT,
                 MEMBER(core_t, star_relative_scale)),
        PROPERTY(bortle_index, TYPE_INT, MEMBER(core_t, bortle_index)),
        PROPERTY(tonemapper_p, TYPE_FLOAT, MEMBER(core_t, tonemapper_p)),
        PROPERTY(display_limit_mag, TYPE_FLOAT,
                 MEMBER(core_t, display_limit_mag)),
        PROPERTY(mount_frame, TYPE_ENUM, MEMBER(core_t, mount_frame)),
        PROPERTY(time_speed, TYPE_FLOAT, MEMBER(core_t, time_speed)),
        PROPERTY(y_offset, TYPE_FLOAT, MEMBER(core_t, y_offset)),
        {}
    }
};
OBJ_REGISTER(core_klass)

