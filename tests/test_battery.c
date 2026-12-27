#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "../firmware/main/battery_policy.h"

typedef struct {
    uint8_t soc[2], voltage[2];
    bool soc_ok, voltage_ok;
    unsigned calls;
} fixture_t;

static bool fake_read(void *ctx, uint8_t reg, uint8_t *out, size_t n) {
    fixture_t *f = ctx;
    assert(n == 2);
    ++f->calls;
    if (reg == 0x04) {
        memcpy(out, f->soc, n);
        return f->soc_ok;
    }
    assert(reg == 0x02);
    memcpy(out, f->voltage, n);
    return f->voltage_ok;
}

int main(void) {
    fixture_t f = {{55, 255}, {0x2e, 0xe0}, true, true, 0};
    xuan_battery_sample_t s = xuan_battery_read(fake_read, &f);
    assert(s.soc == 55 && s.mv == 3750 && f.calls == 2);
    char line[100];
    xuan_battery_report(s, line, sizeof line);
    assert(!strcmp(line, "#BATTERY soc=55 mv=3750"));
    f.soc[0] = 101;
    s = xuan_battery_read(fake_read, &f);
    assert(s.soc == -1 && s.mv == 3750);
    xuan_battery_report(s, line, sizeof line);
    assert(!strcmp(line, "#BATTERY soc=unknown mv=3750"));
    f.soc[0] = 0;
    f.voltage_ok = false;
    s = xuan_battery_read(fake_read, &f);
    assert(s.soc == 0 && s.mv == -1);
    f.soc[0] = 100;
    f.soc_ok = false;
    s = xuan_battery_read(fake_read, &f);
    assert(s.soc == -1 && s.mv == -1);
    xuan_battery_report(s, line, sizeof line);
    assert(!strcmp(line, "#BATTERY soc=unknown mv=unknown"));
    f.soc_ok = true;
    f.voltage_ok = true;
    f.voltage[0] = 0;
    f.voltage[1] = 0;
    s = xuan_battery_read(fake_read, &f);
    assert(s.soc == 100 && s.mv == -1);
    f.voltage[0] = 0x32;
    f.voltage[1] = 0;
    assert(xuan_battery_read(fake_read, &f).mv == 4000);
    f.voltage[0] = 0xf2;
    assert(xuan_battery_read(fake_read, &f).mv == 4000);
    assert(xuan_battery_read(NULL, NULL).soc == -1);
    assert(xuan_battery_read(NULL, NULL).mv == -1);
    puts("CW2017 read-only battery policy passed");
    return 0;
}
