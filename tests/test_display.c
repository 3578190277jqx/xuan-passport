#include <assert.h>
#include <stdio.h>
#include "../firmware/main/display_policy.h"

int main(void)
{
    xuan_display_t d = XUAN_DISPLAY_DEFAULT;
    assert(sizeof d == 4 && xuan_display_valid(d));
    assert(xuan_backlight(d, 49999) == 85);
    assert(xuan_backlight(d, 50000) == 15);
    assert(xuan_backlight(d, 59999) == 15);
    assert(xuan_backlight(d, 60000) == 0);
    assert(xuan_backlight(d, UINT32_MAX) == 0);
    d.brightness = 10;
    assert(xuan_backlight(d, 59999) == 10);
    assert(!xuan_rotation_due(d, UINT32_MAX, UINT32_MAX, false, false));
    xuan_cycle_setting(&d, 0);
    assert(d.mode == DISPLAY_DESK && xuan_backlight(d, UINT32_MAX) == 10);
    assert(!xuan_rotation_due(d, UINT32_MAX, UINT32_MAX, false, false));
    xuan_cycle_setting(&d, 0);
    assert(d.mode == DISPLAY_ROTATE && xuan_backlight(d, UINT32_MAX) == 10);
    assert(!xuan_rotation_due(d, 9999, 60000, false, false));
    assert(xuan_rotation_due(d, 10000, 10000, false, false));
    assert(!xuan_rotation_due(d, 10000, 29999, true, false));
    assert(xuan_rotation_due(d, 10000, 30000, true, false));
    assert(!xuan_rotation_due(d, 10000, 30000, true, true));
    uint32_t anchor = 0;
    for (uint32_t i = 1; i <= 1000; ++i) {
        uint32_t tick = 10000 * i + i % 500;
        anchor = xuan_rotation_anchor(d, anchor, tick, false);
        assert(anchor == i * 10000);
    }
    assert(xuan_rotation_anchor(d, 0, 10500, true) == 10500);
    assert(xuan_rotation_anchor(d, 0, 35000, false) == 35000);
    assert(xuan_rotation_anchor(d, UINT32_MAX - 5999u, 4220, false) == 4000);
    assert(xuan_legacy_video_id("抖音 1234567890123456789"));
    assert(!xuan_legacy_video_id("抖音 2026"));
    assert(!xuan_legacy_video_id("抖音 1234567890123456789 次播放"));
    assert(!xuan_legacy_video_id("小红书 1234567890123456789"));
    assert(!xuan_legacy_video_id(NULL));
    for (int latest = 0; latest <= 1; ++latest) {
        for (int page = -1; page <= 8; ++page) {
            int next = xuan_next_public_page(page, latest);
            assert(next == (page == 0 ? 1 : page == 1 && latest ? 2 : 0));
        }
    }
    xuan_cycle_setting(&d, 0);
    assert(d.mode == DISPLAY_PORTABLE);
    for (int row = 0; row < 4; ++row) {
        for (int i = 0; i < 24; ++i) {
            xuan_cycle_setting(&d, row);
            assert(xuan_display_valid(d));
        }
    }
    assert(d.brightness == 10 && d.off_seconds == 60 && d.dwell_seconds == 10);
    d.mode = DISPLAY_MODES;
    assert(!xuan_display_valid(d));
    d.mode = DISPLAY_DESK;
    d.brightness = 0;
    assert(!xuan_display_valid(d));
    d.brightness = 100;
    d.off_seconds = 29;
    assert(!xuan_display_valid(d));
    d.off_seconds = 30;
    d.dwell_seconds = 4;
    assert(!xuan_display_valid(d));
    puts("Display: dim, sleep, continuous mode, rotation, menu and settings validation passed");
}
