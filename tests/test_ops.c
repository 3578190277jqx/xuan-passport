#include <assert.h>
#include <math.h>
#include <stdio.h>
#include "../firmware/main/ops_policy.h"
int main(void){
 double c[]={1,1,3,2,1,1};
 assert(xuan_ops_valid(c,4));
 assert(!xuan_ops_valid(c,2));
 assert(!xuan_ops_valid(c,1));
 c[3]=13;assert(!xuan_ops_valid(c,4));
 c[3]=2.5;assert(!xuan_ops_valid(c,4));
 c[3]=NAN;assert(!xuan_ops_valid(c,4));
 double empty[]={0,0,0,0,0,0};assert(xuan_ops_valid(empty,0));
 puts("operations counts validated");
}
