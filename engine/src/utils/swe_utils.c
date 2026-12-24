/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "utils.h"

#include <assert.h>
#include <stdarg.h>
#include <stdio.h>


#ifdef __GNUC__
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#pragma GCC diagnostic ignored "-Wunused-variable"
#pragma GCC diagnostic ignored "-Wcast-align"
#pragma GCC diagnostic ignored "-Wcast-qual"
#endif

#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#include "stb_image.h"

#ifdef __GNUC__
#pragma GCC diagnostic pop
#endif

double unix_to_mjd(double t)
{
    return t / 86400.0 + 2440587.5 - 2400000.5;
}

uint8_t *decode_png(const void *data, int size, int *w, int *h)
{
    return stbi_load_from_memory(data, size, w, h, NULL, 4);
}

void str_to_upper(const char *s, char *out)
{
    char c;
    while ((c = *s++)) {
        if (c >= 'a' && c <= 'z') c += 'A' - 'a';
        *out++ = c;
    }
    *out = '\0';
}

