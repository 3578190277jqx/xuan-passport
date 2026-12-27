#ifndef XUAN_RETRY_POLICY_H
#define XUAN_RETRY_POLICY_H
#include <stdint.h>
#include <stdbool.h>
static inline unsigned xuan_retry_seconds(unsigned failures) {
    if (failures == 0) return 600;
    if (failures >= 6) return 300;
    return 15u << (failures - 1);
}
typedef enum { POLL_WIDGET, POLL_MESSAGES, POLL_OPS, POLL_COUNT } xuan_route_t;
typedef struct {
    int64_t next_us;
    unsigned failures;
} xuan_poll_t;

static inline bool xuan_poll_due(const xuan_poll_t *poll, int64_t now_us, bool force) {
    return force || now_us >= poll->next_us;
}

// A 503 on widget/operations normally means missing snapshots or disabled Studio.
// Retry transient failures per route, without accelerating healthy routes.
static inline void xuan_poll_finish(xuan_poll_t *poll, xuan_route_t route, int status,
                                    bool valid, int64_t now_us) {
    bool wait = valid || status == 401 || status == 403 || status == 404 ||
                (status == 503 && route != POLL_MESSAGES);
    if (wait) poll->failures = 0;
    else if (poll->failures < 6) poll->failures++;
    poll->next_us = now_us + (int64_t)xuan_retry_seconds(poll->failures) * 1000000;
}

/* No interpolation or invented points; flat series is centered. */
static inline int xuan_chart_y(int value, int min, int max, int height) {
    if (value < 0 || min < 0 || max < min || value < min || value > max || height < 2) return -1;
    if (max == min) return height / 2;
    return height - 1 - (int)(((int64_t)value - min) * (height - 1) / ((int64_t)max - min));
}
#endif
