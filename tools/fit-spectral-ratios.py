#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Reproduce the neutral metal ratios from VizieR J/A+A/580/A67 (TSV, all columns)."""
import csv
import math
import statistics
import sys


def observations(path):
    with open(path, encoding='utf-8') as data:
        rows = csv.DictReader((line for line in data if not line.startswith('#') and line.strip()),
                              delimiter='\t')
        for row in rows:
            if row['Class'].strip() != 'Normal':
                continue
            magnesium = float(row['Mg1-2'])
            if magnesium > 0:
                yield (float(row['Velinf']), float(row['Na1-1']) / magnesium,
                       float(row['Fe1-15']) / magnesium)


def cooling(speed):
    t = min(1, max(0, (speed - 22) / 12))
    return 1 - t * t * (3 - 2 * t)


def fit(rows, index):
    # Rounded medians constrain the fast branch. Regress log ratio
    # relative to this plateau without an additional free intercept.
    plateau = round(statistics.median(r[index] for r in rows if r[0] >= 25), 2)
    x = [cooling(r[0]) for r in rows]
    y = [math.log10(r[index] / plateau) for r in rows]
    slope = sum(a * b for a, b in zip(x, y)) / sum(a * a for a in x)
    rms = math.sqrt(statistics.mean((b - slope * a) ** 2 for a, b in zip(x, y)))
    return f'plateau {plateau:.2f}, log10 excess {slope:.3f}, RMS {rms:.3f} dex'


if __name__ == '__main__':
    sample = list(observations(sys.argv[1]))
    print(len(sample), 'normal spectra,', sum(r[0] < 25 for r in sample), 'below 25 km/s')
    print('Na I-1 / Mg I-2', fit(sample, 1))
    print('Fe I-15 / Mg I-2', fit(sample, 2))
