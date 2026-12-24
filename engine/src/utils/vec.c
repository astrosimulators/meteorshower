/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "vec.h"

#define S static

void vec3_get_ortho(const double v_[3], double out[3])
{
    int axis;
    double v[3];

    vec3_copy(v_, v);

    // Get dominant axis:
    if (fabs(v[0]) >= fabs(v[1]) && fabs(v[0]) > fabs(v[2])) axis = 0;
    if (fabs(v[1]) >= fabs(v[0]) && fabs(v[1]) > fabs(v[2])) axis = 1;
    if (fabs(v[2]) >= fabs(v[0]) && fabs(v[2]) > fabs(v[1])) axis = 2;

    switch (axis) {
    case 0:
        out[0] = -v[1] - v[2];
        out[1] =  v[0];
        out[2] =  v[0];
        break;
    case 1:
        out[0] =  v[1];
        out[1] = -v[0] - v[2];
        out[2] =  v[1];
        break;
    case 2:
        out[0] =  v[2];
        out[1] =  v[2];
        out[2] = -v[0] - v[1];
        break;
    }
}

void vec3_to_sphe(const double v[3], double *ra, double *de)
{
    double x, y, z, d2;
    assert(!vec3_is_zero(v));
    x  = v[0];
    y  = v[1];
    z  = v[2];
    d2 = x*x + y*y;
    *ra = (d2 == 0.0) ? 0.0 : atan2(y, x);
    *de = (z == 0.0) ? 0.0 : atan2(z, sqrt(d2));
}


void vec3_from_sphe(double ra, double de, double out[3])
{
    const double cp = cos(de);
    out[0] = cos(ra) * cp;
    out[1] = sin(ra) * cp;
    out[2] = sin(de);
}

/* Algo inspired from erfa library */
double vec3_sep(const double a[3], const double b[3])
{
    double axb[3], ss, cs;
    assert(!vec3_is_zero(a));
    assert(!vec3_is_zero(b));
    // Sine of angle between the vectors, multiplied by the two moduli.
    vec3_cross(a, b, axb);
    ss = vec3_norm(axb);
    // Cosine of the angle, multiplied by the two moduli.
    cs = vec3_dot(a, b);
    return ((ss != 0.0) || (cs != 0.0)) ? atan2(ss, cs) : 0.0;
}

void mat3_product(double out[S 3][3], int n, ...)
{
    int i;
    va_list ap;
    double (*m)[3];

    mat3_set_identity(out);
    va_start(ap, n);
    for (i = 0; i < n; i++) {
        m = va_arg(ap, double (*)[3]);
        mat3_mul(out, m, out);
    }
    va_end(ap);
}

double mat3_det(const double m[S 3][3])
{
    return + m[0][0] * m[1][1] * m[2][2]
           + m[0][1] * m[1][2] * m[2][0]
           + m[0][2] * m[1][0] * m[2][1]
           - m[0][0] * m[1][2] * m[2][1]
           - m[0][1] * m[1][0] * m[2][2]
           - m[0][2] * m[1][1] * m[2][0];
}

bool mat3_invert(const double mat[S 3][3], double out[S 3][3])
{
    double det;
    int i;
    const double *m = (const double *)mat;
    double inv[9];

#define M(i, j) m[i] * m[j]
    inv[0] =   M(4, 8) - M(7, 5);
    inv[3] =  -M(3, 8) + M(6, 5);
    inv[6] =   M(3, 7) - M(6, 4);

    inv[1] =  -M(1, 8) + M(7, 2);
    inv[4] =   M(0, 8) - M(6, 2);
    inv[7] =  -M(0, 7) + M(6, 1);

    inv[2] =   M(1, 5)  - M(4, 2);
    inv[5] =  -M(0, 5)  + M(3, 2);
    inv[8] =   M(0, 4)  - M(3, 1);
#undef M

    det = m[0] * inv[0] + m[1] * inv[3] + m[2] * inv[6];

    if (det == 0) {
        return false;
    }

    det = 1.0 / det;

    for (i = 0; i < 9; i++)
        ((double*)out)[i] = inv[i] * det;
    return true;
}

bool mat4_invert(const double mat[S 4][4], double out[S 4][4])
{
    double det;
    int i;
    const double *m = (const double*)mat;
    double inv[16];

#define M(i, j, k) m[i] * m[j] * m[k]
    inv[0] =   M(5, 10, 15) - M(5, 11, 14)  - M(9, 6, 15) +
               M(9, 7, 14)  + M(13, 6, 11)  - M(13, 7, 10);
    inv[4] =  -M(4, 10, 15) + M( 4, 11, 14) + M( 8, 6, 15) -
               M(8, 7, 14)  - M(12,  6, 11) + M(12, 7, 10);
    inv[8] =   M(4,  9, 15) - M( 4, 11, 13) - M(8,  5, 15) +
               M(8,  7, 13) + M(12,  5, 11) - M(12, 7, 9);
    inv[12] = -M(4, 9, 14)  + M(4, 10, 13)  + M(8, 5, 14) -
               M(8, 6, 13)  - M(12, 5, 10)  + M(12, 6, 9);
    inv[1] =  -M(1, 10, 15) + M(1, 11, 14)  + M(9, 2, 15) -
               M(9, 3, 14)  - M(13, 2, 11)  + M(13, 3, 10);
    inv[5] =   M(0, 10, 15) - M(0, 11, 14)  - M(8, 2, 15) +
               M(8, 3, 14)  + M(12, 2, 11)  - M(12, 3, 10);
    inv[9] =  -M(0, 9, 15)  + M(0, 11, 13)  + M(8, 1, 15) -
               M(8, 3, 13)  - M(12, 1, 11)  + M(12, 3, 9);
    inv[13] =  M(0, 9, 14)  - M(0, 10, 13)  - M(8, 1, 14) +
               M(8, 2, 13)  + M(12, 1, 10)  - M(12, 2, 9);
    inv[2] =   M(1, 6, 15)  - M(1, 7, 14)   - M(5, 2, 15) +
               M(5, 3, 14)  + M(13, 2, 7)   - M(13, 3, 6);
    inv[6] =  -M(0, 6, 15)  + M(0, 7, 14)   + M(4, 2, 15) -
               M(4, 3, 14)  - M(12, 2, 7)   + M(12, 3, 6);
    inv[10] =  M(0, 5, 15)  - M(0, 7, 13)   - M(4, 1, 15) +
               M(4, 3, 13)  + M(12, 1, 7)   - M(12, 3, 5);
    inv[14] = -M(0, 5, 14)  + M(0, 6, 13)   + M(4, 1, 14) -
               M(4, 2, 13)  - M(12, 1, 6)   + M(12, 2, 5);
    inv[3] =  -M(1, 6, 11)  + M(1, 7, 10)   + M(5, 2, 11) -
               M(5, 3, 10)  - M(9, 2, 7)    + M(9, 3, 6);
    inv[7] =   M(0, 6, 11)  - M(0, 7, 10)   - M(4, 2, 11) +
               M(4, 3, 10)  + M(8, 2, 7)    - M(8, 3, 6);
    inv[11] = -M(0, 5, 11)  + M(0, 7, 9)    + M(4, 1, 11) -
               M(4, 3, 9)   - M(8, 1, 7)    + M(8, 3, 5);
    inv[15] =  M(0, 5, 10)  - M(0, 6, 9)    - M(4, 1, 10) +
               M(4, 2, 9)   + M(8, 1, 6)    - M(8, 2, 5);
#undef M

    det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];

    if (det == 0) {
        return false;
    }

    det = 1.0 / det;

    for (i = 0; i < 16; i++)
        ((double*)out)[i] = inv[i] * det;
    return true;
}


/*
 * Perspective projection matrix that puts the far clip at infinity.
 * Idea from 'Projection Matrix Tricks', by Eric Lengyel.
 */
void mat4_inf_perspective(double mat[S 4][4], double fovy, double aspect,
                          double nearval)
{
    double radian = fovy * M_PI / 180;
    double f = 1. / tan(radian / 2.);
    const double eps = FLT_EPSILON;
    double ret[4][4] = {
        {f / aspect, 0., 0., 0.},
        {0., f, 0., 0.},
        {0., 0., eps - 1, -1},
        {0., 0., (eps - 2) * nearval, 0}
    };
    mat4_copy(ret, mat);
}

void quat_slerp(const double a_[S 4], const double b_[S 4], double t,
                double out[S 4])
{
    double a[4] = {a_[0], a_[1], a_[2], a_[3]};
    double b[4] = {b_[0], b_[1], b_[2], b_[3]};
    double dot, f1, f2, angle, sin_angle;
    if (t <= 0.0) {
        memcpy(out, a, sizeof(a));
        return;
    } else if (t >= 1.0) {
        memcpy(out, b, sizeof(b));
        return;
    }
    dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    if (dot <= 0.0) {
        quat_ineg(b);
        dot = -dot;
    }
    f1 = 1.0 - t;
    f2 = t;
    if ((1.0 - dot) > 0.0000001) {
        angle = acos(dot);
        sin_angle = sin(angle);
        if (sin_angle > 0.0000001) {
            f1 = sin((1.0 - t) * angle) / sin_angle;
            f2 = sin(t * angle) / sin_angle;
        }
    }
    out[0] = a[0] * f1 + b[0] * f2;
    out[1] = a[1] * f1 + b[1] * f2;
    out[2] = a[2] * f1 + b[2] * f2;
    out[3] = a[3] * f1 + b[3] * f2;
}
