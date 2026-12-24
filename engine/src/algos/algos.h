/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.


/* Some astronomy related algorithms to extends erfa library. */

#include <stdbool.h>

/************ Healpix utils ************************************************/
/* Get a 3x3 matrix that map uv coordinates to the xy healpix coordinate
 * covering a healpix pixel.
 */
void healpix_get_mat3(int nside, int pix, double out[3][3]);

/* Compute position from healpix xy coordinates. */
void healpix_xy2vec(const double xy[2], double out[3]);

double moon_disk_phase(double phase);
double moon_phase_flux(double phase);

/* Compute delta-t
 *
 * inputs:
 *   ut: time (in UT)
 * return:
 *   delta-t value.
 */
double deltat(double ut);

/* Format functions to simplify printf.
 *
 * All those functions take a char buffer as a first argument, and return
 * the same buffer.
 */


// Saemundsson coefficient in degrees, shared by the CPU and sky shaders.
double refraction_scale(double pressure, double temperature);

/*
 * Function: refraction
 * Refraction computation
 *
 * The refa and refb parameters should be pre-computed with the
 * <refraction_prepare> function.
 *
 * inputs:
 *   v: cartesian coordinates (Z up).
 *   refa: refraction A argument.
 *   refb: refraction B argument.
 *
 * outputs:
 *   out: corrected cartesian coordinates.
 *
 */
void refraction(const double v[3], double refa, double refb,
                double out[3]);
void refraction_inv(const double v[3], double refa, double refb,
                    double out[3]);

/*
 * Function: refraction_prepare
 * Compute the constants A and B used in the refraction computation.
 *
 * Parameters:
 *   phpa   - Pressure at the observer (millibar).
 *   tc     - Temperature at the observer (deg C).
 *   rh     - Relative humidity at the observer (range 0-1).
 *   refa   - Output of the A coefficient.
 *   refb   - Output of the B coefficient.
 */
void refraction_prepare(double phpa, double tc, double rh,
                        double *refa, double *refb);


/*
 * Function: bv_to_rgb
 * Convert a B-V color index value to an RGB color.
 */
void bv_to_rgb(double bv, double rgb[3]);
