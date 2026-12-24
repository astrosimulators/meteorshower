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

#include <sys/time.h>

static const char *(*translate)(void *, const char *, const char *);

void sys_log(const char *msg)
{
    printf("%s\n", msg);
    fflush(stdout);
}

double sys_get_unix_time(void)
{
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return tv.tv_sec + tv.tv_usec / 1000. / 1000.;
}

const char *sys_translate(const char *domain, const char *str)
{
    return translate ? translate(NULL, domain, str) : str;
}

EMSCRIPTEN_KEEPALIVE
void sys_set_translate_function(
    const char *(*callback)(void *user, const char *domain, const char *str))
{
    translate = callback;
}
