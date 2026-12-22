#ifndef XUAN_MESSAGE_POLICY_H
#define XUAN_MESSAGE_POLICY_H
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <stdio.h>

typedef struct {
    char badge[5], time[8];
    int64_t received_us, expires_us;
} xuan_message_t;

static inline bool xuan_message_known(const xuan_message_t *m,int64_t now_us) {
    return m->badge[0] && now_us>=m->received_us && now_us<m->expires_us;
}

static inline bool xuan_message_set(xuan_message_t *m,const char *badge,const char *ts,double seconds,int64_t started_us) {
    memset(m,0,sizeof *m);
    if(!badge||!ts||!(seconds>=1&&seconds<=1800)||seconds!=(int)seconds||
       started_us<0||started_us>INT64_MAX-(int64_t)seconds*1000000) return false;
    size_t len=strlen(badge);
    if(strcmp(badge,"99+") && !(len>=1&&len<=3&&strspn(badge,"0123456789")==len&&(len==1||badge[0]!='0')))return false;
    if(strlen(ts)!=24||ts[4]!='-'||ts[7]!='-'||ts[10]!='T'||ts[13]!=':'||ts[16]!=':'||ts[19]!='.'||ts[23]!='Z')return false;
    for(int i=0;i<24;i++)if(i!=4&&i!=7&&i!=10&&i!=13&&i!=16&&i!=19&&i!=23&&(ts[i]<'0'||ts[i]>'9'))return false;
    int hour=(ts[11]-'0')*10+ts[12]-'0', minute=(ts[14]-'0')*10+ts[15]-'0';
    if(hour<0||hour>23||minute<0||minute>59)return false;
    memcpy(m->badge,badge,len+1);
    snprintf(m->time,sizeof m->time,"%02d:%02d",(hour+8)%24,minute);
    m->received_us=started_us;
    m->expires_us=started_us+(int64_t)seconds*1000000;
    return true;
}
#endif
