#include <assert.h>
#include <stdio.h>
#include "../firmware/main/key_policy.h"

static int settle(xuan_keys_t *keys, int key, int64_t time, bool awake)
{
    assert(xuan_key_update(keys, key, time, awake) == K_NONE);
    assert(xuan_key_update(keys, key, time + 20000, awake) == K_NONE);
    return xuan_key_update(keys, key, time + 40000, awake);
}

int main(void)
{
    xuan_keys_t keys = {0};
    assert(xuan_key_update(&keys, K_OK, 0, true) == K_NONE);
    assert(settle(&keys, K_NONE, 20000, true) == K_NONE);
    assert(settle(&keys, K_OK, 100000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 300000, true) == K_OK);
    assert(settle(&keys, K_OK, 500000, true) == K_NONE);
    assert(xuan_key_update(&keys, K_OK, 540000 + XUAN_HOLD_US - 1, true) == K_NONE);
    assert(xuan_key_update(&keys, K_OK, 540000 + XUAN_HOLD_US, true) == K_OK_LONG);
    assert(xuan_key_update(&keys, K_OK, 3000000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 3100000, true) == K_NONE);
    assert(settle(&keys, K_OK, 4000000, false) == K_WAKE);
    assert(xuan_key_update(&keys, K_OK, 6000000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 6100000, true) == K_NONE);
    assert(settle(&keys, K_UP, 6200000, true) == K_UP);
    assert(xuan_key_update(&keys, K_UP, 7200000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 7300000, true) == K_NONE);
    assert(settle(&keys, K_DOWN, 7400000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 7500000, true) == K_DOWN);
    assert(settle(&keys, K_DOWN, 7600000, true) == K_NONE);
    assert(xuan_key_update(&keys, K_DOWN, 7640000 + XUAN_HOLD_US, true) == K_DOWN_LONG);
    assert(xuan_key_update(&keys, K_DOWN, 9000000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 9100000, true) == K_NONE);
    assert(settle(&keys, K_DOWN, 9200000, false) == K_WAKE);
    assert(xuan_key_update(&keys, K_DOWN, 10400000, true) == K_NONE);
    assert(settle(&keys, K_NONE, 10500000, true) == K_NONE);
    puts("Key debounce, wake, short and long presses passed");
}
