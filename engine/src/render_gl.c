/* Stellarium Web Engine - Copyright (c) 2022 - Stellarium Labs SRL
 *
 * This program is licensed under the terms of the GNU AGPL v3, or
 * alternatively under a commercial licence.
 *
 * The terms of the AGPL v3 license can be found in the main directory of this
 * repository.
 */
// Modified 2026-12-20 by Meteor Shower Simulator. See engine/FORK.md.


// Modified for cached panorama geometry, guide strokes and linear text blending.

#include "render.h"
#include "swe.h"
#include <float.h>

#define GUIDE_WIDTH 1.0

#include "prototype.h"
#include "algos/extinction.h"
#include "shader_cache.h"
#include "utils/gl.h"

#ifdef GLES2
#   define NANOVG_GLES2_IMPLEMENTATION
#else
#   define NANOVG_GL2_IMPLEMENTATION
#endif
#include "nanovg.h"
#include "nanovg_gl.h"

#include <float.h>
#include <stddef.h>

#define GRID_CACHE_SIZE (2 * (1 << 20))
#define OBSERVED_MESH_CACHE_SIZE (3 * (1 << 20))

// Fix GL_PROGRAM_POINT_SIZE support on Mac.
#ifdef __APPLE__
#   define GL_PROGRAM_POINT_SIZE GL_PROGRAM_POINT_SIZE_EXT
#endif

enum {
    FONT_REGULAR = 0,
    FONT_BOLD    = 1,
};

// All the shader attribute locations.
enum {
    ATTR_POS,
    ATTR_MPOS,
    ATTR_TEX_POS,
    ATTR_NORMAL,
    ATTR_COLOR,
    ATTR_SKY_POS,
    ATTR_LUMINANCE,
    ATTR_SIZE,
    ATTR_WPOS,
    ATTR_MOTION,
    ATTR_STAR_OPTICS,
};

static const char *ATTR_NAMES[] = {
    [ATTR_POS]          = "a_pos",
    [ATTR_MPOS]         = "a_mpos",
    [ATTR_TEX_POS]      = "a_tex_pos",
    [ATTR_NORMAL]       = "a_normal",
    [ATTR_COLOR]        = "a_color",
    [ATTR_SKY_POS]      = "a_sky_pos",
    [ATTR_LUMINANCE]    = "a_luminance",
    [ATTR_SIZE]         = "a_size",
    [ATTR_WPOS]         = "a_wpos",
    [ATTR_MOTION]       = "a_motion",
    [ATTR_STAR_OPTICS]  = "a_star_optics",
    NULL,
};

enum {
    ITEM_LINES = 1,
    ITEM_POINTS,
    ITEM_POINTS_3D,
    ITEM_TEXTURE,
    ITEM_ATMOSPHERE,
    ITEM_PLANET,
    ITEM_TEXT,
    ITEM_SKY_COMPOSITE,
};

typedef struct item item_t;
struct item
{
    int type;

    float       color[4];
    gl_buf_t    buf;
    gl_buf_t    indices;
    texture_t   *tex;
    int         flags;
    struct observed_mesh *observed_mesh;
    texture_t *surface_atlas;
    int surface_face;

    union {
        struct {
            float halo;
        } points;

        struct {
            texture_t *shadow_color_tex;
            float sun[4]; // pos + radius.
            int   shadow_spheres_nb;
            float shadow_spheres[4][4]; // (pos + radius) * 4
            float tex_transf[9];
            lunar_surface_t lunar;
        } planet;

        struct {
            float moon[4];  // Moon direction and glow intensity.
        } atm;

        struct {
            char text[128];
            float pos[2];
            float size;
            float angle;
            int   align;
            int   effects;
        } text;

    };

    item_t *next, *prev;
};

static const gl_buf_info_t INDICES_BUF = {
    .size = 2,
    .attrs = {
        {GL_UNSIGNED_SHORT, 1, false, 0},
    },
};

static const gl_buf_info_t LINES_BUF = {
    .size = 28,
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 3, false, 0},
        [ATTR_WPOS]     = {GL_FLOAT, 2, false, 12},
        [ATTR_TEX_POS]  = {GL_FLOAT, 2, false, 20},
    },
};

typedef struct {
    float position[2], size;
    uint8_t color[4];
} point_vertex_t;

// Catalog radii are capped at 50 logical pixels. Fixed-point radii leave
// two bytes for the star's pattern and twinkle at the same 16-byte stride.
typedef struct {
    float position[2];
    uint16_t radius256;
    int8_t pattern, scintillation;
    uint8_t color[4];
} star_vertex_t;

static const gl_buf_info_t STAR_POINTS_BUF = {
    .size = sizeof(star_vertex_t),
    .attrs = {
        [ATTR_POS]         = {GL_FLOAT, 2, false, 0},
        [ATTR_SIZE]        = {GL_UNSIGNED_SHORT, 1, false, offsetof(star_vertex_t, radius256)},
        [ATTR_STAR_OPTICS] = {GL_BYTE, 2, true, offsetof(star_vertex_t, pattern)},
        [ATTR_COLOR]       = {GL_UNSIGNED_BYTE, 4, true, offsetof(star_vertex_t, color)},
    },
};

// Only moving sources carry an exposure displacement.
typedef struct {
    point_vertex_t point;
    float motion[2];
} moving_point_vertex_t;

static const gl_buf_info_t MOVING_POINTS_BUF = {
    .size = sizeof(moving_point_vertex_t),
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 2, false, 0},
        [ATTR_SIZE]     = {GL_FLOAT, 1, false, 8},
        [ATTR_COLOR]    = {GL_UNSIGNED_BYTE, 4, true, 12},
        [ATTR_MOTION]   = {GL_FLOAT, 2, false, offsetof(moving_point_vertex_t, motion)},
    },
};

static const gl_buf_info_t POINTS_BUF = {
    .size = sizeof(point_vertex_t),
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 2, false, 0},
        [ATTR_SIZE]     = {GL_FLOAT, 1, false, 8},
        [ATTR_COLOR]    = {GL_UNSIGNED_BYTE, 4, true, 12},
    },
};

static const gl_buf_info_t POINTS_3D_BUF = {
    .size = 20,
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 3, false, 0},
        [ATTR_SIZE]     = {GL_FLOAT, 1, false, 12},
        [ATTR_COLOR]    = {GL_UNSIGNED_BYTE, 4, true, 16},
    },
};

static const gl_buf_info_t TEXTURE_BUF = {
    .size = 20,
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 3, false, 0},
        [ATTR_TEX_POS]  = {GL_FLOAT, 2, false, 12},
    },
};

// Milky Way tiles need per-ray transmission. Keep terrain buffers compact.
static const gl_buf_info_t DIFFUSE_BUF = {
    .size = 32,
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 3, false, 0},
        [ATTR_TEX_POS]  = {GL_FLOAT, 2, false, 12},
        [ATTR_COLOR]    = {GL_FLOAT, 3, false, 20},
    },
};

static const gl_buf_info_t PLANET_BUF = {
    .size = 48,
    .attrs = {
        [ATTR_POS]      = {GL_FLOAT, 3, false, 0},
        [ATTR_MPOS]     = {GL_FLOAT, 3, false, 12},
        [ATTR_TEX_POS]  = {GL_FLOAT, 2, false, 24},
        [ATTR_COLOR]    = {GL_UNSIGNED_BYTE, 4, true, 32},
        [ATTR_NORMAL]   = {GL_FLOAT, 3, false, 36},
    },
};

typedef struct {
    float position[3], luminance[3], color[4];
} atmosphere_vertex_t;

static const gl_buf_info_t ATMOSPHERE_BUF = {
    .size = sizeof(atmosphere_vertex_t),
    .attrs = {
        [ATTR_POS]       = {GL_FLOAT, 3, false, 0},
        [ATTR_LUMINANCE] = {GL_FLOAT, 3, false, offsetof(atmosphere_vertex_t, luminance)},
        [ATTR_COLOR]     = {GL_FLOAT, 4, false, offsetof(atmosphere_vertex_t, color)},
    },
};

typedef struct observed_mesh {
    GLuint vertices, indices;
    int index_count;
    int references;
} observed_mesh_t;

struct renderer {

    projection_t proj;
    int     fb_size[2];
    double  scale;

    double  milky_way_exposure;
    double  depth_min;
    double  depth_max;

    texture_t   *white_tex;
    GLuint scattering_dome, incident_dome;
    uint64_t dome_revision;
    float dome_uv[2];
    NVGcontext *vg;
    GLuint vertex_buffer, index_buffer;

    // Nanovg fonts references for regular and bold.
    int fonts[2];

    item_t  *items;
    cache_t *grid_cache;
    cache_t *observed_mesh_cache;
    double observed_to_view[3][3];

};

static void init_shader(gl_shader_t *shader)
{
    // Set some common uniforms.
    GL(glUseProgram(shader->prog));
    gl_update_uniform(shader, "u_tex", 0);
    gl_update_uniform(shader, "u_shadow_color_tex", 2);
    gl_update_uniform(shader, "u_surface", 1);
    gl_update_uniform(shader, "u_incident", 2);
    gl_update_uniform(shader, "u_sky", 3);
}

static bool color_is_white(const float c[4])
{
    return c[0] == 1.0f && c[1] == 1.0f && c[2] == 1.0f && c[3] == 1.0f;
}

static void proj_set_depth_range(projection_t *proj,
                                 double nearval, double farval)
{
    proj->mat[2][2] = (farval + nearval) / (nearval - farval);
    proj->mat[3][2] = 2. * farval * nearval / (nearval - farval);
}

/*
 * Return the current flush projection, with depth range sets to infinity
 * if we did not enable the depth
 */
static projection_t rend_get_proj(const renderer_t *rend, int flags)
{
    const double eps = 0.000001;
    const double nearval = 5 * DM2AU;
    projection_t proj = rend->proj;
    if (!(flags & PAINTER_ENABLE_DEPTH)) {
        // Infinite zfar projection matrix.
        // from 'Projection Matrix Tricks', by Eric Lengyel.
        proj.mat[2][2] = eps - 1;
        proj.mat[3][2] = (eps - 2) * nearval;
    }
    return proj;
}

static void window_to_ndc(renderer_t *rend,
                          const double win[2], double ndc[2])
{
    ndc[0] = (win[0] * rend->scale / rend->fb_size[0]) * 2 - 1;
    ndc[1] = 1 - (win[1] * rend->scale / rend->fb_size[1]) * 2;
}

void render_prepare(renderer_t *rend, const projection_t *proj,
                    const int fb_size[2],
                    double scale)
{

    rend->fb_size[0] = fb_size[0];
    rend->fb_size[1] = fb_size[1];
    rend->scale = scale;
    rend->proj = *proj;
    rend->milky_way_exposure = 0;

    rend->depth_min = DBL_MAX;
    rend->depth_max = DBL_MIN;
}

/*
 * Function: get_item
 * Try to get a render item we can batch with.
 *
 * Parameters:
 *   type           - The type of item.
 *   buf_size       - The free vertex buffer size requiered.
 *   indices_size   - The free indice size required.
 */
static item_t *get_item(renderer_t *rend, int type,
                        int buf_size,
                        int indices_size,
                        texture_t *tex)
{
    item_t *item;
    item = rend->items ? rend->items->prev : NULL;

    while (item) {
        if (item->type == type &&
            item->buf.capacity > item->buf.nb + buf_size &&
            (indices_size == 0 ||
                item->indices.capacity > item->indices.nb + indices_size) &&
            item->tex == tex)
        {
            return item;
        }
        // Keep searching only if we allow reordering.
        if (!(item->flags & PAINTER_ALLOW_REORDER)) break;
        item = item->prev;
    }
    return NULL;
}

void render_points_2d(renderer_t *rend, const painter_t *painter,
                      int n, const point_t *points)
{
    item_t *item;
    int i;
    const int MAX_POINTS = 4096;
    point_t p;
    const gl_buf_info_t *format = &POINTS_BUF;
    if (painter->point_motion) format = &MOVING_POINTS_BUF;
    else if (painter->flags & PAINTER_STELLAR_PSF) format = &STAR_POINTS_BUF;

    if (n > MAX_POINTS) {
        LOG_E("Try to render more than %d points: %d", MAX_POINTS, n);
        n = MAX_POINTS;
    }

    item = get_item(rend, ITEM_POINTS, n, 0, NULL);
    if (item && item->buf.info != format)
        item = NULL;
    if (item && item->points.halo != painter->points_halo)
        item = NULL;
    if (item && item->flags != painter->flags)
        item = NULL;

    if (!item) {
        item = calloc(1, sizeof(*item));
        item->type = ITEM_POINTS;
        item->flags = painter->flags;
        gl_buf_alloc(&item->buf, format, MAX_POINTS);
        vec4_to_float(painter->color, item->color);
        item->points.halo = painter->points_halo;
        DL_APPEND(rend->items, item);
    }

    void *vertices = gl_buf_at(&item->buf, item->buf.nb, 0);
    for (i = 0; i < n; i++) {
        p = points[i];
        window_to_ndc(rend, p.pos, p.pos);

        if (format == &STAR_POINTS_BUF) {
            ((star_vertex_t *)vertices)[i] = (star_vertex_t) {
                .position = {p.pos[0], p.pos[1]},
                .radius256 = p.size * rend->scale * 256.0 + 0.5,
                .pattern = p.pattern, .scintillation = p.scintillation,
                .color = {p.color[0], p.color[1], p.color[2], p.color[3]},
            };
        } else {
            point_vertex_t vertex = {
                .position = { p.pos[0], p.pos[1] }, .size = p.size * rend->scale,
                .color = { p.color[0], p.color[1], p.color[2], p.color[3] },
            };
            if (painter->point_motion) {
                const float *motion = painter->point_motion[i];
                ((moving_point_vertex_t *)vertices)[i] = (moving_point_vertex_t) {
                    .point = vertex, .motion = {motion[0], motion[1]},
                };
            } else {
                ((point_vertex_t *)vertices)[i] = vertex;
            }
        }
    }
    item->buf.nb += n;
}

void render_points_3d(renderer_t *rend, const painter_t *painter,
                      int n, const point_3d_t *points)
{
    item_t *item;
    int i;
    const int MAX_POINTS = 4096;
    double depth;
    point_3d_t p;

    if (n > MAX_POINTS) {
        LOG_E("Try to render more than %d points: %d", MAX_POINTS, n);
        n = MAX_POINTS;
    }

    item = get_item(rend, ITEM_POINTS_3D, n, 0, NULL);
    if (item && item->points.halo != painter->points_halo)
        item = NULL;
    if (item && item->flags != painter->flags)
        item = NULL;

    if (!item) {
        item = calloc(1, sizeof(*item));
        item->type = ITEM_POINTS_3D;
        item->flags = painter->flags;
        gl_buf_alloc(&item->buf, &POINTS_3D_BUF, MAX_POINTS);
        vec4_to_float(painter->color, item->color);
        item->points.halo = painter->points_halo;
        DL_APPEND(rend->items, item);
    }

    for (i = 0; i < n; i++) {
        p = points[i];
        gl_buf_3f(&item->buf, -1, ATTR_POS, VEC3_SPLIT(p.pos));
        gl_buf_1f(&item->buf, -1, ATTR_SIZE, p.size * rend->scale);
        gl_buf_4i(&item->buf, -1, ATTR_COLOR, VEC4_SPLIT(p.color));
        gl_buf_next(&item->buf);

        depth = vec3_norm(p.pos);
        rend->depth_min = fmin(rend->depth_min, depth);
        rend->depth_max = fmax(rend->depth_max, depth);
    }
}

/*
 * Function: get_grid
 * Compute an uv_map grid, and cache it if possible.
 */
static int release_grid(void *grid)
{
    free(grid);
    return 0;
}

static const double (*get_grid(renderer_t *rend,
                               const uv_map_t *map, int split,
                               bool *should_delete))[4]
{
    int n = split + 1;
    double (*grid)[4];
    struct {
        int order;
        int pix;
        int split;
        int swapped;
        double transform[4][4];
    } key = { .order = map->order, .pix = map->pix,
              .split = split, .swapped = map->swapped };
    bool can_cache = map->type == UV_MAP_HEALPIX && map->at_infinity;
    size_t key_size = offsetof(typeof(key), transform);

    *should_delete = !can_cache;
    if (can_cache) {
        // The same tile can be oriented differently in the sky and panorama.
        if (map->transf) {
            memcpy(key.transform, map->transf, sizeof(key.transform));
            key_size += sizeof(key.transform);
        }
        if (!rend->grid_cache)
            rend->grid_cache = cache_create(GRID_CACHE_SIZE, 1);
        grid = cache_get(rend->grid_cache, &key, key_size);
        if (grid)
            return grid;
    }

    grid = malloc(n * n * sizeof(*grid));
    uv_map_grid(map, split, grid, NULL);

    if (can_cache) {
        cache_add(rend->grid_cache, &key, key_size,
                  grid, sizeof(*grid) * n * n, release_grid);
    }

    return grid;
}

static void quad_planet(
                 renderer_t          *rend,
                 const painter_t     *painter,
                 int                 frame,
                 int                 grid_size,
                 const uv_map_t      *map)
{
    item_t *item;
    int n, i, j, k;
    double p[4], normal[4] = {0}, depth;

    // Positions of the triangles in the quads.
    const int INDICES[6][2] = { {0, 0}, {0, 1}, {1, 0},
                                {1, 1}, {1, 0}, {0, 1} };
    n = grid_size + 1;

    assert(painter->flags & PAINTER_ENABLE_DEPTH);
    item = calloc(1, sizeof(*item));
    item->type = ITEM_PLANET;
    gl_buf_alloc(&item->buf, &PLANET_BUF, n * n * 4);
    gl_buf_alloc(&item->indices, &INDICES_BUF, n * n * 6);
    vec4_to_float(painter->color, item->color);
    item->flags = painter->flags;
    item->planet.shadow_color_tex = painter->planet.shadow_color_tex;
    item->planet.lunar = painter->planet.lunar;
    item->planet.shadow_spheres_nb = painter->planet.shadow_spheres_nb;
    for (i = 0; i < painter->planet.shadow_spheres_nb; i++) {
        vec4_to_float(painter->planet.shadow_spheres[i],
                      item->planet.shadow_spheres[i]);
    }
    vec4_to_float(*painter->planet.sun, item->planet.sun);

    // Set textures.
    item->tex = painter->textures[PAINTER_TEX_COLOR].tex ?: rend->white_tex;
    mat3_to_float(painter->textures[PAINTER_TEX_COLOR].mat,
                  item->planet.tex_transf);
    item->tex->ref++;
    // Only support POT textures for planets.
    assert(item->tex->w == item->tex->tex_w &&
           item->tex->h == item->tex->tex_h);

    for (i = 0; i < n; i++)
    for (j = 0; j < n; j++) {
        vec3_set(p, (double)j / grid_size, (double)i / grid_size, 1.0);
        gl_buf_2f(&item->buf, -1, ATTR_TEX_POS, p[0], p[1]);
        uv_map(map, p, p, normal);
        assert(p[3] == 1.0); // Planet can never be at infinity.

        gl_buf_3f(&item->buf, -1, ATTR_NORMAL, VEC3_SPLIT(normal));

        gl_buf_3f(&item->buf, -1, ATTR_MPOS, VEC3_SPLIT(p));
        convert_framev4(painter->obs, frame, FRAME_VIEW, p, p);

        depth = vec3_norm(p);
        rend->depth_min = fmin(rend->depth_min, depth);
        rend->depth_max = fmax(rend->depth_max, depth);

        gl_buf_3f(&item->buf, -1, ATTR_POS, VEC3_SPLIT(p));
        gl_buf_4i(&item->buf, -1, ATTR_COLOR, 255, 255, 255, 255);
        gl_buf_next(&item->buf);
    }

    for (i = 0; i < grid_size; i++)
    for (j = 0; j < grid_size; j++) {
        for (k = 0; k < 6; k++) {
            gl_buf_1i(&item->indices, -1, 0,
                      (INDICES[k][1] + i) * n + (INDICES[k][0] + j));
            gl_buf_next(&item->indices);
        }
    }
    DL_APPEND(rend->items, item);
}

static void append_quad_indices(gl_buf_t *indices, int grid_size, int offset)
{
    const int n = grid_size + 1;
    uint16_t *output = gl_buf_at(indices, indices->nb, 0);
    for (int i = 0; i < grid_size; i++) {
        for (int j = 0; j < grid_size; j++) {
            const int c = offset + i * n + j;
            *output++ = c;
            *output++ = c + n;
            *output++ = c + 1;
            *output++ = c + n + 1;
            *output++ = c + 1;
            *output++ = c + n;
        }
    }
    indices->nb += 6 * grid_size * grid_size;
}

static int release_observed_mesh(void *data)
{
    observed_mesh_t *mesh = data;
    if (mesh->references) return CACHE_KEEP;
    GL(glDeleteBuffers(1, &mesh->vertices));
    GL(glDeleteBuffers(1, &mesh->indices));
    free(mesh);
    return 0;
}

// A panorama tile has fixed directions and UVs as the camera moves.
// HEALPix fallback tiles can reuse the same geometry with different texture UVs.
static observed_mesh_t *get_observed_mesh(renderer_t *rend, const painter_t *painter,
                                         const uv_map_t *map, int split, texture_t *tex)
{
    struct {
        int order, pix, split, swapped;
        const terrain_profile_t *terrain;
        double limb_z;
        int texture_size[4];
        double transform[4][4], uv[3][3];
    } key;
    memset(&key, 0, sizeof(key));
    if (painter->flags & PAINTER_TERRAIN) key.terrain = painter->terrain;
    if (key.terrain) key.limb_z = painter->obs->limb.apparent_z;
    key.order = map->order;
    key.pix = map->pix;
    key.split = split;
    key.swapped = map->swapped;
    if (map->transf) memcpy(key.transform, map->transf, sizeof(key.transform));
    key.texture_size[0] = tex->w;
    key.texture_size[1] = tex->h;
    key.texture_size[2] = tex->tex_w;
    key.texture_size[3] = tex->tex_h;
    memcpy(key.uv, painter->textures[PAINTER_TEX_COLOR].mat, sizeof(key.uv));
    if (!rend->observed_mesh_cache)
        rend->observed_mesh_cache = cache_create(OBSERVED_MESH_CACHE_SIZE, 1);
    observed_mesh_t *mesh = cache_get(rend->observed_mesh_cache, &key, sizeof(key));
    if (mesh) return mesh;

    const int n = split + 1;
    bool free_grid;
    const double (*grid)[4] = get_grid(rend, map, split, &free_grid);
    gl_buf_t vertices, indices;
    gl_buf_alloc(&vertices, &TEXTURE_BUF, n * n);
    gl_buf_alloc(&indices, &INDICES_BUF, 6 * split * split);
    for (int i = 0; i < n; i++) {
        for (int j = 0; j < n; j++) {
            const double *p = grid[i * n + j];
            double z = p[2], scale = 1;
            if (key.terrain && fabs(z) < TERRAIN_Z_LIMIT) {
                const double lift = terrain_lift(key.terrain, key.limb_z, p[0], p[1]);
                z = terrain_height(z, lift);
                scale = sqrt((1 - z * z) / (1 - p[2] * p[2]));
            }
            gl_buf_3f(&vertices, -1, ATTR_POS, p[0] * scale, p[1] * scale, z);
            double uv[3] = {(double)j / split, (double)i / split, 1.0};
            mat3_mul_vec3(key.uv, uv, uv);
            gl_buf_2f(&vertices, -1, ATTR_TEX_POS,
                uv[0] * tex->w / tex->tex_w, uv[1] * tex->h / tex->tex_h);
            gl_buf_next(&vertices);
        }
    }
    if (free_grid) free((void*)grid);
    append_quad_indices(&indices, split, 0);

    mesh = calloc(1, sizeof(*mesh));
    mesh->index_count = indices.nb;
    const int vertex_bytes = vertices.nb * vertices.info->size;
    const int index_bytes = indices.nb * indices.info->size;
    GL(glGenBuffers(1, &mesh->vertices));
    GL(glBindBuffer(GL_ARRAY_BUFFER, mesh->vertices));
    GL(glBufferData(GL_ARRAY_BUFFER, vertex_bytes, vertices.data, GL_STATIC_DRAW));
    GL(glGenBuffers(1, &mesh->indices));
    GL(glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, mesh->indices));
    GL(glBufferData(GL_ELEMENT_ARRAY_BUFFER, index_bytes, indices.data, GL_STATIC_DRAW));
    gl_buf_release(&vertices);
    gl_buf_release(&indices);
    cache_add(rend->observed_mesh_cache, &key, sizeof(key), mesh,
              sizeof(*mesh) + vertex_bytes + index_bytes, release_observed_mesh);
    return mesh;
}

void render_quad(renderer_t *rend, const painter_t *painter,
                 int frame, int grid_size, const uv_map_t *map)
{
    item_t *item;
    int n, i, j, ofs;
    double p[4], tex_pos[2], view[4];
    bool should_delete_grid;
    texture_t *tex = painter->textures[PAINTER_TEX_COLOR].tex;
    const bool atmosphere = painter->flags & PAINTER_ATMOSPHERE_SHADER;

    // Special case for planet shader.
    if (painter->flags & PAINTER_PLANET_SHADER)
        return quad_planet(rend, painter, frame, grid_size, map);

    if (!tex) tex = rend->white_tex;
    n = grid_size + 1;
    if (frame == FRAME_OBSERVED)
        memcpy(rend->observed_to_view, painter->obs->ro2v, sizeof(rend->observed_to_view));
    if (frame == FRAME_OBSERVED && map->type == UV_MAP_HEALPIX && map->at_infinity && !atmosphere) {
        observed_mesh_t *mesh = get_observed_mesh(rend, painter, map, grid_size, tex);
        mesh->references++;
        item = calloc(1, sizeof(*item));
        item->observed_mesh = mesh;
        if ((painter->flags & PAINTER_TERRAIN) && painter->surface_atlas) {
            item->surface_atlas = painter->surface_atlas;
            item->surface_atlas->ref++;
            item->surface_face = map->pix;
        }
        item->type = ITEM_TEXTURE;
        item->flags = painter->flags;
        item->tex = tex;
        tex->ref++;
        vec4_to_float(painter->color, item->color);
        DL_APPEND(rend->items, item);
        return;
    }

    if (atmosphere) {
        item = get_item(rend, ITEM_ATMOSPHERE,
                        n * n, grid_size * grid_size * 6, tex);
        if (item && (item->flags != painter->flags ||
                memcmp(item->atm.moon, painter->atm.moon, sizeof(item->atm.moon))))
            item = NULL;
        if (!item) {
            item = calloc(1, sizeof(*item));
            item->type = ITEM_ATMOSPHERE;
            gl_buf_alloc(&item->buf, &ATMOSPHERE_BUF, 256);
            gl_buf_alloc(&item->indices, &INDICES_BUF, 256 * 6);
            memcpy(item->atm.moon, painter->atm.moon, sizeof(item->atm.moon));
            DL_APPEND(rend->items, item);
        }
    } else {
        item = calloc(1, sizeof(*item));
        item->type = ITEM_TEXTURE;
        gl_buf_alloc(&item->buf, (painter->flags & PAINTER_SKY_CONTRAST) ?
                     &DIFFUSE_BUF : &TEXTURE_BUF, n * n);
        gl_buf_alloc(&item->indices, &INDICES_BUF, n * n * 6);
        DL_APPEND(rend->items, item);
    }

    ofs = item->buf.nb;
    if (!item->tex) {
        item->tex = tex;
        item->tex->ref++;
    }
    vec4_to_float(painter->color, item->color);
    item->flags = painter->flags;

    const double (*grid)[4] = get_grid(rend, map, grid_size, &should_delete_grid);
    if (atmosphere) {
        atmosphere_vertex_t *vertices = gl_buf_at(&item->buf, ofs, 0);
        for (int vertex = 0; vertex < n * n; vertex++) {
            vec3_to_float(grid[vertex], vertices[vertex].position);
            painter->atm.compute_sky(painter->atm.user, vertices[vertex].position,
                                     vertices[vertex].luminance, vertices[vertex].color);
        }
        item->buf.nb += n * n;
    } else {
        for (i = 0; i < n; i++) {
            for (j = 0; j < n; j++) {
                vec3_set(p, (double)j / grid_size, (double)i / grid_size, 1.0);
                mat3_mul_vec3(painter->textures[PAINTER_TEX_COLOR].mat, p, p);
                tex_pos[0] = p[0] * tex->w / tex->tex_w;
                tex_pos[1] = p[1] * tex->h / tex->tex_h;
                gl_buf_2f(&item->buf, -1, ATTR_TEX_POS, tex_pos[0], tex_pos[1]);
                convert_framev4(painter->obs, frame, FRAME_VIEW, grid[i * n + j], view);
                gl_buf_3f(&item->buf, -1, ATTR_POS, VEC3_SPLIT(view));
                if (item->flags & PAINTER_SKY_CONTRAST) {
                    double ray[3], beam[3];
                    convert_frame(painter->obs, frame, FRAME_OBSERVED_GEOM, true, grid[i * n + j], ray);
                    direct_beam(optical_path(ray[2], painter->obs->extinction, NULL), beam);
                    gl_buf_3f(&item->buf, -1, ATTR_COLOR, VEC3_SPLIT(beam));
                }
                gl_buf_next(&item->buf);
            }
        }
    }
    if (should_delete_grid) free((void*)grid);
    append_quad_indices(&item->indices, grid_size, ofs);
}

static void set_nvg_text_settings(
        renderer_t *rend, int font, float size, int effects)
{
    nvgFontFaceId(rend->vg, rend->fonts[font]);
    nvgFontSize(rend->vg, size);
    nvgTextLetterSpacing(rend->vg, size * 0.01);
    if (effects & TEXT_SPACED)
        nvgTextLetterSpacing(rend->vg, size * 0.308);
    if (effects & TEXT_SEMI_SPACED)
        nvgTextLetterSpacing(rend->vg, size * 0.075);
}

static void get_nvg_text_bounds(
        renderer_t *rend, const char* text, int align,
        const double pos[2], double bounds[4])
{
    float w, h, descender, fbounds[4];

    nvgSave(rend->vg);
    // First determine the actual text block width
    nvgTextAlign(rend->vg, NVG_ALIGN_TOP | NVG_ALIGN_LEFT);
    nvgTextBoxBounds(rend->vg, 0, 0, 10000, text, NULL, fbounds);

    // Compute bounds taking alignment into account.
    nvgTextMetrics(rend->vg, NULL, &descender, NULL);
    fbounds[0] = floorf(fbounds[0]);
    // Artificially adds a margin equals to "descender" above the top of the
    // font to get something closer to the Qt renderer.
    fbounds[1] = floorf(fbounds[1]);
    fbounds[2] = ceilf(fbounds[2]);
    fbounds[3] = ceilf(fbounds[3] -  descender);
    w = fbounds[2] - fbounds[0] + 1;
    h = fbounds[3] - fbounds[1];
    if (align & ALIGN_RIGHT)    fbounds[0] += -w;
    if (align & ALIGN_CENTER)   fbounds[0] += -w / 2;
    if (align & ALIGN_BOTTOM)   fbounds[1] += -h;
    if (align & ALIGN_MIDDLE)   fbounds[1] += -h / 2;
    if (align & ALIGN_BASELINE) fbounds[1] += -h - descender;
    bounds[0] = floor(fbounds[0] + pos[0]);
    bounds[1] = floor(fbounds[1] + pos[1]);
    bounds[2] = bounds[0] + w;
    bounds[3] = bounds[1] + h;
    nvgRestore(rend->vg);
}

// Render text using nanovg.
static void text_using_nanovg(renderer_t *rend,
                              const painter_t *painter,
                              const char *text,
                              const double pos[2], int align, int effects,
                              double size, const double color[4], double angle,
                              double bounds[4])
{
    item_t *item;
    int font = (effects & TEXT_BOLD) ? FONT_BOLD : FONT_REGULAR;
    char buf[128];

    if (strlen(text) >= sizeof(item->text.text)) {
        LOG_W("Text too large: %s", text);
        return;
    }

    if (!bounds) {
        item = calloc(1, sizeof(*item));
        item->type = ITEM_TEXT;
        item->flags = painter->flags;
        vec4_to_float(color, item->color);
        item->color[0] = clamp(item->color[0], 0.0, 1.0);
        item->color[1] = clamp(item->color[1], 0.0, 1.0);
        item->color[2] = clamp(item->color[2], 0.0, 1.0);
        item->color[3] = clamp(item->color[3], 0.0, 1.0);
        vec2_to_float(pos, item->text.pos);
        item->text.size = size;
        item->text.align = align;
        item->text.effects = effects;
        item->text.angle = angle;
        if (effects & TEXT_UPPERCASE || effects & TEXT_SMALL_CAP) {
            // Emulate Small Cap effect by doing regular capitalize
            u8_upper(item->text.text, text, sizeof(item->text.text));
        } else {
            snprintf(item->text.text, sizeof(item->text.text), "%s", text);
        }
        DL_APPEND(rend->items, item);
    }
    if (bounds) {
        if (effects & TEXT_UPPERCASE || effects & TEXT_SMALL_CAP) {
            // Emulate Small Cap effect by doing regular capitalize
            u8_upper(buf, text, sizeof(buf));
        } else {
            snprintf(buf, sizeof(buf), "%s", text);
        }

        nvgSave(rend->vg);
        set_nvg_text_settings(rend, font, size, effects);
        get_nvg_text_bounds(rend, buf, align, pos, bounds);
        nvgRestore(rend->vg);

    }
}

void render_text(renderer_t *rend, const painter_t *painter,
                 const char *text, const double win_pos[2],
                 const double view_pos[3],
                 int align, int effects, double size,
                 const double color[4], double angle,
                 double bounds[4])
{
    assert(win_pos);
    assert(size);

    // Prevent overflow in nvg.
    if (fabs(win_pos[0]) > 100000 || fabs(win_pos[1]) > 100000) {
        LOG_W_ONCE("Render text far outside screen: %s, %f %f",
                   text, win_pos[0], win_pos[1]);
        if (bounds) {
            bounds[0] = win_pos[0];
            bounds[1] = win_pos[1];
        }
        return;
    }

    text_using_nanovg(rend, painter, text, win_pos, align, effects, size,
                      color, angle, bounds);
}

static void set_sky_step(gl_shader_t *shader, const renderer_t *rend)
{
    const float step[] = {1.f / rend->fb_size[0], 1.f / rend->fb_size[1]};
    gl_update_uniform(shader, "u_sky_step", step);
}

static void set_point_uniforms(gl_shader_t *shader, const item_t *item)
{
    gl_update_uniform(shader, "u_color", item->color);
    if (!(item->flags & PAINTER_STELLAR_PSF)) {
        gl_update_uniform(shader, "u_core_size", 1.0 / item->points.halo);
    }
    if (item->buf.info == &STAR_POINTS_BUF)
        gl_update_uniform(shader, "u_spike_time", prototype_spike_time());
}

static void item_points_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;

    if (item->buf.nb <= 0) {
        LOG_W("Empty point buffer");
        return;
    }

    shader_define_t defines[] = {
        {"STELLAR", (item->flags & PAINTER_STELLAR_PSF) != 0},
        {"MOTION", item->buf.info == &MOVING_POINTS_BUF},
        {"STAR", item->buf.info == &STAR_POINTS_BUF},
        {},
    };
    shader = shader_get("points", defines, ATTR_NAMES, init_shader);
    GL(glUseProgram(shader->prog));

    GL(glEnable(GL_BLEND));
    GL(glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE, GL_ZERO, GL_ONE));

    if (item->flags & PAINTER_ENABLE_DEPTH)
        GL(glEnable(GL_DEPTH_TEST));
    else
        GL(glDisable(GL_DEPTH_TEST));

    GL(glBindBuffer(GL_ARRAY_BUFFER, rend->vertex_buffer));
    GL(glBufferData(GL_ARRAY_BUFFER, item->buf.nb * item->buf.info->size,
                    item->buf.data, GL_STREAM_DRAW));

    set_point_uniforms(shader, item);

    gl_buf_enable(&item->buf);
    GL(glDrawArrays(GL_POINTS, 0, item->buf.nb));
    gl_buf_disable(&item->buf);

    GL(glDisable(GL_DEPTH_TEST));
}

static void item_points_3d_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;
    projection_t proj;

    if (item->buf.nb <= 0)
        return;

    shader_define_t defines[] = {
        {"IS_3D", true},
        {"STELLAR", (item->flags & PAINTER_STELLAR_PSF) != 0},
        {}
    };

    shader = shader_get("points", defines, ATTR_NAMES, init_shader);
    GL(glUseProgram(shader->prog));

    GL(glEnable(GL_BLEND));
    GL(glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE, GL_ZERO, GL_ONE));

    if (item->flags & PAINTER_ENABLE_DEPTH)
        GL(glEnable(GL_DEPTH_TEST));
    else
        GL(glDisable(GL_DEPTH_TEST));
    GL(glDepthMask(GL_FALSE));

    GL(glBindBuffer(GL_ARRAY_BUFFER, rend->vertex_buffer));
    GL(glBufferData(GL_ARRAY_BUFFER, item->buf.nb * item->buf.info->size,
                    item->buf.data, GL_STREAM_DRAW));

    set_point_uniforms(shader, item);

    proj = rend_get_proj(rend, item->flags);
    gl_update_uniform_mat4(shader, "u_proj_mat", proj.mat);

    gl_buf_enable(&item->buf);
    GL(glDrawArrays(GL_POINTS, 0, item->buf.nb));
    gl_buf_disable(&item->buf);

    GL(glDisable(GL_DEPTH_TEST));
}

static void draw_buffer(renderer_t *rend, const gl_buf_t *buf,
                        const gl_buf_t *indices, GLuint gl_mode)
{
    GL(glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, rend->index_buffer));
    GL(glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                    indices->nb * indices->info->size,
                    indices->data, GL_STREAM_DRAW));

    GL(glBindBuffer(GL_ARRAY_BUFFER, rend->vertex_buffer));
    GL(glBufferData(GL_ARRAY_BUFFER, buf->nb * buf->info->size,
                    buf->data, GL_STREAM_DRAW));

    gl_buf_enable(buf);
    GL(glDrawElements(gl_mode, indices->nb, GL_UNSIGNED_SHORT, 0));
    gl_buf_disable(buf);
}

static void item_lines_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;
    float win_size[2] = {rend->fb_size[0] / rend->scale,
                         rend->fb_size[1] / rend->scale};
    projection_t proj;

    shader_define_t defines[] = {
        {}
    };
    shader = shader_get("lines", defines, ATTR_NAMES, init_shader);
    GL(glUseProgram(shader->prog));

    GL(glEnable(GL_BLEND));
    GL(glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA,
                           GL_ZERO, GL_ONE));
    if (item->flags & PAINTER_ENABLE_DEPTH)
        GL(glEnable(GL_DEPTH_TEST));

    gl_update_uniform(shader, "u_line_width", GUIDE_WIDTH);
    gl_update_uniform(shader, "u_pixel_scale", rend->scale);
    gl_update_uniform(shader, "u_color", item->color);
    gl_update_uniform(shader, "u_win_size", win_size);

    proj = rend_get_proj(rend, item->flags);
    gl_update_uniform_mat4(shader, "u_proj_mat", proj.mat);

    draw_buffer(rend, &item->buf, &item->indices, GL_TRIANGLES);
    GL(glDisable(GL_DEPTH_TEST));
}

// NanoVG blends directly into the linear scene. Decode its text colors
// just as scene_light.glsl does for lines and texture-backed text.
static float srgb_to_linear(float code)
{
    return code <= 0.04045f ? code / 12.92f :
           powf((code + 0.055f) / 1.055f, 2.4f);
}

static void item_text_render(renderer_t *rend, const item_t *item)
{
    int font = (item->text.effects & TEXT_BOLD) ? FONT_BOLD : FONT_REGULAR;
    double pos[2] = {0, 0};
    float descender;
    float w;
    double bounds[4];

    nvgBeginFrame(rend->vg, rend->fb_size[0] / rend->scale,
                            rend->fb_size[1] / rend->scale, rend->scale);
    nvgSave(rend->vg);
    nvgTranslate(rend->vg, roundf(item->text.pos[0]),
                           roundf(item->text.pos[1]));
    nvgRotate(rend->vg, item->text.angle);
    nvgFillColor(rend->vg, nvgRGBAf(srgb_to_linear(item->color[0]),
                                    srgb_to_linear(item->color[1]),
                                    srgb_to_linear(item->color[2]),
                                    item->color[3]));

    set_nvg_text_settings(rend, font, item->text.size, item->text.effects);
    get_nvg_text_bounds(rend, item->text.text, item->text.align, pos, bounds);
    w = bounds[2] - bounds[0];

    nvgTextAlign(rend->vg, NVG_ALIGN_TOP |
                 (item->text.align & (NVG_ALIGN_LEFT | NVG_ALIGN_RIGHT |
                                      NVG_ALIGN_CENTER)));

    // Render in multi-line using the previously computed line width
    nvgTextMetrics(rend->vg, NULL, &descender, NULL);
    // Re-add the "descender" extra offset that was applied on the bounding
    // box to simulate an extra space above the font, so that the font is
    // properly aligned.
    nvgTextBox(rend->vg, bounds[0], roundf(bounds[1] - descender), w,
            item->text.text, NULL);

    nvgRestore(rend->vg);
    nvgEndFrame(rend->vg);
}

static void draw_observed_mesh(gl_shader_t *shader, renderer_t *rend, const observed_mesh_t *mesh)
{
    gl_update_uniform_mat3(shader, "u_observed_to_view", rend->observed_to_view);
    GL(glBindBuffer(GL_ARRAY_BUFFER, mesh->vertices));
    GL(glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, mesh->indices));
    const gl_buf_t layout = { .info = &TEXTURE_BUF };
    gl_buf_enable(&layout);
    GL(glDrawElements(GL_TRIANGLES, mesh->index_count, GL_UNSIGNED_SHORT, 0));
    gl_buf_disable(&layout);
}

static void bind_dome_texture(GLuint *texture, const sky_dome_t *pixels, bool update)
{
    if (!*texture) {
        GL(glGenTextures(1, texture));
        GL(glBindTexture(GL_TEXTURE_2D, *texture));
        GL(glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT));
        GL(glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE));
        GL(glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR));
        GL(glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR));
        GL(glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F_EXT, DOME_COLUMNS, DOME_ROWS,
                        0, GL_RGBA, GL_FLOAT, NULL));
    } else {
        GL(glBindTexture(GL_TEXTURE_2D, *texture));
    }
    if (update) {
        GL(glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, DOME_COLUMNS, DOME_ROWS,
                           GL_RGBA, GL_FLOAT, pixels));
    }
}

// Both layers share the same view-independent revision. Only daylight
// terrain needs the incident field. No additional full-screen target.
static void bind_scattering_dome(renderer_t *rend)
{
    float azimuth;
    const sky_dome_t *incident;
    const sky_dome_t *pixels = prototype_scattering_dome(&azimuth, &incident);
    const bool update = rend->dome_revision != prototype_field_revision();
    if (pixels && incident && update) {
        GL(glActiveTexture(GL_TEXTURE2));
        bind_dome_texture(&rend->incident_dome, incident, true);
    }
    GL(glActiveTexture(GL_TEXTURE0));
    if (!pixels) {
        rend->dome_uv[1] = 0;
        GL(glBindTexture(GL_TEXTURE_2D, rend->white_tex->id));
        return;
    }
    bind_dome_texture(&rend->scattering_dome, pixels, update);
    rend->dome_revision = prototype_field_revision();
    rend->dome_uv[0] = 0.5 / DOME_COLUMNS - azimuth / (2 * M_PI);
    rend->dome_uv[1] = (DOME_ROWS - 1.0) / DOME_ROWS;
}

static void item_atmosphere_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;
    projection_t proj;

    shader_define_t defines[] = {
        {}
    };
    shader = shader_get("atmosphere", defines, ATTR_NAMES, init_shader);
    GL(glUseProgram(shader->prog));

    gl_update_uniform(shader, "u_dome_uv", rend->dome_uv);
    GL(glEnable(GL_CULL_FACE));
    GL(glCullFace(GL_BACK));

    // The atmosphere is its own layer. RGB holds linear sky light and
    // alpha carries the local gain for faint extended emission.
    if (color_is_white(item->color)) {
        GL(glDisable(GL_BLEND));
    } else {
        GL(glEnable(GL_BLEND));
        GL(glBlendFuncSeparate(GL_CONSTANT_COLOR, GL_ONE, GL_CONSTANT_ALPHA,
                               GL_ONE_MINUS_CONSTANT_ALPHA));
        GL(glBlendColor(item->color[0] * item->color[3],
                        item->color[1] * item->color[3],
                        item->color[2] * item->color[3],
                        item->color[3]));
    }

    gl_update_uniform(shader, "u_color", item->color);
    gl_update_uniform(shader, "u_moon", item->atm.moon);
    const celestial_beam_t *lunar = prototype_moon_beam();
    // The flare already includes visual transmission. Apply its tint only.
    float tint[3];
    const double chroma = prototype_moon_chroma();
    for (int i = 0; i < 3; i++)
        tint[i] = mix(1, lunar->rgb[i] / lunar->transmission, chroma);
    gl_update_uniform(shader, "u_moon_tint", tint);
    const glare_response_t gain = prototype_surface_illumination()->disk.gain;
    const float response[] = {gain.floor, gain.span, gain.slope};
    gl_update_uniform(shader, "u_glare_response", response);
    const tonemapper_t *tone = &core->tonemapper;
    gl_update_uniform(shader, "u_sky_exposure", tone->exposure / 2.0);
    gl_update_uniform(shader, "u_flash_gain", tone->exposure / log1p(tone->p * tone->lwmax));
    gl_update_uniform(shader, "u_flash_scale", tone->p * 0.08 * 0.41);

    proj = rend_get_proj(rend, item->flags);
    gl_update_uniform_mat4(shader, "u_proj_mat", proj.mat);

    gl_update_uniform_mat3(shader, "u_observed_to_view", rend->observed_to_view);
    draw_buffer(rend, &item->buf, &item->indices, GL_TRIANGLES);
    GL(glCullFace(GL_BACK));
}

static void set_scene_meter(gl_shader_t *shader, const sky_exposure_t *meter)
{
    const float settings[] = {meter->daylight_weight, meter->inverse_grey,
                              core->tonemapper.exposure / 2.0};
    gl_update_uniform(shader, "u_meter", settings);
}

static void set_surface_light(renderer_t *rend, gl_shader_t *shader, const item_t *item)
{
    const surface_illumination_t *field = prototype_surface_illumination();
    gl_update_uniform(shader, "u_terrain_chroma", field->terrain.chroma);
    if (!item->surface_atlas) return;
    GL(glActiveTexture(GL_TEXTURE1));
    GL(glBindTexture(GL_TEXTURE_2D, item->surface_atlas->id));
    GL(glActiveTexture(GL_TEXTURE2));
    GL(glBindTexture(GL_TEXTURE_2D, rend->incident_dome));
    GL(glActiveTexture(GL_TEXTURE0));
    const float face[] = {item->surface_face % 4, item->surface_face / 4};
    gl_update_uniform(shader, "u_face", face);
    gl_update_uniform(shader, "u_dome_uv", rend->dome_uv);
    set_scene_meter(shader, &field->meter);
    gl_update_uniform_vec3(shader, "u_direct", field->beam);
    gl_update_uniform_vec3(shader, "u_indirect", field->sky);
    gl_update_uniform_vec3(shader, "u_sun_dir", field->sun_dir);
    gl_update_uniform_vec3(shader, "u_depth", field->depth_per_km);
}

static void item_texture_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;
    projection_t proj;
    const bool diffuse_sky = (item->flags & PAINTER_SKY_CONTRAST) != 0;

    shader_define_t defines[] = {
        {"TEXTURE_LUMINANCE", item->tex->format == GL_LUMINANCE &&
                              !(item->flags & PAINTER_ADD)},
        {"OBSERVED_MESH", item->observed_mesh != NULL},
        {"SKY_CONTRAST", diffuse_sky},
        {"TERRAIN", (item->flags & PAINTER_TERRAIN) != 0},
        {"SURFACE", item->surface_atlas != NULL},
        {}
    };
    shader = shader_get("blit", defines, ATTR_NAMES, init_shader);

    GL(glUseProgram(shader->prog));

    GL(glActiveTexture(GL_TEXTURE0));
    GL(glBindTexture(GL_TEXTURE_2D, item->tex->id));
    GL(glEnable(GL_CULL_FACE));
    GL(glCullFace(GL_BACK));

    if (item->tex->format == GL_RGB && item->color[3] == 1.0 && !diffuse_sky) {
        GL(glDisable(GL_BLEND));
    } else {
        GL(glEnable(GL_BLEND));
        // blit.glsl already applies diffuse coverage in linear light.
        GL(glBlendFuncSeparate(diffuse_sky ? GL_ONE : GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA,
                               GL_ZERO, GL_ONE));
    }
    GL(glDisable(GL_DEPTH_TEST));

    if (item->flags & PAINTER_ADD) {
        GL(glEnable(GL_BLEND));
        if (color_is_white(item->color))
            GL(glBlendFunc(GL_ONE, GL_ONE));
        else {
            GL(glBlendFunc(GL_CONSTANT_COLOR, GL_ONE));
            GL(glBlendColor(item->color[0] * item->color[3],
                            item->color[1] * item->color[3],
                            item->color[2] * item->color[3],
                            item->color[3]));
        }
    }

    if (diffuse_sky) {
        set_sky_step(shader, rend);
        gl_update_uniform(shader, "u_chroma", prototype_diffuse_chroma());
    } else if (item->flags & PAINTER_TERRAIN) {
        set_surface_light(rend, shader, item);
    }
    gl_update_uniform(shader, "u_color", item->color);
    proj = rend_get_proj(rend, item->flags);
    gl_update_uniform_mat4(shader, "u_proj_mat", proj.mat);

    if (item->observed_mesh) draw_observed_mesh(shader, rend, item->observed_mesh);
    else draw_buffer(rend, &item->buf, &item->indices, GL_TRIANGLES);
    GL(glCullFace(GL_BACK));
}

static void item_planet_render(renderer_t *rend, const item_t *item)
{
    gl_shader_t *shader;
    bool is_moon;
    shader_define_t defines[] = {
        {"HAS_SHADOW", item->planet.shadow_spheres_nb > 0},
        {}
    };
    shader = shader_get("planet", defines, ATTR_NAMES, init_shader);

    GL(glUseProgram(shader->prog));

    GL(glActiveTexture(GL_TEXTURE0));
    GL(glBindTexture(GL_TEXTURE_2D, item->tex->id));

    GL(glActiveTexture(GL_TEXTURE2));
    if (item->planet.shadow_color_tex)
        GL(glBindTexture(GL_TEXTURE_2D, item->planet.shadow_color_tex->id));
    else
        GL(glBindTexture(GL_TEXTURE_2D, rend->white_tex->id));

    GL(glEnable(GL_CULL_FACE));
    GL(glCullFace(GL_BACK));

    is_moon = item->flags & PAINTER_IS_MOON;
    if (!is_moon && item->tex->format == GL_RGB && item->color[3] == 1.0) {
        GL(glDisable(GL_BLEND));
    } else {
        GL(glEnable(GL_BLEND));
        GL(glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA,
                               GL_ZERO, GL_ONE));
    }
    GL(glEnable(GL_DEPTH_TEST));
    GL(glDepthMask(GL_TRUE));

    // Set all uniforms.
    gl_update_uniform(shader, "u_color", item->color);
    gl_update_uniform(shader, "u_sun", item->planet.sun);
    const celestial_beam_t *beam = is_moon ? prototype_moon_beam() : prototype_sun_beam();
    const double *up = core->observer->ro2v[2];
    float vertical[] = {up[0], up[1], up[2], beam->center_z};
    gl_update_uniform(shader, "u_vertical", vertical);
    gl_update_uniform_vec3(shader, "u_beam", beam->rgb);
    gl_update_uniform_vec3(shader, "u_slope", beam->gradient[0]);
    gl_update_uniform_vec3(shader, "u_curve", beam->gradient[1]);
    if (is_moon) {
        const lunar_surface_t *moon = &item->planet.lunar;
        gl_update_uniform(shader, "u_lunar_light", moon->light);
        gl_update_uniform(shader, "u_lunar_disk", moon->disk);
        gl_update_uniform(shader, "u_lunar_axis", moon->axis);
        const float viewport[2] = {rend->fb_size[0], rend->fb_size[1]};
        gl_update_uniform(shader, "u_viewport", viewport);
        const surface_illumination_t *field = prototype_surface_illumination();
        const float sensitivity[] = {field->disk.threshold[0], field->disk.threshold[1], field->disk.daylight};
        set_scene_meter(shader, &field->meter);
        gl_update_uniform(shader, "u_lunar_response", sensitivity);
        gl_update_uniform_vec3(shader, "u_background", field->disk.background);
        const double transmission = prototype_moon_beam()->transmission;
        float chroma[2];
        for (int i = 0; i < 2; i++)
            chroma[i] = skycolor_surface(moon->light[i] * transmission);
        gl_update_uniform(shader, "u_lunar_chroma", chroma);
    }
    gl_update_uniform(shader, "u_is_moon", is_moon ? 1 : 0);
    gl_update_uniform(shader, "u_shadow_spheres_nb",
                      item->planet.shadow_spheres_nb);
    gl_update_uniform(shader, "u_shadow_spheres", item->planet.shadow_spheres);
    gl_update_uniform(shader, "u_tex_transf", item->planet.tex_transf);
    gl_update_uniform_mat4(shader, "u_proj_mat", rend->proj.mat);

    draw_buffer(rend, &item->buf, &item->indices, GL_TRIANGLES);
    GL(glCullFace(GL_BACK));
    GL(glDepthMask(GL_FALSE));
    GL(glDisable(GL_DEPTH_TEST));
}

// The catalog is a single background draw. Like the atmosphere, it has a
// fixed position in the frame and needs no per-frame render item allocation.
void render_milky_way(renderer_t *rend, double exposure)
{
    rend->milky_way_exposure = exposure;
}

#ifdef __EMSCRIPTEN__
static void draw_milky_way(const renderer_t *rend, const observer_t *obs)
{
    double transforms[2][3][3];
    mat3_mul(obs->rv2o, obs->rc2v, transforms[0]);
    mat3_copy(obs->ro2v, transforms[1]);
    EM_ASM({ Module.drawGalaxy($0, $1, $2, $3, $4, $5, $6, $7); },
           transforms, rend->proj.mat[0][0], rend->proj.mat[1][1],
           rend->milky_way_exposure, refraction_scale(obs->refa, obs->refb),
           obs->space ? -1.0 : obs->hm / 1000.0, SKY_REFERENCE_MAG,
           prototype_diffuse_chroma());
}
#endif

void render_sky_composite(renderer_t *rend, int flags)
{
#ifdef __EMSCRIPTEN__
    item_t *item = calloc(1, sizeof(*item));
    item->type = ITEM_SKY_COMPOSITE;
    item->flags = flags;
    DL_APPEND(rend->items, item);
#endif
}

static void rend_flush(renderer_t *rend)
{
    item_t *item, *tmp;

    // Compute depth range.
    if (rend->depth_min == DBL_MAX) {
        rend->depth_min = 0;
        rend->depth_max = 1;
    }
    rend->depth_min = fmax(rend->depth_min, 10 * DM2AU);

    // Add a small margin.  Note: we increase the max depth a lot since this
    // doesn't affect the precision that much and it fixes some errors with
    // far away points.
    rend->depth_min *= 0.99;
    rend->depth_max *= 2.00;
    proj_set_depth_range(&rend->proj, rend->depth_min, rend->depth_max);

#ifdef __EMSCRIPTEN__
    // Draw the atmosphere once, including directional glare and flashes.
    // Finish each target before starting the next on tile-based GPUs.
    EM_ASM({
        Module.beginAtmosphere($0, $1, $2);
    }, core->win_size[0], core->win_size[1], rend->scale);
    GL(glViewport(0, 0, rend->fb_size[0], rend->fb_size[1]));
    GL(glDisable(GL_DEPTH_TEST));
    bind_scattering_dome(rend);
    DL_FOREACH(rend->items, item) {
        if (item->type == ITEM_ATMOSPHERE) item_atmosphere_render(rend, item);
    }
    EM_ASM({ Module.beginScene(); });
#endif

    // Set default OpenGL state.
    // Make sure we clear everything.
    GL(glClearColor(0.0, 0.0, 0.0, 1.0));
    GL(glColorMask(true, true, true, true));
    GL(glDepthMask(true));
    GL(glStencilMask(0xff));
    GL(glClear(GL_COLOR_BUFFER_BIT |
               GL_DEPTH_BUFFER_BIT |
               GL_STENCIL_BUFFER_BIT));

    GL(glViewport(0, 0, rend->fb_size[0], rend->fb_size[1]));
    GL(glDepthMask(GL_FALSE));
    GL(glDisable(GL_DEPTH_TEST));
    GL(glDepthFunc(GL_LEQUAL));
    GL(glColorMask(true, true, true, false)); // Do not change the alpha.

#ifdef __EMSCRIPTEN__
    if (rend->milky_way_exposure > 0) draw_milky_way(rend, core->observer);
#endif

    // On OpenGL Desktop, we have to enable point sprite support.
#ifndef GLES2
    GL(glEnable(GL_PROGRAM_POINT_SIZE));
    GL(glEnable(GL_POINT_SPRITE));
#endif

    DL_FOREACH_SAFE(rend->items, item, tmp) {
        switch (item->type) {
        case ITEM_LINES:
            item_lines_render(rend, item);
            break;
        case ITEM_POINTS:
            item_points_render(rend, item);
            break;
        case ITEM_POINTS_3D:
            item_points_3d_render(rend, item);
            break;
        case ITEM_TEXTURE:
            item_texture_render(rend, item);
            break;
        case ITEM_ATMOSPHERE:
#ifndef __EMSCRIPTEN__
            item_atmosphere_render(rend, item);
#endif
            break;
        case ITEM_PLANET:
            item_planet_render(rend, item);
            break;
        case ITEM_TEXT:
            item_text_render(rend, item);
            break;
        case ITEM_SKY_COMPOSITE:
#ifdef __EMSCRIPTEN__
            {
                float disks[GLARE_DISKS][GLARE_STRIDE];
                const int count = prototype_disk_glare(&rend->proj, rend->scale, disks);
                const horizon_field_t *h = prototype_horizon();
                // The angular field is stationary when the camera moves.
                // Pass one compact view transform alongside its revision.
                float view[18];
                const observer_t *obs = core->observer;
                for (int i = 0; i < 9; i++)
                    view[i] = obs->ro2v[i/3][i%3];
                view[9] = rend->proj.mat[0][0];
                view[10] = rend->proj.mat[1][1];
                view[17] = item->flags & PAINTER_HIDE_BELOW_HORIZON ? obs->limb.apparent_z : -1;
                if (h) {
                    view[11] = h->dip_sine;
                    view[12] = h->nadir_distance;
                    view[13] = h->tangent_row;
                    view[14] = core->tonemapper.exposure / 2.0;
                    view[15] = h->mesh_step;
                    view[16] = h->horizon_width;
                }
                EM_ASM({
                    Module.compositeSky(HEAPF32, $0 >> 2, $1, $2 >> 2, $3,
                                        $4, $5, $6 >> 2);
                }, disks, count, h ? h->pixels : NULL, (unsigned)prototype_field_revision(),
                   h ? h->columns : 0, h ? h->rows : 0, view);
            }
#endif
            break;
        default:
            assert(false);
        }

        DL_DELETE(rend->items, item);
        texture_release(item->tex);
        texture_release(item->surface_atlas);
        if (item->observed_mesh) item->observed_mesh->references--;
        gl_buf_release(&item->buf);
        gl_buf_release(&item->indices);
        free(item);
    }
    // Reset to default OpenGL settings.
    GL(glDepthMask(GL_TRUE));
    GL(glColorMask(true, true, true, true));
}

void render_finish(renderer_t *rend)
{
    rend_flush(rend);
#ifdef __EMSCRIPTEN__
    const double *white = prototype_surface_illumination()->illuminant;
    EM_ASM({ Module.presentScene($0,$1,$2); }, white[0], white[1], white[2]);
#endif
}

void render_line(renderer_t *rend, const painter_t *painter,
                 const double line[2][3], const double win[2][3])
{
    // A quad extends half a framebuffer pixel beyond either edge for coverage.
    const int SIZE = 2048;
    float color[4];
    vec4_to_float(painter->color, color);
    item_t *item = get_item(rend, ITEM_LINES, 4, 6, NULL);
    if (item && memcmp(item->color, color, sizeof(color))) item = NULL;
    if (item && item->flags != painter->flags)
        item = NULL;

    if (!item) {
        item = calloc(1, sizeof(*item));
        item->type = ITEM_LINES;
        item->flags = painter->flags;
        gl_buf_alloc(&item->buf, &LINES_BUF, SIZE);
        gl_buf_alloc(&item->indices, &INDICES_BUF, SIZE);
        memcpy(item->color, color, sizeof(color));
        DL_APPEND(rend->items, item);
    }

    const double half = 0.5 * (GUIDE_WIDTH + 1.0 / rend->scale);
    double normal[2] = {win[0][1] - win[1][1], win[1][0] - win[0][0]};
    if (vec2_norm2(normal) <= DBL_MIN) return;
    vec2_normalize(normal, normal);
    const int offset = item->buf.nb;
    for (int i = 0; i < 2; i++) {
        for (int side = -1; side <= 1; side += 2) {
            double vertex[2];
            vec2_addk(win[i], normal, side * half, vertex);
            gl_buf_3f(&item->buf, -1, ATTR_POS, VEC3_SPLIT(line[i]));
            gl_buf_2f(&item->buf, -1, ATTR_WPOS, VEC2_SPLIT(vertex));
            gl_buf_2f(&item->buf, -1, ATTR_TEX_POS, 0, side * half);
            gl_buf_next(&item->buf);
        }
    }
    static const int indices[] = {0, 1, 2, 3, 2, 1};
    for (int i = 0; i < 6; i++) {
        gl_buf_1i(&item->indices, -1, 0, indices[i] + offset);
        gl_buf_next(&item->indices);
    }
}

static texture_t *create_white_texture(int w, int h)
{
    uint8_t *data;
    texture_t *tex;
    data = malloc(w * h * 3);
    memset(data, 255, w * h * 3);
    tex = texture_from_data(data, w, h, 3, 0, 0, w, h);
    free(data);
    return tex;
}

static int default_font(renderer_t *rend, const char *name, const char *url)
{
    int size;
    unsigned char *data = (unsigned char*)asset_get_data(url, &size);
    assert(data);
    return nvgCreateFontMem(rend->vg, name, data, size, 0);
}

static void set_default_fonts(renderer_t *rend)
{
    rend->fonts[FONT_REGULAR] = default_font(rend, "regular", "asset://font/NotoSans-Regular.ttf");
    rend->fonts[FONT_BOLD] = default_font(rend, "bold", "asset://font/NotoSans-Bold.ttf");
}

// NanoVG keeps a reference to the single buffer for the renderer lifetime.
// Only publish the new faces together, preserving both Latin fallbacks.
EMSCRIPTEN_KEEPALIVE
int prototype_install_label_font(unsigned char *data, int size)
{
    renderer_t *rend = (void*)core->rend;
    int regular = nvgCreateFontMem(rend->vg, "zh-regular", data, size, 0);
    if (regular < 0) return 0;
    int bold = nvgCreateFontMem(rend->vg, "zh-bold", data, size, 0);
    if (bold < 0) return 0;
    nvgAddFallbackFontId(rend->vg, regular, rend->fonts[FONT_REGULAR]);
    nvgAddFallbackFontId(rend->vg, bold, rend->fonts[FONT_BOLD]);
    rend->fonts[FONT_REGULAR] = regular;
    rend->fonts[FONT_BOLD] = bold;
    return 1;
}

#if DEBUG && defined(GL_DEBUG_OUTPUT)
static void debug_callback(GLenum source, GLenum type, GLuint id,
                           GLenum severity, GLsizei length,
                           const GLchar *message,
                           const void *user)
{
    LOG_D("Source: %s, Type:%s, Severity:%s, Id:%d, Msg:%s",
          gl_enum_str(source), gl_enum_str(type), gl_enum_str(severity),
          id, message);
}
#endif

renderer_t* render_create(void)
{
    renderer_t *rend;
    GLint range[2];

#ifdef WIN32
    glewInit();
#endif

    rend = calloc(1, sizeof(*rend));
    rend->white_tex = create_white_texture(16, 16);
    // Re-specify the streaming storage for each draw without allocating
    // and deleting WebGL buffer handles on every frame.
    GL(glGenBuffers(1, &rend->vertex_buffer));
    GL(glGenBuffers(1, &rend->index_buffer));
#ifdef GLES2
    rend->vg = nvgCreateGLES2(NVG_ANTIALIAS);
#else
    rend->vg = nvgCreateGL2(NVG_ANTIALIAS);
#endif

    set_default_fonts(rend);

    // Query the point size range.
    GL(glGetIntegerv(GL_ALIASED_POINT_SIZE_RANGE, range));
    if (range[1] < 32)
        LOG_W("OpenGL Doesn't support large point size!");

    // Enable GL debug messages.
    #if DEBUG && defined(GL_DEBUG_OUTPUT)
    {
        LOG_D("Enable GL debug output");
        GL(glEnable(GL_DEBUG_OUTPUT));
        GL(glDebugMessageCallback(debug_callback, NULL));
        GL(glDebugMessageControl(
                GL_DONT_CARE, GL_DONT_CARE, GL_DEBUG_SEVERITY_NOTIFICATION,
                0, NULL, GL_FALSE));
        // Ignore "Vertex shader in program 16 is being recompiled based on
        // GL state" messages for now.
        GL(glDebugMessageControl(
                GL_DEBUG_SOURCE_API, GL_DEBUG_TYPE_PERFORMANCE, GL_DONT_CARE,
                1, (const GLuint[]){131218}, GL_FALSE));
    }
    #endif

    return rend;
}
