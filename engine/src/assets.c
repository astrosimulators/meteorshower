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
#include <zlib.h>

typedef struct {
    UT_hash_handle hh;
    const void *data;
    int size;
    bool compressed;
} asset_t;

static asset_t *assets;

void asset_register(const char *url, const void *data, int size, bool compressed)
{
    asset_t *asset = calloc(1, sizeof(*asset));
    asset->data = data;
    asset->size = size;
    asset->compressed = compressed;
    HASH_ADD_KEYPTR(hh, assets, url, strlen(url), asset);
}

const void *asset_get_data(const char *url, int *size)
{
    asset_t *asset;
    HASH_FIND_STR(assets, url, asset);
    if (!asset) return NULL;
    if (asset->compressed) {
        // make-assets.py prefixes compressed fonts with their original size.
        const uint32_t expected = *(const uint32_t *)asset->data;
        uLongf length = expected;
        Bytef *bytes = malloc(length);
        if (!bytes || uncompress(bytes, &length, (const Bytef *)asset->data + 4,
                                 asset->size - 4) != Z_OK || length != expected) {
            free(bytes);
            return NULL;
        }
        asset->data = bytes;
        asset->size = length;
        asset->compressed = false;
    }
    if (size) *size = asset->size;
    return asset->data;
}

#include "assets/font.inl"
#include "assets/planets.ini.inl"
#include "assets/shaders.inl"
#include "assets/textures.inl"
