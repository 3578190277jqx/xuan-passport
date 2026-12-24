#include <assert.h>
#include "../firmware/main/latest_policy.h"
int main(void){
 assert(xuan_latest_count(false,0)==-1);
 assert(xuan_latest_count(true,0)==0);
 assert(xuan_latest_count(true,123)==123);
 assert(xuan_latest_count(true,1.5)==-1);
 assert(xuan_latest_count(true,-1)==-1);
 assert(xuan_latest_count(true,2147483648.0)==-1);
 assert(!xuan_latest_schema_supported(false,2));
 assert(!xuan_latest_schema_supported(true,1));
 assert(!xuan_latest_schema_supported(true,3));
 assert(xuan_latest_schema_supported(true,2));
 return 0;
}
