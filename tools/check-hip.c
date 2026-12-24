/* SPDX-License-Identifier: AGPL-3.0-only */
#include "hip.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char **argv)
{
    assert(argc == 2);
    FILE *f = fopen(argv[1], "rb");
    assert(f && fseek(f, 0, SEEK_END) == 0);
    const long n = ftell(f);
    assert(n > 4);
    rewind(f);
    uint8_t *bytes = malloc(n + 1);
    assert(bytes && fread(bytes, 1, n, f) == (size_t)n);
    fclose(f);
    assert(!hip_decode(NULL, n) && !hip_decode(bytes, 3));
    assert(!hip_decode(bytes, n / 2) && !hip_decode(bytes, n - 1));
    bytes[n] = 0;
    assert(!hip_decode(bytes, n + 1));
    bytes[n / 2] ^= 1;
    assert(!hip_decode(bytes, n));
    bytes[n / 2] ^= 1;
    bytes[3] = '1';
    assert(!hip_decode(bytes, n));
    bytes[3] = '2';

    hip_catalog_t *catalog = hip_decode(bytes, n);
    assert(catalog && catalog->start[HIP_TILES] == HIP_COUNT);
    // Compare every decoded byte with the independent Python builder.
    assert(fwrite(catalog->rows, sizeof(*catalog->rows), HIP_COUNT, stdout) == HIP_COUNT);
    free(catalog);
    free(bytes);
    return 0;
}
