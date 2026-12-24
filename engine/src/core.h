/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

// File: core.h

#include "frames.h"
#include "labels.h"
#include "projection.h"
#include "hips.h"
#include "observer.h"
#include "obj.h"
#include "module.h"
#include "telescope.h"
#include "tonemapper.h"

#include "utils/fader.h"

#define CORE_MIN_FOV (1./3600 * DD2R)

typedef struct core core_t;

extern core_t *core;    // Global core object.

/******* Section: Core ****************************************************/

/* Type: core_t
 * Contains all the modules and global state of the program.
 */
struct core
{
    obj_t           obj;
    observer_t      *observer;
    double          fov;
    double          min_fov, max_fov; // Viewer bounds in radians.

    // Two parameters to manually adjust the size of the stars.
    double          star_linear_scale;
    double          star_scale_screen_factor;
    double          star_relative_scale;

    // Bortle index, see https://en.wikipedia.org/wiki/Bortle_scale
    int             bortle_index;

    // Objects fainter than this magnitude won't be displayed, independently
    // of zoom/exposure levels. Set to e.g. 99 to practically disable.
    double          display_limit_mag;

    tonemapper_t    tonemapper;
    field_meter_t   field;
    double          tonemapper_p;
    double          max_point_radius; // Max radius in pixel.
    double          min_point_radius;
    double          skip_point_radius;

    telescope_t     telescope;
    bool            telescope_auto; // Auto adjust telescope.
    double          exposure_scale;

    double          y_offset; // Rendering view Y offset (in windows unit).

    renderer_t      *rend;
    double          win_size[2];
    double          win_pixels_scale;

    double          clock; // Real time clock (sec, unix time).
    struct {
        struct {
            int    id; // Backend id (for example used in js).
            double pos[2];
            bool   down[2];
        } touches[2];
        bool        keys[512]; // Table of all key state.
    } inputs;

    struct {
        double      src_q[4]; // Initial pos quaternion.
        double      dst_q[4]; // Destination pos quaternion.
        double      src_time;   // In real clock time.
        double      dst_time;   // In real clock time.
    } target;

    struct {
        double      src_fov;  // Initial fov.
        double      dst_fov;  // Destination fov.
        double      src_time; // In real clock time.
        double      dst_time; // In real clock time.
    } fov_animation;

    double time_speed; // Time update speed factor: 0=stopped, 1=real time.

    fader_t refraction; // Toggle the observer refraction.

    // FRAME_OBSERVED for altaz mount.
    int mount_frame;
};

enum {
    KEY_ACTION_UP      = 0,
    KEY_ACTION_DOWN    = 1,
    KEY_ACTION_REPEAT  = 2,
};

// Key id, same as GLFW for convenience.
enum {
    KEY_ESCAPE      = 256,
    KEY_ENTER       = 257,
    KEY_TAB         = 258,
    KEY_BACKSPACE   = 259,
    KEY_DELETE      = 261,
    KEY_RIGHT       = 262,
    KEY_LEFT        = 263,
    KEY_DOWN        = 264,
    KEY_UP          = 265,
    KEY_PAGE_UP     = 266,
    KEY_PAGE_DOWN   = 267,
    KEY_HOME        = 268,
    KEY_END         = 269,
    KEY_SHIFT       = 340,
    KEY_CONTROL     = 341,
};

void core_init(double win_w, double win_h, double pixel_scale);


/*
 * Function: core_update
 * Update the core and all the modules
 */
int core_update(void);

int core_render(double win_w, double win_h, double pixel_scale);
// x and y in screen coordinates.
void core_on_mouse(int id, int state, double x, double y, int buttons);
void core_on_key(int key, int action);
void core_on_zoom(double zoom, double x, double y);

/*
 * Function: core_get_proj
 * Get the core current view projection
 *
 * Parameters:
 *   proj   - Pointer to a projection_t instance that get initialized.
 */
void core_get_proj(projection_t *proj);

/*
 * Function: core_get_module
 * Return a core module by name
 *
 * Parameter:
 *    id    - "core" or the identifier of a top-level module.
 *
 * Return a borrowed pointer, or NULL.
 */
obj_t *core_get_module(const char *id);

bool core_is_point_occulted(const double pos[3], bool at_inf,
                            const observer_t *obs, const obj_t *ignore);

/*
 * Function: core_get_point_for_mag
 * Compute a point radius and luminosity from a visual magnitude.
 *
 * Parameters:
 *   mag       - The visual magnitude.
 *   radius    - Output radius in window pixels.
 *   luminance - Output luminance from 0 to 1, gamma corrected.  Ignored if
 *               set to NULL.
 */
bool core_get_point_for_mag(double mag, double *radius, double *luminance);

/* From geometric direction to received V, then local display contrast.
 * Catalog stars may cache the log signal across adaptation changes. */
// Angular speed squared in rad²/s². Color and detection share one sky sample.
double core_point_response(double received_mag, const double observed[3],
                           double speed2, double *chroma, double *gain);
double core_stellar_display_mag(double received_mag, const double observed[3],
                                double speed2, double *chroma);
uint64_t core_stellar_revision(void);
double core_stellar_signal(double display_mag);
// Square root of the visible, tone-mapped signal in logical pixels.
// The GPU resolves this into pixel coverage and brightness together.
double core_stellar_radius(double display_mag);
double core_stellar_tone_radius(double display_mag, double log_signal);

/*
 * Function: core_mag_to_illuminance
 * Compute the illuminance for a given magnitude.
 *
 * This function is independent from the object surface area.
 *
 * Parameters:
 *   mag       - The visual magnitude integrated over the object's surface.
 *
 * Return:
 *   Object illuminance in lux (= lum/m² = cd.sr/m²)
 */
double core_mag_to_illuminance(double vmag);


/*
 * Function: core_illuminance_to_lum_apparent
 * Compute the apparent luminance from an object's luminance and surface.
 *
 * Parameters:
 *   illum     - The illuminance.
 *   surf      - The angular surface in rad^2
 *
 * Return:
 *   Object luminance in cd/m².
 */
double core_illuminance_to_lum_apparent(double illum, double surf);


/*
 * Function: core_mag_to_lum_apparent
 * Compute the apparent luminance from an object's magnitude and surface.
 *
 * Parameters:
 *   mag       - The visual magnitude integrated over the object's surface.
 *   surf      - The angular surface in rad^2
 *
 * Return:
 *   Object luminance in cd/m².
 */
double core_mag_to_lum_apparent(double mag, double surf);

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
 *
 * XXX: make this a function of the projection directly?
 */
double core_get_apparent_angle_for_point(const projection_t *proj, double r);

/*
 * Function: core_get_point_for_apparent_angle
 * Get the pixel radius of a circle with a given apparent angle
 *
 * This is the inverse of <core_get_apparent_angle_for_point>
 *
 * Parameters:
 *   proj   - The projection used.
 *   angle  - Apparent radius angle (rad).
 *
 * Return:
 *   Point radius in window pixel.
 */
double core_get_point_for_apparent_angle(const projection_t *proj,
                                         double angle);

/*
 * Function: core_lookat
 * Move view direction to the given position.
 *
 * For example this can be used after core_get_point_for_mag to estimate the
 * angular size a circle should have to exactly fit the object.
 *
 * Parameters:
 *   pos      - The wanted pointing 3D direction in the OBSERVED frame.
 *   duration - Movement duration in sec.
 */
void core_lookat(const double *pos, double duration);

// Configure the viewer camera independently of the projection's optical range.
void core_set_fov_limits(double min_fov, double max_fov);

/*
 * Function: core_zoomto
 * Change FOV to the passed value.
 *
 * Parameters:
 *   fov      - The target FOV diameter in rad.
 *   duration - Movement duration in sec.
 */
void core_zoomto(double fov, double duration);

/*
 * Function: core_get_planet
 * Return a planet from its HORIZONS id
 *
 * The returned object should be released with obj_release.
 */
obj_t *core_get_planet(int horizons_id);

/*
 * Function: core_search
 * Search for an object by designation
 *
 * This only tests for the objects currently loaded in the core.
 *
 * Parameters:
 *   dsgn   - A designation.
 *
 * Return:
 *   An object that has at least one designation matching the query,
 *   or NULL if none was found.  The returned object should be
 *   released with `obj_release`.
 */
obj_t *core_search(const char *dsgns);

// Just for convenience: horizons ids for a few common bodies.
enum {
    PLANET_SUN = 10,
    PLANET_MOON = 301,
};
