#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "board.h"

// RGB565, before the panel driver swaps byte order. Only one stripe is active.
enum {
    XUAN_SHOT_LINES = 20, XUAN_ROW_BYTES = LCD_HRES * 2,
    XUAN_SHOT_BYTES = XUAN_SHOT_LINES * XUAN_ROW_BYTES
};
_Static_assert(LCD_VRES % XUAN_SHOT_LINES == 0 && XUAN_SHOT_LINES < 32, "Check stripe dimensions");

typedef struct {
    uint8_t *pixels;
    int y;
    uint32_t rows;
} xuan_stripe_t;

// The requested invalidation always spans the full width. Ignore unrelated
// partial tiles, and accept a stripe split across multiple full-width flushes.
static inline bool xuan_copy_stripe(xuan_stripe_t *s, int x1, int y1, int x2, int y2, const uint8_t *src)
{
    if (!s->pixels || !src || x1 != 0 || x2 != LCD_HRES - 1 ||
        y1 < 0 || y2 >= LCD_VRES || s->y < 0 || s->y > LCD_VRES - XUAN_SHOT_LINES) return false;
    int start = y1 > s->y ? y1 : s->y;
    int end = y2 < s->y + XUAN_SHOT_LINES - 1 ? y2 : s->y + XUAN_SHOT_LINES - 1;
    if (start > end) return false;
    unsigned lines = (unsigned)(end - start + 1);
    memcpy(s->pixels + (start - s->y) * XUAN_ROW_BYTES,
           src + (start - y1) * XUAN_ROW_BYTES, lines * XUAN_ROW_BYTES);
    s->rows |= ((1u << lines) - 1) << (start - s->y);
    return s->rows == (1u << XUAN_SHOT_LINES) - 1;
}
