#ifndef XUAN_OPS_POLICY_H
#define XUAN_OPS_POLICY_H
#include <stdbool.h>
#define XUAN_OPS_COUNT 6
// Counts overlap; platform alerts count tasks (at most 3 per work), not works.
static inline bool xuan_ops_valid(const double c[XUAN_OPS_COUNT],double total){
 if(!(total>=0&&total<=999999)||total!=(int)total)return false;
 for(int i=0;i<XUAN_OPS_COUNT;i++){
  double v=c[i];
  if(!(v>=0&&v<=999999)||v!=(int)v||v>(i==3?3*total:total))return false;
 }
 return c[0]+c[1]<=total;
}
#endif
