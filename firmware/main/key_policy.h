#ifndef XUAN_KEY_POLICY_H
#define XUAN_KEY_POLICY_H
#include <stdbool.h>
#include <stdint.h>

enum { K_NONE, K_UP, K_DOWN, K_OK, K_OK_LONG, K_DOWN_LONG, K_WAKE };
#define XUAN_HOLD_US 900000LL

typedef struct {
    int raw, held;
    unsigned samples;
    bool pending_short;
    int64_t pressed_us;
} xuan_keys_t;

// The ADC ladder must settle for three samples. DOWN and OK produce exactly
// one event: short on release or long at the threshold, never both.
static inline int xuan_key_update(xuan_keys_t *keys, int raw, int64_t now_us, bool awake)
{
    if (keys->raw != raw) {
        keys->raw = raw;
        keys->samples = 0;
    }
    if (keys->samples < 3) keys->samples++;
    if (keys->samples < 3) return K_NONE;

    if (raw == K_NONE) {
        int event = keys->pending_short ? keys->held : K_NONE;
        keys->held = K_NONE;
        keys->pending_short = false;
        return event;
    }
    if (keys->held == K_NONE) {
        keys->held = raw;
        if (!awake) return K_WAKE;
        if (raw != K_OK && raw != K_DOWN) return raw;
        keys->pending_short = true;
        keys->pressed_us = now_us;
    }
    if (raw == keys->held && keys->pending_short && now_us - keys->pressed_us >= XUAN_HOLD_US) {
        keys->pending_short = false;
        return raw == K_OK ? K_OK_LONG : K_DOWN_LONG;
    }
    return K_NONE;
}
#endif
