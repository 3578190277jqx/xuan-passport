#include <assert.h>
#include <stdio.h>
#include "../firmware/main/retry_policy.h"
int main(void) {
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
