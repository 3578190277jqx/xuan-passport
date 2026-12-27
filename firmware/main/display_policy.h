#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>

// Keep the four bytes together in NVS so a failed save cannot mix profiles.
enum { DISPLAY_PORTABLE, DISPLAY_DESK, DISPLAY_ROTATE, DISPLAY_MODES };
typedef struct {
    uint8_t mode, brightness, off_seconds, dwell_seconds;
} xuan_display_t;
#define XUAN_DISPLAY_DEFAULT {DISPLAY_PORTABLE, 85, 60, 10}

static const uint8_t xuan_brightness[] = {10, 25, 40, 60, 85, 100};
static const uint8_t xuan_off_times[] = {30, 60, 120, 180};
static const uint8_t xuan_dwell_times[] = {5, 10, 15, 30};

static inline uint8_t xuan_next_value(const uint8_t *choices, size_t count, uint8_t current)
{
    for (size_t i = 0; i < count; ++i)
        if (choices[i] > current) return choices[i];
    return choices[0];
}

static inline void xuan_cycle_setting(xuan_display_t *d, int row)
{
    switch (row) {
    case 0: d->mode = (d->mode + 1) % DISPLAY_MODES; break;
    case 1: d->brightness = xuan_next_value(xuan_brightness, sizeof xuan_brightness, d->brightness); break;
    case 2: d->off_seconds = xuan_next_value(xuan_off_times, sizeof xuan_off_times, d->off_seconds); break;
    case 3: d->dwell_seconds = xuan_next_value(xuan_dwell_times, sizeof xuan_dwell_times, d->dwell_seconds); break;
    }
}

static inline bool xuan_display_valid(xuan_display_t d)
{
    return d.mode < DISPLAY_MODES && d.brightness >= 10 && d.brightness <= 100 &&
           d.off_seconds >= 30 && d.off_seconds <= 180 &&
           d.dwell_seconds >= 5 && d.dwell_seconds <= 60;
}

// Dim to a low level for the last ten seconds. Continuous modes never
// switch off on a timer, but still use a separate privacy timeout.
static inline unsigned xuan_backlight(xuan_display_t d, uint32_t idle_ms)
{
    if (d.mode == DISPLAY_PORTABLE) {
        unsigned limit = d.off_seconds * 1000u;
        if (idle_ms >= limit) return 0;
        if (idle_ms >= limit - 10000 && d.brightness > 15) return 15;
    }
    return d.brightness;
}

static inline bool xuan_rotation_due(xuan_display_t d, uint32_t since_page_ms,
                                     uint32_t idle_ms, bool manual, bool blocked)
{
    return d.mode == DISPLAY_ROTATE && !blocked &&
           since_page_ms >= d.dwell_seconds * 1000u && (!manual || idle_ms >= 30000);
}

// Carry forward a normal timer tick's lateness. After a long pause or manual
// navigation, give the new page a full dwell instead of trying to catch up.
static inline uint32_t xuan_rotation_anchor(xuan_display_t d, uint32_t previous_ms,
                                            uint32_t now_ms, bool manual)
{
    uint32_t scheduled = previous_ms + d.dwell_seconds * 1000u;
    return !manual && now_ms - scheduled < 1000 ? scheduled : now_ms;
}

// Older Douyin collectors used the work id as a fallback title. Keep short
// numeric titles such as years. New services send an explicit titleKnown flag.
static inline bool xuan_legacy_video_id(const char *title)
{
    const char prefix[] = "抖音 ";
    if (!title || strncmp(title, prefix, sizeof prefix - 1)) return false;
    title += sizeof prefix - 1;
    size_t digits = strspn(title, "0123456789");
    return digits >= 16 && digits <= 20 && title[digits] == '\0';
}

// The only public slots are the overview, trends and latest published work.
static inline int xuan_next_public_page(int page_index, bool latest)
{
    if (page_index == 0) return 1;
    if (page_index == 1 && latest) return 2;
    return 0;
}
