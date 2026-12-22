#include <assert.h>
#include <stdio.h>
#include "../firmware/main/message_policy.h"
int main(void){
    xuan_message_t m={0};
    assert(!xuan_message_known(&m,0));
    assert(xuan_message_set(&m,"99+","2026-12-22T17:00:00.000Z",60,1000000));
    assert(!strcmp(m.time,"01:00"));
    assert(xuan_message_known(&m,60999999));
    assert(!xuan_message_known(&m,61000000));
    assert(!xuan_message_known(&m,0));
    assert(xuan_message_set(&m,"0","2026-12-22T16:05:00.000Z",1800,3000000));
    assert(!strcmp(m.badge,"0"));
    assert(xuan_message_known(&m,3000000));
    assert(!xuan_message_set(&m,"00","2026-12-22T16:05:00.000Z",60,0));
    assert(!xuan_message_known(&m,0));
    assert(!xuan_message_set(&m,"1","2026-12-22T24:05:00.000Z",60,0));
    assert(!xuan_message_set(&m,"1","2026-12-22T16:05:00.000Z",0,0));
    assert(!xuan_message_set(&m,"1","2026-12-22T16:05:00.000Z",1801,0));
    assert(!xuan_message_set(&m,"1","2026-12-22T16:05:00.000Z",1.5,0));
    puts("message badge validation and monotonic expiry passed");
}
