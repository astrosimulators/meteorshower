/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */

#include "skycolor.h"
#include "visibility.h"
#include "algos/photometry.h"
#include "utils/utils.h"

// Store chromaticity as XYZ ratios so luminance-weighted sums are linear.
// xy and correlated color temperature cannot be averaged this way.
typedef struct { double x, z; } unit_xyz_t;

static unit_xyz_t xy(double x, double y)
{
    return (unit_xyz_t){x / y, (1 - x - y) / y};
}

static observer_response_t observer;

observer_response_t *skycolor_observer(void)
{
    return &observer;
}

static double response(double signal, double threshold)
{
    if (signal <= 0) return observer.samples[0];
    const double index = (COLOR_RESPONSE_SIZE - 1) * (signal / (signal + threshold));
    const int i = (int)fmin(index, COLOR_RESPONSE_SIZE - 2);
    return mix(observer.samples[i], observer.samples[i + 1], index - i);
}

double skycolor_surface(double luminance)
{
    // Broad fields adapt over decades of local luminance. Compress the
    // input before recognition, keeping a small shared night tint.
    const double chroma = response(sqrt(fmax(0, luminance)), sqrt(observer.surface_light));
    return mix(observer.dark_chroma, 1.0, chroma);
}

double skycolor_point(double lux, double threshold_ratio, double angular_speed2)
{
    // The sky map supplies a detection ratio. Add only its excess over
    // the dark field to the recognition floor. Extinction is upstream.
    const double masking = fmax(0, threshold_ratio - 1) *
                           visibility_point_source_threshold(SKY_DARK_REFERENCE);
    const double speed = observer.motion_scale;
    const double spread = angular_speed2 > 0 ? sqrt(1 + angular_speed2 / (speed * speed)) : 1;
    return response(lux, (observer.point_lux + masking) * spread);
}

void skycolor_tint(double rgb[3], double retention)
{
    // Input is peak-normalized square-root RGB. Mix at constant linear
    // luminance, then restore the point shader's peak convention.
    if (retention >= 1) return;
    const double light[3] = {rgb[0] * rgb[0], rgb[1] * rgb[1], rgb[2] * rgb[2]};
    const double grey = (1 - retention) * light_luminance(light);
    const double peak = grey + retention * fmax(light[0], fmax(light[1], light[2]));
    if (peak <= 0) return;
    for (int i = 0; i < 3; i++) rgb[i] = sqrt((grey + retention * light[i]) / peak);
}

// Linear sRGB at the supplied illuminance, minus the neutral component
// already included in the scalar exposure meter.
void skycolor_xyz_offset(const double xyz[3], double offset[3])
{
    // Also valid for signed changes of colour at zero luminance change.
    offset[0] =  3.2406 * xyz[0] - 2.5372 * xyz[1] - 0.4986 * xyz[2];
    offset[1] = -0.9689 * xyz[0] + 0.8758 * xyz[1] + 0.0415 * xyz[2];
    offset[2] =  0.0557 * xyz[0] - 1.2040 * xyz[1] + 1.0570 * xyz[2];
}

void skycolor_diffuse_offset(double lux, const double xz[2], double offset[3])
{
    skycolor_xyz_offset((double[]){lux * xz[0], lux, lux * xz[1]}, offset);
}

void skycolor_incident(double ambient_lux, const double colored[3],
                       double incident[3])
{
    for (int i = 0; i < 3; ++i)
        incident[i] = ambient_lux + colored[i];
}

void skycolor_terrain(double ambient_lux, const double colored[3],
                      terrain_response_t *response)
{
    double incident[3];
    skycolor_incident(ambient_lux, colored, incident);
    const double lux = light_luminance(incident);
    // The illuminant casts a common tint across the whole field. Adapt it
    // at diffuse white, separately from the photograph's material colors.
    const double tint = skycolor_surface(lux / M_PI);
    // Saturated spectra can fall outside the RGB gamut. Bound only the
    // display gain, retaining the signed signal for physical luminance.
    for (int i = 0; i < 3; ++i)
        response->gain[i] = lux > 0 ? sqrt(fmax(0, mix(1, incident[i] / lux, tint))) : 1;

    // Approximate local diffuse reflectance using the photograph, with
    // some adaptation to its surroundings. Precompute three samples of the
    // response so a tile only needs linear interpolation (see blit.glsl).
    static const double reflectance[] = {0.0, 0.18, 0.65};
    for (int i = 0; i < 3; ++i) {
        const double rho = mix(0.18, reflectance[i], 0.65);
        const double y = rho * lux / M_PI;
        response->chroma[i] = skycolor_surface(y);
    }
}

void skycolor_mix(const sky_light_t *light, double xz[2])
{
    const double total = sky_total(light);
    double x = light->night[0];
    double z = light->night[2];
    x += light->celestial[0];
    z += light->celestial[2];
    x += light->moon_xz[0] * light->moon;
    z += light->moon_xz[1] * light->moon;
    x += light->solar_xz[0] * light->solar;
    z += light->solar_xz[1] * light->solar;
    xz[0] = total > 0 ? x / total : 1;
    xz[1] = total > 0 ? z / total : 1;
}

static void surface_color(double luminance, double x, double z, float color[2])
{
    // Move toward the night neutral at constant Y, before display lift.
    const double chroma = skycolor_surface(luminance);
    const unit_xyz_t dim = xy(0.287, 0.296);
    color[0] = mix(dim.x, x, chroma);
    color[1] = mix(dim.z, z, chroma);
}

double skycolor_flash(const double rgb[3], double ambient, float xz[2])
{
    const double y = light_luminance(rgb);
    if (y <= 0) {
        xz[0] = xz[1] = 0;
        return 0;
    }
    const double x = 0.4124 * rgb[0] + 0.3576 * rgb[1] + 0.1805 * rgb[2];
    const double z = 0.0193 * rgb[0] + 0.1192 * rgb[1] + 0.9505 * rgb[2];
    surface_color(ambient + y, x / y, z / y, xz);
    return y;
}

sky_exposure_t skycolor_exposure(const skybrightness_t *sky, double diffuse_solar,
                                 double night_lux, double direct_sun_lux)
{
    const double daylight = smoothstep(0, 12, 90.0 - sky->sun_zenith);
    const double lux = night_lux + diffuse_solar + direct_sun_lux;

    // Reference luminance L = rho * E / pi. Use the terrain's ambient
    // illuminance before any short-lived flashes or lens/ocular glare.
    return (sky_exposure_t){
        .ambient_lux = lux,
        .daylight_weight = daylight,
        .inverse_grey = daylight > 0 && lux > 0 ? M_PI / (0.18 * lux) : 0,
    };
}

// The night curve has two logarithmic terms. Compute F(B + V) - F(B)
// directly, retaining precision even when V is small compared with B.
static const double shadow_scale = 0.0015, twilight_scale = 0.55;
static const double shadow_weight = 0.014, twilight_weight = 0.050;

static double night_response(double luminance)
{
    return 0.0049 + shadow_weight * log1p((luminance - SKY_DARK_REFERENCE) / shadow_scale)
                  + twilight_weight * log1p(luminance / twilight_scale);
}

static double night_increment(double bg, double veil)
{
    return shadow_weight * log1p(veil / (bg + shadow_scale - SKY_DARK_REFERENCE))
         + twilight_weight * log1p(veil / (bg + twilight_scale));
}

glare_response_t skycolor_glare(double eye_lux, double reference, double background)
{
    const glare_response_t unit = {1, 0, 0};
    if (background <= reference || eye_lux <= 0) return unit;

    // Sample the same veiling field used for detection. Fit the relative
    // response at the centre, shoulder and edge of the angular display lobe.
    // The optical kernel stays fixed. Only its visible increment changes.
    const double mid = 2 * (1 - cos(3 * M_PI / 180));
    const double edge = 2 * (1 - cos(12 * M_PI / 180));
    const double r2[] = {0, mid, edge};
    double gain[3];
    for (int i = 0; i < 3; ++i) {
        const double veil = visibility_veil(eye_lux, 1 - 0.5 * r2[i]);
        gain[i] = night_increment(background, veil) / night_increment(reference, veil);
    }
    // Solve g(x) = a + b/(1 + c*x) for x = chord². A weak source
    // approaches constant gain. Bound extrapolation for very wide views.
    const double drop = gain[0] - gain[2];
    if (drop < 1e-7) return (glare_response_t){gain[0], 0, 0};
    const double t = (gain[0] - gain[1]) / drop;
    const double slope = fmax((t - mid / edge) / (mid * (1 - t)), drop / (edge * gain[2]));
    const double span = drop * (1 + 1 / (slope * edge));
    return (glare_response_t){fmax(0, gain[0] - span), span, slope};
}

double skycolor_display(const sky_exposure_t *meter, double luminance,
                        const double xz[2], float color[2])
{
    surface_color(luminance, xz[0], xz[1], color);
    if (meter->daylight_weight <= 0) return night_response(luminance);

    // Global photographic compression (Reinhard et al., 2002), with a
    // sublinear input to retain shadow detail. Map the reference to 18%
    // in linear scene space. Only scale Y, preserving atmospheric hue.
    const double relative = luminance * meter->inverse_grey;
    const double x = (0.18 / 0.82) * pow(relative, 0.72);
    const double daylight = x / (1.0 + x);
    if (meter->daylight_weight >= 1) return daylight;
    return mix(night_response(luminance), daylight, meter->daylight_weight);
}

double skycolor_masked_background(const disk_response_t *source, double y, double cosine)
{
    return y + visibility_veil(source->mask_lux, clamp(cosine, -1, 1));
}

// Calibrated dark-adapted disk response. Use the total local field, including
// any bright dust or airglow. Reference the clear dark column plus the
// scattered beams already included in the angular and twilight calibration.
disk_response_t skycolor_disk(const sky_light_t *sky, double received_lux,
        double radius, double fraction, double clearance, double sun_z)
{
    const double y = sky_total(sky);
    const double reference = SKY_DARK_REFERENCE + sky->moon + sky->solar;
    const double flux = received_lux / (SKY_V_ZERO_LUX * pow(10, .4 * 12.73));
    const double area = M_PI * radius * radius;
    disk_response_t disk = {0};
    // Settled surface contrast, the local detection veil and visible scatter
    // have distinct twilight calibrations. No term modifies incoming lux.
    disk.daylight = sky->solar > 0 ? smoothstep(log(.005), log(5), log(sky->solar)) : 0;
    disk.mask_lux = received_lux * clearance * (1 - smoothstep(-.208, -.052, sun_z));
    const double scatter = clearance * (1 - smoothstep(-.14, .02, sun_z));
    disk.broad = .22 * flux * scatter;
    disk.compact = 2.4 * flux / (flux + .003) * scatter * (1 - disk.daylight);
    disk.radius_px = 11 + 20 * pow(flux, .30);
    disk.gain = skycolor_glare(disk.mask_lux, reference, y);
    if (disk.daylight > 0) {
        double xz[2];
        skycolor_mix(sky, xz);
        skycolor_diffuse_offset(y, xz, disk.background);
        for (int i = 0; i < 3; ++i) disk.background[i] += y;
        for (int i = 0; i < 2; i++) {
            const double part = area * fmax(1e-6, i ? 1 - fraction : fraction);
            disk.threshold[i] = visibility_target_threshold(y, part) / part;
        }
    }
    return disk;
}

double skycolor_transient_contrast(double total_lux, double own_lux)
{
    const double others = total_lux - own_lux;
    if (others <= .003) return 1;
    return 1 / (1 + pow((others - .003) / .65, .55));
}

void skycolor_observe(const sky_exposure_t *meter, const sky_light_t *light,
                      double rgb[3], double incident[3])
{
    double xz[2], offset[3];
    float color[2];
    skycolor_mix(light, xz);
    const double total = sky_total(light);
    if (incident) {
        skycolor_diffuse_offset(total, xz, offset);
        for (int c = 0; c < 3; ++c) incident[c] = total + offset[c];
    }
    const double y = skycolor_display(meter, total, xz, color);
    skycolor_diffuse_offset(y, (double[]){color[0], color[1]}, offset);
    for (int c = 0; c < 3; ++c) rgb[c] = y + offset[c];
}

double skycolor_ground_gain(double daylight, double night_lux, double exponent,
                             double ambient_lux, double flash_lux)
{
    const double night = .21 * pow(night_lux / .25, exponent);
    const double ratio = flash_lux / ambient_lux;
    const double flash = ratio > 0 ? -.45 * expm1(-.30 * log1p(ratio)) : 0;
    return fmin((daylight + night) * 1.2 + flash, 1);
}

double skycolor_flash_floor(double ambient)
{
    // Display lift for brief flashes on a dark background, in cd/m².
    return .00344 * (1.0 - smoothstep(0.008, 0.024, ambient));
}

double skycolor_flash_signal(double scattered, double ambient, double floor)
{
    if (scattered <= 0 || floor <= 0) return scattered;
    const double ratio = scattered / fmax(ambient, SKY_DARK_REFERENCE);
    const double contrast = pow(1.0 + ratio, .59) - 1;
    const double lift = .32 * ratio / (.08 + ratio);
    return scattered + floor * (contrast + lift);
}
