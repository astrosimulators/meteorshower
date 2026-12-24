/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.


// Modified 2026-12-18 to pass terrain geometry to the mesh cache.

#ifndef PAINTER_H
#define PAINTER_H

#include <stdint.h>

#include "frames.h"
#include "projection.h"
#include "uv_map.h"
#include "terrain.h"

typedef struct obj obj_t;
typedef struct observer observer_t;
typedef struct painter painter_t;
typedef struct point point_t;
typedef struct point_3d point_3d_t;
typedef struct texture texture_t;
typedef struct renderer renderer_t;

// Base font size in pixels
#define FONT_SIZE_BASE 15

/*
 * Enum: ALIGN_FLAGS
 * Alignment values that can be passed to paint_text.
 *
 * Same as nanovg.
 */
enum {
    // Horizontal align
    ALIGN_LEFT      = 1 << 0,   // Default, align text horizontally to left.
    ALIGN_CENTER    = 1 << 1,   // Align text horizontally to center.
    ALIGN_RIGHT     = 1 << 2,   // Align text horizontally to right.
    // Vertical align
    ALIGN_TOP       = 1 << 3,   // Align text vertically to top.
    ALIGN_MIDDLE    = 1 << 4,   // Align text vertically to middle.
    ALIGN_BOTTOM    = 1 << 5,   // Align text vertically to bottom.
    ALIGN_BASELINE  = 1 << 6,   // Default, align text vertically to baseline.
};

/*
 * Enum: TEXT_EFFECT_FLAGS
 * Effects that can be applied to the text.
 */
enum {
    TEXT_UPPERCASE = 1 << 0,
    TEXT_BOLD      = 1 << 1,
    TEXT_SMALL_CAP = 1 << 2,
    TEXT_DEMI_BOLD = 1 << 3,
    // Only used in the label manager.  If set, the text position or opacity
    // can be changed dynamically to avoid collisions.
    TEXT_FLOAT     = 1 << 5,
    TEXT_SPACED    = 1 << 6,
    TEXT_SEMI_SPACED = 1 << 7,
    TEXT_MULTILINES  = 1 << 8,
};

enum {
    MODE_TRIANGLES = 0,
    MODE_LINES,
    MODE_POINTS,
};

struct point
{
    double  pos[2];
    double  size;       // Radius in window pixel (pixel with density scale).
    uint8_t color[4];
    int8_t  pattern, scintillation; // Normalized star attributes, zero for other points.
};

struct point_3d
{
    double  pos[3];     // View position
    double  size;       // Radius in window pixel (pixel with density scale).
    uint8_t color[4];
};

// Painter flags
enum {
    PAINTER_ADD                 = 1 << 0, // Use addition blending.
    PAINTER_HIDE_BELOW_HORIZON  = 1 << 2,
    PAINTER_PLANET_SHADER       = 1 << 4,
    PAINTER_IS_MOON             = 1 << 6, // Only for moon texture!
    PAINTER_ATMOSPHERE_SHADER   = 1 << 8,
    PAINTER_ENABLE_DEPTH        = 1 << 10,
    PAINTER_STELLAR_PSF         = 1 << 11, // Modified 2026-12-08 for unresolved starlight.
    PAINTER_SKY_CONTRAST        = 1 << 12, // Directional contrast of diffuse sky textures.
    PAINTER_TERRAIN             = 1 << 13, // Preserve near-black panorama detail.

    // Allow the renderer to reorder this item for batch optimiziation.
    PAINTER_ALLOW_REORDER       = 1 << 15,
};

enum {
    PAINTER_TEX_COLOR = 0,
};

// Shared by the lunar mesh tiles. Disk coordinates are in framebuffer
// pixels so the filter follows the actual render scale, including off-axis.
typedef struct {
    float light[3]; // Sunlight, earthshine, display exposure.
    float disk[4];  // Projected centre, radius and cos(phase).
    float axis[2];  // Projected direction towards the Sun.
} lunar_surface_t;

struct painter
{
    renderer_t      *rend;          // The render used.
    const observer_t *obs;

    const projection_t *proj;          // Project from view to NDC.

    double          color[4];       // Global color.
    int             fb_size[2];     // Size of the render buffer.
    double          pixel_scale;
    int             flags;

    double          stars_limit_mag;   // Actual stars visual magnitude limit.
    // Manual hard limit for anything displayed - takes precedence over
    // above variables.
    double          hard_limit_mag;

    // Point halo / core ratio (zero for no halo).
    double          points_halo;
    // Optional per-point exposure displacement in units of the point radius.
    const float     (*point_motion)[2];

    struct {
        int type;
        texture_t *tex;
        double mat[3][3];
    } textures[1];
    const terrain_profile_t *terrain;
    texture_t *surface_atlas; // Low-frequency material estimates per landscape face.

    struct {
        // Viewport caps for fast clipping test.
        double bounding_cap[4];

        // 4 caps representing the 4 sides of the viewport
        double viewport_caps[4][4];
        int nb_viewport_caps;

        // Earth tangent in this frame, independent of screen footprint.
        double sky_cap[4];
    } clip_info[FRAMES_NB];

    union {
        // For planet rendering only.
        struct {
            double          (*sun)[4]; // pos + radius.
            // A list of spheres that will be used for shadow.
            int             shadow_spheres_nb;
            double          (*shadow_spheres)[4]; // pos + radius.
            texture_t       *shadow_color_tex; // Used for lunar eclipses.
            lunar_surface_t lunar;
        } planet;

        // For atmosphere rendering only.
        struct {
            float moon[4]; // Center and intensity of the lunar glow.
            // Ambient luminance, meteor scatter, diffuse gain and unit-Y color.
            void (*compute_sky)(void *user, const float pos[3],
                                float luminance[3], float color[4]);
            void *user;
        } atm;
    };
};

int paint_prepare(painter_t *painter);
int paint_finish(const painter_t *painter);

/*
 * Set the current painter texture.
 *
 * Parameters:
 *   painter    - A painter struct.
 *   slot       - The texture slot we want to set.  Can be one of:
 *                PAINTER_TEX_COLOR.
 *   uv_mat     - The transformation to the uv coordinates to get the part
 *                of the texture we want to use.  NULL default to the
 *                identity matrix, that is the full texture.
 */
void painter_set_texture(painter_t *painter, int slot, texture_t *tex,
                         const double uv_mat[3][3]);

/* Function: paint_2d_points
 *
 * Render a list of star-like points in 2d.

 * Parameters:
 *  painter       - The painter.
 *  n             - The number of points in the array.
 *  points        - The array of points to draw.
 */
int paint_2d_points(const painter_t *painter, int n, const point_t *points);

int paint_3d_points(const painter_t *painter, int n, const point_3d_t *points);

/*
 * Function: paint_quad
 *
 * Render a quad mapped into the 3d sphere
 *
 * Parameters:
 *   painter        - A painter.
 *   frame          - Referential frame of the inputs (<FRAME> values).
 *   map            - The uv mapping of the quad into the 3d space.
 *   grid_size      - how many sub vertices we use.
 */
int paint_quad(const painter_t *painter,
               int frame,
               const uv_map_t *map,
               int grid_size);

void paint_line(const painter_t *painter, int frame, const double line[2][4]);

int paint_text_bounds(const painter_t *painter, const char *text,
                      const double win_pos[2],
                      int align, int effects,
                      double size, double bounds[4]);

/*
 * Function: paint_text
 * Render text
 *
 * Parameters:
 *   text       - The text to render.
 *   win_pos    - Text position in window coordinates.
 *   view_pos   - Optional text position in view coordinates (for depth).
 *   align      - Union of <ALIGN_FLAGS>.
 *   effects    - Union of <TEXT_EFFECT_FLAGS>.
 *   size       - Text size in window unit.
 *   angle      - Angle in radian.
 */
int paint_text(const painter_t *painter,
               const char *text, const double win_pos[2],
               const double view_pos[3], int align,
               int effects, double size, double angle);

/*
 * Function: painter_is_quad_clipped
 * Test whether the 3d mapping of a quad is clipped.
 *
 * Parameters:
 *   painter    - A painter.
 *   frame      - One of the <FRAME> enum frame.
 *   map        - The mapping function from UV to the 3D space.
 *
 * Returns:
 *   True if the quad is clipped, false otherwise.
 *
 *   A clipped quad is guaranteed to be not visible, but it is not guaranteed
 *   that a non visible quad is clipped.  So this function can return false
 *   even though a quad is not actually visible.
 */
bool painter_is_quad_clipped(const painter_t *painter, int frame,
                             const uv_map_t *map);


// Function: painter_is_healpix_clipped
//
// Convenience function that checks if a healpix pixel is not visible.
//
// Parameters:
//  painter   - The painter.
//  frame     - One of the <FRAME> enum frame.
//  order     - Healpix order.
//  pix       - Healpix pix.
//
// Returns:
//  True if the tile is clipped, false otherwise.
//
//  A clipped tile is guaranteed to be not visible, but it is not guaranteed
//  that a non visible tile is clipped.  So this function can return false
//  even though a tile is not actually visible.
bool painter_is_healpix_clipped(const painter_t *painter, int frame,
                                int order, int pix);

/*
 * Function: painter_is_planet_healpix_clipped
 * Check if a healpix pixel on the surface of a planet is clipped.
 *
 * Parameters:
 *   painter    - A painter.
 *   transf     - 4x4 matrix providing the planet position / scale.
 *   order      - Healpix order.
 *   pix        - Healpix pix.
 *
 * Return:
 *   True if the pixel is guarantied to be clipped.
 */
bool painter_is_planet_healpix_clipped(const painter_t *painter,
                                       const double transf[4][4],
                                       int order, int pix);

// Function: painter_is_point_clipped_fast
//
// Convenience function that checks if a 3D point is visible.
// This function is fast, especially when is_normalized is true but not very
// accurate. To refine the clipping test, the point must be projected.
//
// Parameters:
//  painter       - The painter.
//  frame         - One of the <FRAME> enum frame.
//  pos           - the 3D point
//  is_normalized - true if p is already normalized
//
// Returns:
//  True if the point is clipped, false otherwise.
//
// When true is returned, the passed point is guaranteed to be outside the
// viewport. When false is returned, there is no guarantee that the point is
// visible.
bool painter_is_point_clipped_fast(const painter_t *painter, int frame,
                                   const double pos[3], bool is_normalized);

/*
 * Function: painter_is_cap_clipped
 * Test if a spherical cap is clipped.
 *
 * Convenience function that checks if a cap is clipped.
 *
 * When true is returned, the passed cap is guaranteed to be outside the
 * viewport. When false is returned, there is no guarantee that the cap is
 * visible.
 *
 * Parameters:
 *   painter       - The painter.
 *   frame         - One of the <FRAME> enum frame.
 *   cap           - The cap
 *
 * Returns:
 *   True if the cap is clipped, false otherwise.
 */
bool painter_is_cap_clipped(const painter_t *painter, int frame,
                            const double cap[4]);

// Use the optical footprint for the viewport, the emitting area for
// Earth occultation. For an unresolved point physical_cos_radius is 1.
bool painter_is_source_clipped(const painter_t *painter, int frame,
                               const double cap[4], double physical_cos_radius);

// Function: painter_update_caps
//
// Update the bounding caps for each reference frames.
// Must be called after painter creation to allow for fast clipping tests.
//
// Parameters:
//  painter       - The painter.
void painter_update_clip_info(painter_t *painter);

/*
 * Function: painter_project
 * Project a point defined on the sphere to the screen.
 *
 * Parameters:
 *   painter    - The painter.
 *   frame      - The frame in which the point is defined.
 *   pos        - The point 3D coordinates.
 *   at_inf     - true for fixed objects (far away from the solar system).
 *                For such objects, pos is assumed to be normalized.
 *   clip_first - If the point is identified as clipped, skip projection and
 *                return false. win_pos content is then undefined.
 *   win_pos    - The point position in screen coordinates (px).
 *
 * Returns:
 *   False if the point is clipped, true otherwise.
 */
bool painter_project(const painter_t *painter, int frame, const double pos[3],
                     bool at_inf, bool clip_first, double win_pos[2]);


/*
 * Function: painter_unproject
 * Unproject a 2D point defined on the screen to the passed frame.
 *
 * Parameters:
 *   painter    - The painter.
 *   frame      - The frame in which the point needs to be unprojected.
 *   win_pos    - The point 2D coordinates on screen (px).
 *   pos        - The corresponding 3D unit vector in the given frame.
 *
 * Returns:
 *   False if the point cannot be unprojected, true otherwise.
 */
bool painter_unproject(const painter_t *painter, int frame,
                     const double win_pos[2], double pos[3]);

#endif // PAINTER_H
