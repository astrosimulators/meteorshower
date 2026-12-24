/* SPDX-License-Identifier: AGPL-3.0-only */
#pragma once

// Linear sRGB to photopic Y. The output retains the input photometric units.
static inline double light_luminance(const double rgb[3])
{
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
