#include <assert.h>
#include <stdio.h>
#include <stdbool.h>
#include "../firmware/main/studio_policy.h"
int main(void){
 double counts[]={1,2,3,4,0,1};
 assert(xuan_studio_valid(counts,11));
 assert(!xuan_studio_valid(counts,10));
 counts[3]=4.5;assert(!xuan_studio_valid(counts,11.5));
 counts[3]=-4;assert(!xuan_studio_valid(counts,3));
 counts[3]=1000000;assert(!xuan_studio_valid(counts,1000007));
 double empty[]={0,0,0,0,0,0};assert(xuan_studio_valid(empty,0));
 puts("studio counts policy passed");
}
