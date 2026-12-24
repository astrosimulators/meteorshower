/* SPDX-License-Identifier: AGPL-3.0-only */
#ifndef SKYCOLOR_H
#define SKYCOLOR_H

#include "skybrightness.h"

// Display only. The viewer supplies a single response sampled uniformly
// in signal / (signal + threshold). The two scales have different units.
#define COLOR_RESPONSE_SIZE 256
typedef struct {
    double point_lux, motion_scale, surface_light, dark_chroma;
    float samples[COLOR_RESPONSE_SIZE];
} observer_response_t;

observer_response_t *skycolor_observer(void);
double skycolor_surface(double luminance);
double skycolor_point(double lux, double threshold_ratio, double angular_speed2);
void skycolor_tint(double rgb[3], double retention);

// Physical CIE XYZ at unit luminance. Returns X/Y, Z/Y.
void skycolor_mix(const sky_light_t *light, double xz[2]);

// Incident-light meter shared by the whole field, independent of the camera.
typedef struct {
    double ambient_lux;    // horizontal illuminance shared with terrain
    double daylight_weight;
    double inverse_grey;  // reciprocal cd/m² of an 18% diffuse reference
} sky_exposure_t;

sky_exposure_t skycolor_exposure(const skybrightness_t *sky, double diffuse_solar,
                                 double night_lux, double direct_sun_lux);
// Return linear display Y and adapted X/Y, Z/Y before the final exposure.
double skycolor_display(const sky_exposure_t *meter, double luminance,
                        const double xz[2], float color[2]);

// Adapted scene RGB, plus optional incident RGB in cd/m² before adaptation.
void skycolor_observe(const sky_exposure_t *meter, const sky_light_t *light,
                      double rgb[3], double incident[3]);

// Radial response to an optical veil. Evaluate as floor + span / (1 + slope*r²)
// with squared angular chord r². Equal backgrounds give exactly unit gain.
typedef struct { float floor, span, slope; } glare_response_t;
glare_response_t skycolor_glare(double eye_lux, double reference, double background);

// The physical sky excludes optical scatter. Include the veil only for
// a different target against it. A disk sees its own atmospheric halo.
typedef struct {
    double mask_lux, broad, compact, daylight;
    double threshold[2], background[3], radius_px;
    glare_response_t gain;
} disk_response_t;

disk_response_t skycolor_disk(const sky_light_t *sky, double received_lux,
        double radius, double fraction, double clearance, double sun_z);
double skycolor_masked_background(const disk_response_t *source, double y, double cosine);
double skycolor_transient_contrast(double total_lux, double own_lux);
double skycolor_ground_gain(double daylight, double night_lux, double exponent,
                             double ambient_lux, double flash_lux);
double skycolor_flash_floor(double ambient);
double skycolor_flash_signal(double scattered, double ambient, double floor);

// Ground and sky share the same incoming meteor signal. RGB is linear
// light with Y in lux for terrain and cd/m² for atmospheric scattering.
typedef struct {
    double gain[3];   // Unit-Y incident color, square-root encoded
    float chroma[3];  // Retention at shadow, midtone and highlight
} terrain_response_t;

void skycolor_xyz_offset(const double xyz[3], double offset[3]);
void skycolor_diffuse_offset(double lux, const double xz[2], double offset[3]);
void skycolor_incident(double ambient_lux, const double colored[3],
                       double incident[3]);
void skycolor_terrain(double ambient_lux, const double colored[3],
                      terrain_response_t *response);
double skycolor_flash(const double rgb[3], double ambient, float xz[2]);

#endif
