#include <assert.h>
#include <stdio.h>
#include "../firmware/main/capture_policy.h"

int main(void)
{
    static uint8_t frame[LCD_VRES * XUAN_ROW_BYTES];
    static uint8_t buf[XUAN_SHOT_BYTES + 2];
    for (size_t i = 0; i < sizeof frame; ++i) frame[i] = (uint8_t)(i ^ (i >> 10));
    for (int y = 0; y < LCD_VRES; y += XUAN_SHOT_LINES) {
        memset(buf, 0xAB, sizeof buf);
        xuan_stripe_t s = {.pixels = buf + 1, .y = y};
        assert(!xuan_copy_stripe(&s, 1, y, LCD_HRES - 1, y + 19, frame));
        assert(!xuan_copy_stripe(&s, 0, y, LCD_HRES - 2, y + 19, frame));
        assert(!xuan_copy_stripe(&s, 0, -1, LCD_HRES - 1, y + 19, frame));
        assert(!xuan_copy_stripe(&s, 0, y, LCD_HRES - 1, LCD_VRES, frame));
        assert(!xuan_copy_stripe(&s, 0, y, LCD_HRES - 1, y + 19, NULL));
        assert(!s.rows);
        const uint8_t *start = frame + y * XUAN_ROW_BYTES;
        // Overlapping and out-of-order flushes must cover every requested row.
        assert(!xuan_copy_stripe(&s, 0, y + 10, LCD_HRES - 1, y + 19, start + 10 * XUAN_ROW_BYTES));
        assert(!xuan_copy_stripe(&s, 0, y + 10, LCD_HRES - 1, y + 19, start + 10 * XUAN_ROW_BYTES));
        assert(!xuan_copy_stripe(&s, 0, y, LCD_HRES - 1, y + 8, start));
        assert(xuan_copy_stripe(&s, 0, y + 9, LCD_HRES - 1, y + 11, start + 9 * XUAN_ROW_BYTES));
        assert(!memcmp(buf + 1, start, XUAN_SHOT_BYTES));
        assert(buf[0] == 0xAB && buf[sizeof buf - 1] == 0xAB);
        s.rows = 0;
        memset(buf + 1, 0, XUAN_SHOT_BYTES);
        assert(xuan_copy_stripe(&s, 0, 0, LCD_HRES - 1, LCD_VRES - 1, frame));
        assert(!memcmp(buf + 1, start, XUAN_SHOT_BYTES));
    }
    puts("Screenshot: RGB565 stripe boundaries, missing rows, overlap, ordering and clipping passed");
}
