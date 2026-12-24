/* SPDX-License-Identifier: AGPL-3.0-only */
#include "../engine/src/utils/gesture.h"

#include <assert.h>
#include <math.h>
#include <stdio.h>

typedef struct {
    int begins;
    int updates;
    int ends;
    double scale;
} pinch_record_t;

static int record_pinch(const gesture_t *gesture, void *user)
{
    pinch_record_t *record = user;
    if (gesture->state == GESTURE_BEGIN) record->begins++;
    if (gesture->state == GESTURE_UPDATE) record->updates++;
    if (gesture->state == GESTURE_END) record->ends++;
    record->scale = gesture->pinch;
    return 0;
}

int main(void)
{
    pinch_record_t record = {0};
    gesture_t pinch = {.type = GESTURE_PINCH, .callback = record_pinch};
    gesture_t *gestures[] = {&pinch};

    // A double-tap uses a single contact each time and never starts a pinch.
    for (int tap = 0; tap < 2; tap++) {
        gesture_on_mouse(1, gestures, 0, 1, 80, 100, &record);
        gesture_on_mouse(1, gestures, 0, 0, 80, 100, &record);
    }
    assert(record.begins == 0);

    // Small shifts and a displaced release do not turn a two-finger tap into zoom.
    gesture_on_mouse(1, gestures, 0, 1, 80, 100, &record);
    gesture_on_mouse(1, gestures, 1, 1, 180, 100, &record);
    gesture_on_mouse(1, gestures, 1, 1, 177, 101, &record);
    gesture_on_mouse(1, gestures, 1, 0, 160, 100, &record);
    gesture_on_mouse(1, gestures, 0, 0, 80, 100, &record);
    assert(record.begins == 0 && record.updates == 0 && record.ends == 0);

    // Deliberate pinching responds to movement and keeps the last scale on release.
    gesture_on_mouse(1, gestures, 0, 1, 80, 100, &record);
    gesture_on_mouse(1, gestures, 1, 1, 180, 100, &record);
    gesture_on_mouse(1, gestures, 1, 1, 160, 100, &record);
    assert(record.begins == 1 && record.updates == 1 && fabs(record.scale - 0.8) < 1e-9);
    gesture_on_mouse(1, gestures, 1, 0, 145, 100, &record);
    gesture_on_mouse(1, gestures, 0, 0, 80, 100, &record);
    assert(record.ends == 1 && fabs(record.scale - 0.8) < 1e-9);
    puts("Taps, pinch recognition, and pinch release checks passed.");
    return 0;
}
