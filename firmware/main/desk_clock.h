#pragma once
#include <stdbool.h>
#include <stdint.h>
#include <string.h>

// The service's HTTP Date is independent of the snapshot's
// collection timestamp. Never set the system/TLS clock from HTTP.
typedef struct {
    int year, month, day, weekday, second;
    int64_t sampled_us;
} xuan_clock_t;

static inline int xuan_month_days(int year, int month)
{
    static const int days[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    return days[month - 1] + (month == 2 && year % 4 == 0 && (year % 100 != 0 || year % 400 == 0));
}

static inline int xuan_two_digits(const char *s)
{
    if (s[0] < '0' || s[0] > '9' || s[1] < '0' || s[1] > '9') return -1;
    return (s[0] - '0') * 10 + s[1] - '0';
}

static inline bool xuan_http_date(xuan_clock_t *out, const char *s, int64_t now_us)
{
    static const char months[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
    static const char weekdays[] = "SunMonTueWedThuFriSat";
    if (!s || now_us < 0 || strlen(s) != 29 || s[3] != ',' || s[4] != ' ' || s[7] != ' ' ||
        memcmp(s + 11, " 20", 3) || s[16] != ' ' || s[19] != ':' || s[22] != ':' ||
        strcmp(s + 25, " GMT")) return false;
    int month = 1, wd = 0;
    while (month <= 12 && memcmp(s + 8, months + 3 * (month - 1), 3)) month++;
    while (wd < 7 && memcmp(s, weekdays + wd * 3, 3)) wd++;
    int year = 2000 + xuan_two_digits(s + 14), day = xuan_two_digits(s + 5);
    int h = xuan_two_digits(s + 17), m = xuan_two_digits(s + 20), sec = xuan_two_digits(s + 23);
    if (year < 2020 || month > 12 || wd > 6 || day < 1 || day > xuan_month_days(year, month) ||
        h < 0 || h > 23 || m < 0 || m > 59 || sec < 0 || sec > 59) return false;
    // 1 Jan 2000 was a Saturday. Restrict incoming years to 20xx above.
    int days = (year - 2000) * 365 + (year - 1997) / 4 + day - 1;
    for (int i = 1; i < month; ++i) days += xuan_month_days(year, i);
    if ((days + 6) % 7 != wd) return false;
    *out = (xuan_clock_t){year, month, day, wd, (h + 8) * 3600 + m * 60 + sec, now_us};
    return true;
}

// Keep ticking for up to a day without network access, then show unknown.
static inline bool xuan_clock_now(xuan_clock_t base, int64_t now_us, xuan_clock_t *out)
{
    if (!base.year || now_us < base.sampled_us || now_us - base.sampled_us >= 86400000000LL)
        return false;
    base.second += (int)((now_us - base.sampled_us) / 1000000);
    while (base.second >= 86400) {
        base.second -= 86400;
        base.weekday = (base.weekday + 1) % 7;
        if (++base.day > xuan_month_days(base.year, base.month)) {
            base.day = 1;
            if (++base.month > 12) { base.month = 1; base.year++; }
        }
    }
    *out = base;
    return true;
}
