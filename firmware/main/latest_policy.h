#pragma once
#include <stdbool.h>
#include <limits.h>

// Null, nonintegral and out-of-range metrics are unavailable, never zero.
static inline int xuan_latest_count(bool numeric, double value)
{
    if (!numeric || !(value >= 0 && value <= INT_MAX)) return -1;
    int count = (int)value;
    return (double)count == value ? count : -1;
}
