#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

// Read-only CW2017 measurements. A negative result is unavailable, never 0%.
typedef bool (*xuan_battery_read_fn)(void *ctx, uint8_t reg, uint8_t *out, size_t len);
typedef struct { int soc; int mv; } xuan_battery_sample_t;

static inline int xuan_battery_read_soc(xuan_battery_read_fn read, void *ctx)
{
    uint8_t data[2];
    if (!read || !read(ctx, 0x04, data, sizeof data) || data[0] > 100) return -1;
    return data[0];
}

static inline xuan_battery_sample_t xuan_battery_read(xuan_battery_read_fn read, void *ctx)
{
    xuan_battery_sample_t sample = {.soc = xuan_battery_read_soc(read, ctx), .mv = -1};
    uint8_t data[2];
    if (read && read(ctx, 0x02, data, sizeof data)) {
        // 14-bit big-endian voltage; 312.5 uV/count = 5/16 mV/count.
        unsigned raw = ((unsigned)(data[0] & 0x3f) << 8) | data[1];
        // Reject values outside the gauge's 2.5--4.9 V measurement range.
        if (raw >= 8000 && raw <= 15680) sample.mv = (int)((raw * 5 + 8) / 16);
    }
    return sample;
}

static inline void xuan_battery_report(xuan_battery_sample_t sample, char *out, size_t n)
{
    char soc[12] = "unknown", mv[12] = "unknown";
    if (sample.soc >= 0) snprintf(soc, sizeof soc, "%d", sample.soc);
    if (sample.mv >= 0) snprintf(mv, sizeof mv, "%d", sample.mv);
    snprintf(out, n, "#BATTERY soc=%s mv=%s", soc, mv);
}
