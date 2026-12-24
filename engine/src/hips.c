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
#include "webp/decode.h"

// Survey handles live for the engine lifetime. The viewer owns all I/O
// and retries. Request a slot once, keep its preview until decode succeeds.
struct hips {
    const char *name;
    texture_t *overview[HIPS_FACES], *faces[HIPS_FACES];
    bool requested[HIPS_FACES + 1], overview_done;
};

hips_t *hips_create(const char *name)
{
    hips_t *hips = calloc(1, sizeof(*hips));
    hips->name = name;
    return hips;
}

bool hips_fill_overview(texture_t **faces, const void *data, int size)
{
    int w, h;
    const int n = HIPS_PREVIEW_SIDE;
    if (!WebPGetInfo(data, size, &w, &h) || w != 3*n || h != 4*n) return false;
    uint8_t *rgba = WebPDecodeRGBA(data, size, &w, &h);
    if (!rgba) return false;
    for (int i = 0; i < HIPS_FACES; i++) {
        if (faces[i]) continue;
        faces[i] = texture_from_data(rgba, w, h, 4, i%3*n, i/3*n, n, n);
    }
    WebPFree(rgba);
    return true;
}

static texture_t *decode_face(const void *data, int size)
{
    int w, h;
    if (!WebPGetInfo(data, size, &w, &h) || w != HIPS_SIDE || h != HIPS_SIDE)
        return NULL;
    uint8_t *rgba = WebPDecodeRGBA(data, size, &w, &h);
    if (!rgba) return NULL;
    texture_t *tex = texture_from_data(rgba, w, h, 4, 0, 0, w, h);
    WebPFree(rgba);
    return tex;
}

static void request_slot(hips_t *hips, int slot)
{
    if (hips->requested[slot]) return;
    hips->requested[slot] = true;
    EM_ASM({ Module.requestSurvey($0, UTF8ToString($1), $2); },
           hips, hips->name, slot);
}

EMSCRIPTEN_KEEPALIVE
int prototype_install_survey(hips_t *hips, int slot, const void *data, int size)
{
    if (slot == HIPS_FACES) {
        // Detail requests can proceed even when the overview failed.
        hips->overview_done = true;
        return data && hips_fill_overview(hips->overview, data, size);
    }
    if (!data || slot < 0 || slot >= HIPS_FACES) return 0;
    if (!hips->faces[slot]) hips->faces[slot] = decode_face(data, size);
    return hips->faces[slot] != NULL;
}

texture_t *hips_texture(hips_t *hips, int pix, bool preview_only)
{
    if (!hips->overview_done) {
        request_slot(hips, HIPS_FACES);
        return NULL;
    }
    texture_t *preview = hips->overview[pix];
    if (preview && preview_only) return preview;
    request_slot(hips, pix);
    return hips->faces[pix] ?: preview;
}

void hips_paint_tile(const painter_t *painter, int frame, int pix,
                     const double transf[4][4], int split, texture_t *tex)
{
    painter_t tile = *painter;
    uv_map_t map;
    // HiPS stores the image axes transposed relative to HEALPix.
    const double swap[3][3] = {{0, 1, 0}, {1, 0, 0}, {0, 0, 1}};
    painter_set_texture(&tile, PAINTER_TEX_COLOR, tex, swap);
    uv_map_init_healpix(&map, 0, pix, false, true);
    map.transf = (const void*)transf;
    paint_quad(&tile, frame, &map, split);
}

void hips_render(hips_t *hips, const painter_t *painter)
{
    for (int pix = 0; pix < HIPS_FACES; pix++) {
        uv_map_t map;
        uv_map_init_healpix(&map, 0, pix, false, false);
        if (painter_is_quad_clipped(painter, FRAME_ASTROM, &map)) continue;
        texture_t *tex = hips_texture(hips, pix, false);
        if (tex) hips_paint_tile(painter, FRAME_ASTROM, pix, NULL, 4, tex);
    }
}
