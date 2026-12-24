# SPDX-License-Identifier: AGPL-3.0-only
"""Visible interplanetary light at 1 AU and the diffuse atmospheric response."""
from pathlib import Path
import sys
import numpy as np
from scipy.interpolate import interp1d
from scipy.special import roots_legendre
from pack import SITES, SUN, VIEW, AZ
from horizon import HEIGHT, AZIMUTH, LAND_STEPS, SKY_STEPS
from spectrum import source, bands
from optics import GAS_MAG, AEROSOL_MAG

D = np.pi / 180
# Kelsall et al. (1998), Table 1. Three asteroid dust bands.
BANDS = [(5.59e-10, 8.78, .10, .56, 80, 1.5),
         (1.99e-9, 1.99, .90, 1.2, 30.3, .94),
         (1.44e-10, 15., .05, .8, 80, 1.5)]
HONG = [(.665, .7), (.330, -.2), (.005, -.81)]

def height(x, y, z, i, node):
    return abs((x*np.sin(node*D)-y*np.cos(node*D))*np.sin(i*D)+z*np.cos(i*D))

def column(earth, longitude, latitude, n=144):
    """At 1 AU, degrees relative to the Sun for longitude, absolute Earth longitude."""
    L, dl, b = (np.asarray(a)[...,None]*D for a in (earth, longitude, latitude))
    c = np.cos(b)*np.cos(dl)
    assert (c <= np.cos(14*D)).all()
    half = .5*(c + np.sqrt(c*c+5.2**2-1))
    u,w = roots_legendre(n)
    t = (u+1)*half
    x = np.cos(L)-t*np.cos(b)*np.cos(L+dl)
    y = np.sin(L)-t*np.cos(b)*np.sin(L+dl)
    z = t*np.sin(b)
    r = np.sqrt(1-2*c*t+t*t)
    # Kelsall smooth cloud and bands only, using the published Eq. 8.
    X,Y,Z = x-.0119, y-.00548, z+.00215
    rc = np.sqrt(X*X+Y*Y+Z*Z)
    q = height(X,Y,Z,2.03,77.7)/rc
    g = np.where(q < .189, q*q/(2*.189), q-.189/2)
    rho = 1.13e-7*rc**-1.34*np.exp(-4.14*g**.942)
    for norm, width, v, inc, node, rin in BANDS:
        a = height(x,y,z,inc,node)/(r*width*D)
        rho += 3*norm/r*np.exp(-a**6)*(v+a**4)*(-np.expm1(-(r/rin)**20))
    # theta = Sun-to-grain incident direction vs grain-to-eye direction.
    ct = np.clip((c-t)/r,-1.,1.)
    phase = sum(wt*(1-g*g)/(1+g*g-2*g*ct)**1.5 for wt,g in HONG)
    # Ishiguro et al. (2013). The phase angle varies along each ray.
    phase *= 1+.15*np.exp(-np.arccos(-ct)/.021)
    return np.sum((w*half)*rho*phase/(r*r), axis=-1)


def symmetric(a):
    return np.r_[-a[:0:-1], a]


# Regression of log radiance relative to the ecliptic pole, with three
# equatorial photometric anchors. Shape and domain in docs/zodiacal-light.md.
DUST_PROFILE = np.array([
    [27.73311867, 41.4278628, 23.24499939, 7.986410178, 1.617164, 0.1086887268],
    [46.84245929, 80.89361083, 43.80322675, 15.3549786, 2.916247453, 0.2430671692],
    [43.58041272, 70.2451857, 38.23775168, 12.98916072, 2.488322204, 0.1050808164],
    [34.51977225, 56.25001615, 29.99083221, 10.10443515, 1.69582055, 0.05862279086],
    [25.02684992, 40.40951862, 21.45609795, 6.775614325, 1.083093279, -0.0408468841],
    [16.14102186, 26.18081856, 13.40082269, 4.141278683, 0.4469046754, -0.0417866026],
    [9.287194936, 14.7268191, 7.467285037, 2.037068351, 0.1580897872, -0.07010452356],
    [4.519781268, 7.233409601, 3.436738904, 0.8523743028, -0.03513233879, -0.03883652969],
    [1.857534076, 2.871404436, 1.311478567, 0.2282946817, -0.05442201864, -0.02814343867],
    [0.5642948924, 0.87431384, 0.3545333904, 0.03094647353, -0.04299765187, -0.005925805085],
    [0.1118348727, 0.1629726069, 0.04971511279, -0.01072805514, -0.008348179241, 0.001296114302],
])


def optical_profile(elongation, latitude):
    # Fold the inner cone onto its rim before extending inward. The finite
    # latitude scale regularizes the ecliptic. Both poles converge to 60 S10.
    rim = np.maximum(elongation, 15)
    spread = latitude * rim / np.maximum(elongation, 1e-6)
    x = 2*np.log(rim/15)/np.log(12) - 1
    y = 2*np.hypot(spread, 3)/rim - 1
    shape = np.polynomial.chebyshev.chebval2d(x, y, DUST_PROFILE)
    brightness = 60 * np.exp(shape * np.cos(spread*D)**.85)
    return brightness * (rim / np.maximum(elongation, 3))**2.45


def cloud(l, b):
    # Keep signed directions. Project a full orbit at fixed radius onto
    # the mean and first annual harmonic of the fractional variation.
    e = np.arccos(np.cos(l[:, None]*D)*np.cos(b*D)) / D
    scale = np.maximum(1, 15 / np.maximum(1, e))
    angles = np.arange(0, 360, 30)
    samples = np.array([column(a, np.where(e<1,15,l[:, None]*scale), b*scale)
                        for a in angles])
    mean = samples.mean(axis=0)
    # Retain the optical zero point. Use the resolved differential
    # profile normalized to SMEI's 157 S10 peak around opposition.
    central = 180 + 157*(mean / mean[-1, len(b)//2] - 1)
    weight = np.clip((e-120)/45, 0, 1)
    optical = optical_profile(e, b)
    annual = optical + weight**2*(3-2*weight)*(central-optical)
    phase = np.array([np.cos(angles*D), np.sin(angles*D)])
    season = 2 * np.einsum('ia,alb->ilb',phase,samples/mean) / len(angles)
    season *= np.minimum(1,e/15)
    return np.stack([np.log2(annual), *season], axis=-1)


def emit(name, values, kind='float'):
    dims = ''.join('[%d]' % n for n in values.shape)
    print(f'static const {kind} {name}{dims} = {{')
    def rows(array):
        if array.ndim == 1:
            print(','.join(f'{x:.9g}' for x in array),end='')
        else:
            for row in array:
                print('{',end='')
                rows(row)
                print('},')
    rows(values)
    print('};')


def source_field():
    l = symmetric(np.unique(np.r_[0:181:3, 5,10,20,25,35,40, 180-np.array([.5,1,2,4,5,8])]))
    b = symmetric(np.unique(np.r_[0:15:1, 15:30:2.5, 30:91:5, .5]))
    field = cloud(l,b)
    assert np.allclose(field[0],field[-1]) and np.allclose(field[:,0],field[0,0])
    target = np.rint(field * [1024,32768,32768])
    assert np.all((target >= -32768) & (target <= 32767))
    emit('longitudes',l)
    emit('latitudes',b)
    emit('cloud',target.astype(int),'int16_t')


def spectra(nm, solar):
    # Leinert Table 17 & Eq. 22. Two limiting colours. Units µcd/m²/S10.
    pair = []
    for uv, red in [(.9,.6),(1.2,.8)]:
        color = 1+np.where(nm<500,uv,red)*np.log10(nm/500)
        pair.append((solar*color[:,None]*6.61e-6).reshape(40,10,3).sum(1))
    return np.stack(pair,axis=1)


# Solid angle quadrature in sine of incident elevation. Resolve the
# terminator separately from the smooth high sky.
EDGES = np.array([-18,-8,-5,-3,-1,1,3,6,10,15,21,28,36,46,58,72,90])
MODES = 5


def kernel(rays, axis, count, elevations):
    data = rays.reshape(len(elevations),len(SUN),count,len(axis),2,3)
    # Project the even azimuth response onto cos(k delta).
    a = np.arange(.25,180,.5)
    basis = np.cos(a[:,None]*D*np.arange(MODES))
    basis[:,1:] *= 2
    basis = interp1d(axis,np.eye(len(axis)),axis=0)(a).T @ basis / len(a)
    # Integrate the transfer function over each incident annulus.
    u = np.arange(-17.975,90,.05)
    linear = interp1d(SUN,np.eye(len(SUN)),axis=0)(u)
    solid = np.cos(D*u)*2*np.pi*.05*D
    bins = np.array([solid*((lo<=u)&(u<hi)) for lo,hi in zip(EDGES,EDGES[1:])])
    return np.einsum('esvabc,ak,is->evikbc',data,basis,bins@linear,optimize=True)


def transfer(inputs, path):
    nm, solar, ozone = source(inputs)
    pair = spectra(nm, solar)
    depths = np.array(list(bands(inputs,10)))[:,3:]
    # One column for each magnitude of gas, dust and ozone extinction.
    ozone_mag = np.interp(550, ozone[:, 0], ozone[:, 2]) * 300 * 2.687e16 * 2.5 / np.log(10)
    depths /= np.array([GAS_MAG, AEROSOL_MAG, ozone_mag])
    emit('optical_depth',depths)
    emit('source_xyz',pair)
    raw = np.fromfile(path,dtype=np.float64).reshape(40,-1).T
    rays = (raw @ pair.reshape(40,6)).reshape(-1,2,3)
    n = len(SITES)*len(SUN)*len(VIEW)*len(AZ)
    upper = kernel(rays[:n],AZ,len(VIEW),SITES)
    lower = kernel(rays[n:],AZIMUTH,LAND_STEPS+SKY_STEPS+2,HEIGHT)
    emit('site_km',np.array(SITES))
    emit('limb_km',np.array(HEIGHT))
    emit('view_deg',np.array(VIEW))
    emit('incident_z',np.convolve(np.sin(EDGES*D),[.5,.5],mode='valid'))
    # One common scale for both sets of signed Fourier coefficients.
    scale = max(np.abs(upper).max(),np.abs(lower).max())/32767
    print(f'static const double gain = {scale:.12g};')
    print(f'enum {{ MODES = {MODES}, TANGENT = {SKY_STEPS} }};')
    for name, data in [('upper',upper), ('lower',lower)]:
        emit(name,np.rint(data/scale).astype(int),'int16_t')


if __name__ == '__main__':
    print('// Generated by tools/solar/zodiacal.py. See docs/zodiacal-light.md.')
    source_field()
    transfer(Path(sys.argv[1]), sys.argv[2])
