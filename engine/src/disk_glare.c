/* SPDX-License-Identifier: AGPL-3.0-only */
// Project the already exposed disk profiles into the compositor's buffer.
#include "swe.h"
#include "prototype.h"

static bool project_glare(const projection_t *proj, double scale,
                          const double dir[3], double radius, double strength,
                          const celestial_beam_t *beam, double chroma,
                          float out[GLARE_STRIDE])
{
    if (strength <= 0 || beam->transmission <= 0) return false;
    double view[3], win[2];
    convert_frame(core->observer, FRAME_OBSERVED, FRAME_VIEW, true, dir, view);
    if (!project_to_win_xy(proj, view, win)) return false;
    if (win[0] < -radius || win[0] > proj->window_size[0] + radius ||
        win[1] < -radius || win[1] > proj->window_size[1] + radius) return false;
    out[0] = win[0] * scale;
    out[1] = (proj->window_size[1] - win[1]) * scale;
    out[2] = 1.0 / (radius * scale);
    out[3] = strength;
    for (int i = 0; i < 3; i++)
        out[4 + i] = mix(1.0, beam->rgb[i] / beam->transmission, chroma);
    // A point-like core and a neutral response unless the surface supplies
    // its own core and an adaptation field.
    out[7] = 0;
    out[8] = 1;
    out[9] = out[10] = out[11] = 0;
    return true;
}

int prototype_disk_glare(const projection_t *proj, double scale,
                         float disks[GLARE_DISKS][GLARE_STRIDE])
{
    const disk_views_t *views = prototype_disk_views();
    const disk_response_t *disk = &prototype_surface_illumination()->disk;
    const celestial_beam_t *moon = prototype_moon_beam(), *sun = prototype_sun_beam();
    int count = 0;
    if (disk->compact > 0) {
        // The disk shader integrates the core over the illuminated surface.
        // Keep only unresolved wide scatter here. A crescent still spans
        // the lunar diameter, even when its width falls below one pixel.
        double view[3];
        convert_frame(core->observer, FRAME_OBSERVED, FRAME_VIEW, true, views->moon, view);
        double pitch = core_get_apparent_angle_for_point(proj, 1.0);
        pitch *= .5 * (1.0 - view[2]);
        const double radius = disk->radius_px;
        const double core2 = radius * radius * pitch * pitch / 360.0;
        const double unresolved = core2 / (core2 + moon->radius * moon->radius);
        if (project_glare(proj, scale, views->centroid, radius,
                          disk->compact * unresolved,
                          moon, prototype_moon_chroma(), disks[count])) {
            float *out = disks[count++];
            const glare_response_t gain = disk->gain;
            out[7] = 1; // The extended surface already supplies the core.
            out[8] = gain.floor;
            out[9] = gain.span;
            out[10] = gain.slope;
            out[11] = radius * radius * pitch * pitch;
        }
    }
    // The solar PSF is calibrated in daylight, outside the night response.
    if (project_glare(proj, scale, views->sun, 75, views->solar_core, sun, 1, disks[count]))
        count++;
    return count;
}
