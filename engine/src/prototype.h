/* SPDX-License-Identifier: AGPL-3.0-only */

#ifndef SWE_PROTOTYPE_H
#define SWE_PROTOTYPE_H

#include "meteor_illumination.h"
#include "sky_dome.h"
#include "terrain.h"
#include <stdbool.h>
#include <stdint.h>

struct observer;
struct projection;
const terrain_mask_t *prototype_foreground(void);

typedef struct {
    double moon[3], sun[3], centroid[3], solar_core;
} disk_views_t;
const disk_views_t *prototype_disk_views(void);
// Each row holds the framebuffer center, inverse radius, strength and
// RGB tint plus extended-source flag, then the radial response and
// squared angular scale. Three vec4s, consumed synchronously by compositeSky.
enum { GLARE_DISKS = 2, GLARE_STRIDE = 12 };
int prototype_disk_glare(const struct projection *proj, double scale,
                         float disks[GLARE_DISKS][GLARE_STRIDE]);

/* Cache the current solar and lunar positions before rendering stars and sky. */
void prototype_prepare_atmosphere(const struct observer *obs);
uint64_t prototype_sky_revision(void);
uint64_t prototype_field_revision(void);
const skybrightness_t *prototype_sky_brightness(void);

// Linear scene light on either side of the geometric limb. The two
// tangent limits are deliberately stored in separate texture rows.
typedef struct {
    int columns, rows, tangent_row;
    float dip_sine, nadir_distance;
    float mesh_step, horizon_width;
    const float *pixels;
} horizon_field_t;
const horizon_field_t *prototype_horizon(void);
const sky_dome_t *prototype_scattering_dome(float *azimuth, const sky_dome_t **incident);

/* Point-source detection threshold relative to a dark sky at this direction. */
double prototype_stellar_threshold_ratio(const double direction[3]);

// Transmission of direct sunlight and moonlight, including color.
typedef struct {
    double loss, transmission;
    double rgb[3];
    double center_z, radius, visible;
    double gradient[2][3]; // log RGB transmission vs apparent vertical offset
} celestial_beam_t;
double prototype_moon_chroma(void);
const celestial_beam_t *prototype_moon_beam(void);
const celestial_beam_t *prototype_sun_beam(void);

/* Shared exposure and incident light for resolved surfaces. The Moon
 * uses the local sky as foreground, terrain uses horizontal illumination. */
typedef struct {
    double daylight;     // display exposure above the twilight floor
    double night_lux;    // natural night sky, artificial skyglow and Moon
    double flash_lux;    // extra horizontal illuminance for this exposure
    double illuminant[3]; // settled horizontal RGB lux, excluding flashes
    terrain_response_t terrain;
    // Linear horizontal illuminance / pi, before surface reflectance.
    double sky[3], beam[3], sun_dir[3], depth_per_km[3];
    sky_exposure_t meter;
    disk_response_t disk;
} surface_illumination_t;
const surface_illumination_t *prototype_surface_illumination(void);
double prototype_diffuse_chroma(void);
double prototype_disk_visibility(void);

/* Shared incident light for the current frame, independent of the camera. */
const meteor_illumination_t *prototype_meteor_illumination(void);

/* The remaining contrast for background points during a meteor flash. */
double prototype_background_contrast(void);

/* Display-time stellar scintillation. */
double prototype_spike_time(void);
/* Signed intensity variation. Also applies differential color to the star. */
double prototype_star_scintillation(double airmass, double magnitude,
                                   unsigned int catalog_id, double color[3]);

#endif
