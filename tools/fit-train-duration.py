#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Refit train-persistence.js using Cordonnier et al. (2024), PT_meteors.csv.

Pass the local catalogue path as the only argument. Data and assumptions
are linked in docs/physics-audit.md. No catalogue is shipped to browsers.
"""

import csv
import math
from pathlib import Path
import sys


def observations(path):
    edges = [0, 1, 2, 5, 10, 15]
    with path.open(encoding='utf-8', newline='') as handle:
        for row in csv.DictReader(handle):
            interval = edges.index(int(row['PT_min_duration']))
            censored = row['PT_obscured'] == 'True' or row['PT_max_duration'] == '99'
            mass = float(row['Mass_kg'])
            log_mass = math.log(mass / 0.0004) - 0.5 * math.log((mass + 0.004) / 0.0044)
            yield interval, censored, log_mass


def log_likelihood(data, params):
    total = 0
    for i, censored, log_mass in data:
        shift = params[-1] * log_mass
        lower = 0 if not i else 1 / (1 + math.exp(shift - params[i - 1]))
        upper = 1 if censored else 1 / (1 + math.exp(shift - params[i]))
        total += math.log(upper - lower)
    return total


def fit(data, with_mass):
    # Start near the empirical cumulative proportions. Coordinate Newton
    # steps suffice for this small concave likelihood.
    params = [math.log(p / (1 - p)) for p in (0.09, 0.28, 0.58, 0.82, 0.92)] + [0]
    step = 0.0001
    for _ in range(100):
        old = log_likelihood(data, params)
        for i in range(6 if with_mass else 5):
            current = log_likelihood(data, params)
            value = params[i]
            params[i] = value + step
            high = log_likelihood(data, params)
            params[i] = value - step
            low = log_likelihood(data, params)
            params[i] = value + 0.5 * step * (high - low) / (2 * current - high - low)
        gain = log_likelihood(data, params) - old
        if abs(gain) < 1e-10:
            return params
    raise ArithmeticError('Duration fit did not converge')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python3 tools/fit-train-duration.py /path/to/PT_meteors.csv')
    data = list(observations(Path(sys.argv[1])))
    print(len(data), 'records,', sum(censored for _, censored, _ in data), 'lower limits')
    for include_mass in (False, True):
        params = fit(data, include_mass)
        print('log likelihood', round(log_likelihood(data, params), 3),
              'thresholds', [round(x, 5) for x in params[:-1]], 'slope', round(params[-1], 5))
