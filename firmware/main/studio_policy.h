#ifndef XUAN_STUDIO_POLICY_H
#define XUAN_STUDIO_POLICY_H
#include <stdbool.h>
#define XUAN_STUDIO_COUNT 6
static inline bool xuan_studio_valid(const double counts[XUAN_STUDIO_COUNT],double total){
 if(!(total>=0&&total<=999999)||total!=(int)total)return false;
 int sum=0;
 for(int i=0;i<XUAN_STUDIO_COUNT;i++){
  double v=counts[i];
  if(!(v>=0&&v<=999999)||v!=(int)v)return false;
  sum+=(int)v;
 }
 return sum==(int)total;
}
#endif
