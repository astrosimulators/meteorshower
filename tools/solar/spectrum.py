# SPDX-License-Identifier: AGPL-3.0-only
"""Integrate the source spectrum, 1931 observer and absorption into wavelength bins."""
import hashlib
from pathlib import Path
import numpy as np
from optics import AEROSOL_EXPONENT, AEROSOL_MAG, GAS_MAG

INPUTS = {
    "cie.csv": "fa663e3535a7e0763a745993a1f0a192eb0275ac46ad2d1befd7626841e713c1",
    "solar.csv": "91964ac23c0ec82dbbda4a7f160a5f5faf551dfe18ffae7e2446d74b57ee7859",
    "scia.dat": "f6960453209b0123c120d4d751ce526d8c0c939eefabd5bb07e963190063f35c",
}


def load_spectrum(path, digest, **kwargs):
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Unexpected spectral input {path}")
    return np.loadtxt(path, **kwargs)


def observer_and_ozone(folder):
    cie = load_spectrum(folder / "cie.csv", INPUTS["cie.csv"], delimiter=",")
    ozone = load_spectrum(folder / "scia.dat", INPUTS["scia.dat"], comments="!")
    return cie, ozone


def color_matching(nm, cie):
    return np.stack([np.interp(nm, cie[:, 0], c) for c in cie[:, 1:].T], axis=-1)


def source(folder):
    cie, ozone = observer_and_ozone(folder)
    sun = load_spectrum(folder / "solar.csv", INPUTS["solar.csv"], delimiter=",", skiprows=2)
    nm = np.arange(380, 780, dtype=float)
    xyz = color_matching(nm, cie)
    xyz *= np.interp(nm, sun[:, 0], sun[:, 1])[:, None]
    # Integrate incident photopic lux at the app's reference solar magnitude.
    xyz *= 2.54e-6 * 10**(0.4 * 26.74) / xyz[:, 1].sum()
    return nm, xyz, ozone


def optical_depth(nm, ozone):
    # Same gas and aerosol columns as prepare-extinction.py. SCIAMACHY at
    # 223 K, 300 DU. Optical depths in natural log units.
    mag = np.log(10) / 2.5
    return np.stack([mag * GAS_MAG * (550/nm)**4, mag * AEROSOL_MAG * (550/nm)**AEROSOL_EXPONENT,
                    np.interp(nm, ozone[:, 0], ozone[:, 2]) * 300 * 2.687e16], axis=-1)


def bands(folder, width):
    nm, xyz, ozone = source(folder)
    tau = optical_depth(nm, ozone)
    for start in range(0, len(nm), width):
        part = slice(start, start + width)
        yield [*xyz[part].sum(axis=0), *np.average(tau[part], axis=0, weights=xyz[part].sum(axis=1))]


if __name__ == "__main__":
    import sys
    np.savetxt(sys.stdout, list(bands(Path(sys.argv[1]), int(sys.argv[2]))))
