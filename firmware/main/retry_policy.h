#ifndef XUAN_RETRY_POLICY_H
#define XUAN_RETRY_POLICY_H
#include <stdint.h>
static inline unsigned xuan_retry_seconds(unsigned failures) {
    if (failures == 0) return 600;
    if (failures >= 6) return 300;
    return 15u << (failures - 1);
}
/* No interpolation or invented points; flat series is centered. */
static inline int xuan_chart_y(int value, int min, int max, int height) {
    if (value < 0 || min < 0 || max < min || value < min || value > max || height < 2) return -1;
    if (max == min) return height / 2;
    return height - 1 - (int)(((int64_t)value - min) * (height - 1) / ((int64_t)max - min));
}
#endif
