#include <stdio.h>
#include <assert.h>
#include "../firmware/main/desk_clock.h"

int main(void)
{
    xuan_clock_t base = {0}, now;
    const int64_t t = 12000000;
    assert(!xuan_clock_now(base, t, &now));
    assert(xuan_http_date(&base, "Sat, 26 Dec 2026 15:59:59 GMT", t));
    assert(!xuan_clock_now(base, t - 1, &now));
    assert(xuan_clock_now(base, t + 999999, &now));
    assert(now.weekday == 6 && now.day == 26 && now.second == 86399);
    assert(xuan_clock_now(base, t + 1000000, &now));
    assert(now.weekday == 0 && now.day == 27 && now.second == 0);
    assert(xuan_clock_now(base, t + 86400000000LL - 1, &now));
    assert(!xuan_clock_now(base, t + 86400000000LL, &now));
    assert(xuan_http_date(&base, "Tue, 31 Dec 2024 16:30:00 GMT", t));
    assert(xuan_clock_now(base, t, &now));
    assert(now.year == 2025 && now.month == 1 && now.day == 1 && now.weekday == 3 && now.second == 1800);
    assert(xuan_clock_now(base, t + 84600000000LL, &now));
    assert(now.day == 2 && now.weekday == 4 && now.second == 0);
    assert(xuan_http_date(&base, "Wed, 28 Feb 2024 16:00:00 GMT", t));
    assert(xuan_clock_now(base, t, &now));
    assert(now.month == 2 && now.day == 29 && now.weekday == 4);
    assert(xuan_http_date(&base, "Thu, 29 Feb 2024 16:00:00 GMT", t));
    assert(xuan_clock_now(base, t, &now));
    assert(now.month == 3 && now.day == 1 && now.weekday == 5);
    assert(!xuan_http_date(&base, NULL, t));
    const char *invalid[] = {
        "", "2026-12-26T15:00:00Z", "Fri, 29 Feb 2025 12:00:00 GMT",
        "Sat, 31 Apr 2026 12:00:00 GMT", "Sat, 26 Dec 2026 24:00:00 GMT",
        "Sat, 26 Dec 2026 10:60:00 GMT", "Sat, 26 Dec 2026 10:59:60 GMT",
        "Mon, 26 Dec 2026 10:00:00 GMT", "Sat, 26 Dec 2026 10:00:00 PST",
        "Sat, 26 Dec 2026 10:00:00 GMT ", "Sat, 26 Xyz 2026 10:00:00 GMT"
    };
    for (unsigned i = 0; i < sizeof invalid / sizeof *invalid; ++i)
        assert(!xuan_http_date(&base, invalid[i], t));
    assert(xuan_clock_now(base, t, &now) && now.month == 3 && now.day == 1);
    puts("Clock: UTC+8, midnight, year and leap-day rollover, invalid dates and expiry passed");
}
