// SPDX-License-Identifier: AGPL-3.0-only
#include <assert.h>
#include <math.h>
#include "erfa_wrap.h"

int main(void)
{
    // AU and AU/day reference vector from ERFA 2.0.1, t_erfa_c.c, t_moon98.
    // Validate the separate routine against the fork's bundled ERFA core.
    const double expected[2][3] = {
        {-0.00260129595997, 0.00061397509443, 0.00026407945282},
        {-0.00012443215066, -0.00052190769427, -0.00017161322144},
    };
    double pv[2][3];
    eraMoon98(2400000.5, 43999.9, pv);
    for (int i = 0; i < 2; i++)
        for (int j = 0; j < 3; j++)
            assert(fabs(pv[i][j] - expected[i][j]) < 1e-11);
    return 0;
}
