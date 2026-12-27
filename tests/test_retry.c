#include <assert.h>
#include <stdio.h>
#include "../firmware/main/retry_policy.h"
static void test_independent_polls(void) {
 xuan_poll_t polls[POLL_COUNT]={0};
 for(int i=0;i<POLL_COUNT;i++)assert(xuan_poll_due(&polls[i],0,false));
 xuan_poll_finish(&polls[POLL_WIDGET],POLL_WIDGET,503,false,0);
 xuan_poll_finish(&polls[POLL_OPS],POLL_OPS,503,false,0);
 xuan_poll_finish(&polls[POLL_MESSAGES],POLL_MESSAGES,0,false,0);
 assert(!xuan_poll_due(&polls[POLL_MESSAGES],14999999,false));
 assert(xuan_poll_due(&polls[POLL_MESSAGES],15000000,false));
 assert(!xuan_poll_due(&polls[POLL_WIDGET],15000000,false));
 assert(!xuan_poll_due(&polls[POLL_OPS],15000000,false));
 assert(xuan_poll_due(&polls[POLL_OPS],15000000,true));
 xuan_poll_finish(&polls[POLL_MESSAGES],POLL_MESSAGES,503,false,15000000);
 assert(polls[POLL_MESSAGES].next_us==45000000);
 xuan_poll_finish(&polls[POLL_MESSAGES],POLL_MESSAGES,200,true,45000000);
 assert(polls[POLL_MESSAGES].next_us==645000000);
 assert(polls[POLL_MESSAGES].failures==0);
 xuan_poll_finish(&polls[POLL_WIDGET],POLL_WIDGET,200,false,600000000);
 assert(polls[POLL_WIDGET].next_us==615000000);
 xuan_poll_finish(&polls[POLL_WIDGET],POLL_WIDGET,401,false,615000000);
 assert(polls[POLL_WIDGET].next_us==1215000000);
}
int main(void) {
 test_independent_polls();
 assert(xuan_retry_seconds(0)==600);
 assert(xuan_retry_seconds(1)==15);
 assert(xuan_retry_seconds(2)==30);
 assert(xuan_retry_seconds(3)==60);
 assert(xuan_retry_seconds(4)==120);
 assert(xuan_retry_seconds(5)==240);
 assert(xuan_retry_seconds(6)==300);
 assert(xuan_retry_seconds(1000)==300);
 assert(xuan_chart_y(-1, 0, 100, 35)==-1);
 assert(xuan_chart_y(114,114,114,35)==17);
 assert(xuan_chart_y(0,0,100,35)==34);
 assert(xuan_chart_y(100,0,100,35)==0);
 puts("retry and plot scaling policy passed");
 return 0;
}
