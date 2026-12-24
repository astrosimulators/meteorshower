#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Estimate the two light-profile widths from Cordonnier et al. PT_altitudes.csv.

Each visible km contributes equal weight. Observed intervals constrain the
support of the light, not the local metal or ozone abundance.
"""

import csv
import math
from pathlib import Path
import sys


def half_width(intervals, side, centre=89.4):
    # Integrate the squared distance from the peak over each interval,
    # clipping at the peak. For a half Gaussian, RMS distance equals sigma.
    length = second_moment = 0
    for endpoints in intervals:
        lo, hi = sorted(max(0, side * (h - centre)) for h in endpoints)
        length += hi - lo
        second_moment += (hi ** 3 - lo ** 3) / 3
    return math.sqrt(second_moment / length)


if __name__ == '__main__':
    with Path(sys.argv[1]).open(encoding='utf-8', newline='') as handle:
        tracks = [(float(row['ptEndHt']), float(row['ptBegHt'])) for row in csv.DictReader(handle)]
    print(f'{len(tracks)} intervals, lower {half_width(tracks, -1):.2f} km, upper {half_width(tracks, 1):.2f} km')
