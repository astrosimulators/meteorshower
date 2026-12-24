/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.

#include "swe.h"

static void convert_frame_forward(const observer_t *obs,
                        int origin, int dest, bool at_inf, double p[3])
{
    const eraASTROM *astrom = &obs->astrom;

    if (origin == FRAME_ASTROM) {
        astrometric_to_apparent(obs, p, at_inf, p);
    }
    // ICRS to CIRS
    if (origin < FRAME_CIRS && dest >= FRAME_CIRS) {
        // Bias-precession-nutation, giving CIRS proper direction.
        mat3_mul_vec3_transposed(astrom->bpn, p, p);
    }

    if (dest == FRAME_JNOW) {
        // The bridge between the classical and CIRS systems is the equation of
        // the origins, which is ERA−GST or equivalently αCIRS − αapparent; its
        // value is returned by several of the SOFA astrometry functions in
        // case it is needed.
        double mat[3][3];
        mat3_set_identity(mat);
        mat3_rz(-obs->eo, mat, mat);
        mat3_mul_vec3(mat, p, p);
        return;
    }

    if (origin == FRAME_JNOW) {
        double mat[3][3] = MAT3_IDENTITY;
        mat3_rz(obs->eo, mat, mat);
        mat3_mul_vec3(mat, p, p);
    }

    // CIRS to OBSERVED_GEOM.
    if (origin < FRAME_OBSERVED_GEOM && dest >= FRAME_OBSERVED_GEOM) {
        // Precomputed earth rotation and polar motion.
        // Ignores Diurnal aberration for the moment
        mat3_mul_vec3(obs->ri2h, p, p);
    }

    // OBSERVED_GEOM to OBSERVED (refraction)
    if (origin < FRAME_OBSERVED && dest >= FRAME_OBSERVED) {
        if (obs->pressure) {
            if (at_inf) {
                refraction(p, obs->refa, obs->refb, p);
            } else {
                // Special case for null's vectors
                double dist = vec3_norm(p);
                if (dist == 0.0) {
                    vec3_set(p, 0, 0, 0);
                    return;
                }
                vec3_mul(1.0 / dist, p, p);
                refraction(p, obs->refa, obs->refb, p);
                vec3_mul(dist, p, p);
            }
        }
    }

    // OBSERVED to MOUNT.
    if (origin < FRAME_MOUNT && dest == FRAME_MOUNT) {
        mat3_mul_vec3(obs->ro2m, p, p);
        return;
    }

    // OBSERVED to VIEW.
    if (origin < FRAME_VIEW && dest >= FRAME_VIEW)
        mat3_mul_vec3(obs->ro2v, p, p);
}

static void convert_frame_backward(const observer_t *obs,
                        int origin, int dest, bool at_inf, double p[3])
{
    const eraASTROM *astrom = &obs->astrom;

    // VIEW to OBSERVED.
    if (origin >= FRAME_VIEW && dest < FRAME_VIEW)
        mat3_mul_vec3(obs->rv2o, p, p);

    // OBSERVED to MOUNT.
    if (dest == FRAME_MOUNT) {
        mat3_mul_vec3(obs->ro2m, p, p);
        return;
    }

    // OBSERVED to OBSERVED_GEOM
    if (origin >= FRAME_OBSERVED && dest < FRAME_OBSERVED) {
        if (obs->pressure){
            if (at_inf) {
                refraction_inv(p, obs->refa, obs->refb, p);
            } else {
                // Special case for null's vectors
                double dist = vec3_norm(p);
                if (dist == 0.0) {
                    vec3_set(p, 0, 0, 0);
                    return;
                }
                vec3_mul(1.0 / dist, p, p);
                refraction_inv(p, obs->refa, obs->refb, p);
                vec3_mul(dist, p, p);
            }
        }
    }

    // OBSERVED_GEOM to CIRS
    if (origin >= FRAME_OBSERVED_GEOM && dest < FRAME_OBSERVED_GEOM) {
        mat3_mul_vec3(obs->rh2i, p, p);
    }

    // JNow to CIRS
    if (origin == FRAME_JNOW && dest < FRAME_JNOW) {
        // The bridge between the classical and CIRS systems is the equation of
        // the origins, which is ERA−GST or equivalently αCIRS − αapparent; its
        // value is returned by several of the SOFA astrometry functions in
        // case it is needed.
        double mat[3][3];
        mat3_set_identity(mat);
        mat3_rz(obs->eo, mat, mat);
        mat3_mul_vec3(mat, p, p);
    }
    // CIRS to ICRF
    if (origin >= FRAME_CIRS && dest < FRAME_CIRS) {
        // Bias-precession-nutation
        mat3_mul_vec3(astrom->bpn, p, p);
    }
    if (dest == FRAME_ASTROM) {
        apparent_to_astrometric(obs, p, at_inf, p);
    }
    assert(dest>=FRAME_ASTROM);

    vec3_normalize(p, p);
}

int convert_frame(const observer_t *obs,
                        int origin, int dest, bool at_inf,
                        const double in[3], double out[3])
{
    vec3_copy(in, out);
    assert(!isnan(out[0] + out[1] + out[2]));

    if (origin == FRAME_ECLIPTIC) {
        mat3_mul_vec3(obs->re2i, out, out);
        convert_frame(obs, FRAME_ICRF, dest, at_inf, out, out);
        return 0;
    }

    if (dest == FRAME_ECLIPTIC) {
        convert_frame(obs, origin, FRAME_ICRF, at_inf, out, out);
        mat3_mul_vec3(obs->ri2e, out, out);
        return 0;
    }

    if (dest > origin) {
        convert_frame_forward(obs, origin, dest, at_inf, out);
    } else if (dest < origin) {
        convert_frame_backward(obs, origin, dest, at_inf, out);
    }

    assert(!isnan(out[0] + out[1] + out[2]));
    return 0;
}

EMSCRIPTEN_KEEPALIVE
int convert_framev4(const observer_t *obs,
                        int origin, int dest,
                        const double in[4], double out[4])
{
    out[3] = in[3];
    if (in[3] == 1.0) {
        return convert_frame(obs, origin, dest, false, in, out);
    } else {
        assert(vec3_is_normalized(in));
        return convert_frame(obs, origin, dest, true, in, out);
    }
}

void astrometric_to_apparent(const observer_t *obs, const double in[3],
                             bool inf, double out[3])
{
    vec3_copy(in, out);

    if (inf) {
        assert(vec3_is_normalized(out));
        // Light deflection by the Sun, giving BCRS natural direction.
        // TODO: adapt this formula for solar system bodies, this works only for
        // distant stars.
        eraLdsun(out, obs->astrom.eh, obs->astrom.em, out);
        // Aberration, giving GCRS proper direction.
        eraAb(out, obs->astrom.v, obs->astrom.em, obs->astrom.bm1, out);
        assert(vec3_is_normalized(out));
    } else {
        eraPmp(out, obs->obs_pvb[0], out);
        eraPpp(out, obs->earth_pvb[0], out);
        double dist = vec3_norm(out);
        vec3_mul(1.0 / dist, out, out);
        eraAb(out, obs->astrom.v, obs->astrom.em, obs->astrom.bm1, out);
        vec3_mul(dist, out, out);
    }
}

void apparent_to_astrometric(const observer_t *obs, const double in[3],
                             bool inf, double out[3])
{
    // Currently only implemented for distant objects
    assert(inf);

    vec3_copy(in, out);
    assert(vec3_is_normalized(out));

    double delta[3];
    double a[3], b[3];
    int i;
    vec3_copy(in, a);
    for (i = 0; i < 10 ; ++i) {
        astrometric_to_apparent(obs, a, inf, b);
        vec3_normalize(b, b);
        vec3_sub(b, in, delta);
        vec3_sub(a, delta, a);
        vec3_normalize(a, a);
        if (vec3_dot(b, in) > cos(0.001 / 3600 * M_PI / 180))
            break;
    }
    vec3_copy(a, out);
}
