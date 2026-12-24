/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include <stdbool.h>

// Embedded data is retained for the engine lifetime. Browser transfers
// belong to the requesting layer and are released once decoded.
const void *asset_get_data(const char *url, int *size);

/*
 * Function: asset_register
 * Register a bundled asset with a given url
 *
 * Not supposed to be used directly.  Instead we should use the ASSET_REGISTER
 * macro.
 */
void asset_register(const char *url, const void *data, int size,
                    bool compressed);

#define ASSET_REGISTER(id_, name_, data_, comp_) \
    static void register_asset_##id_(void) __attribute__((constructor)); \
    static void register_asset_##id_(void) { \
        asset_register("asset://" name_, data_, sizeof(data_), comp_); }
