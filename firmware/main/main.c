// 麦田手持卡：通过 Wi-Fi 读麦田的只读小组件接口，分屏显示自媒体数据
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <stdlib.h>
#include <limits.h>
#include <stdatomic.h>
#include "battery_policy.h"
#include "key_policy.h"
#include "desk_clock.h"
#include "display_policy.h"
#include "retry_policy.h"
#include "studio_policy.h"
#include "ops_policy.h"
#include "message_policy.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/event_groups.h"
#include "driver/spi_master.h"
#include "driver/ledc.h"
#include "driver/i2c_master.h"
#include "driver/usb_serial_jtag.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_vendor.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lvgl_port.h"
#include "lvgl_private.h"
#include "esp_wifi.h"
#include "esp_event.h"
#include "esp_netif.h"
#include "esp_http_client.h"
#include "esp_crt_bundle.h"
#include "esp_sleep.h"
#include "esp_timer.h"
#include "esp_app_desc.h"
#include "esp_system.h"
#include "esp_log.h"
#include "nvs_flash.h"
#include "nvs.h"
#include "cJSON.h"
#include "board.h"
#include "capture_policy.h"

static const char *TAG = "maitian";

LV_FONT_DECLARE(f_cn13);
LV_FONT_DECLARE(f_cn16);
LV_FONT_DECLARE(f_cn18b);
LV_FONT_DECLARE(f_num22);
LV_FONT_DECLARE(f_num40);
LV_FONT_DECLARE(f_num30);
LV_IMAGE_DECLARE(img_logo_s);
LV_IMAGE_DECLARE(img_logo_l);
LV_IMAGE_DECLARE(ic_bilibili);
LV_IMAGE_DECLARE(ic_douyin);
LV_IMAGE_DECLARE(ic_xhs);
LV_IMAGE_DECLARE(ic_channels);
LV_IMAGE_DECLARE(ic_youtube);
LV_IMAGE_DECLARE(ic_x);
LV_IMAGE_DECLARE(ic_zsz);

// XUAN OS: dark, high-contrast palette; upstream display and input stack retained.
#define C_BG 0x0a1015
#define C_CARD 0x121d25
#define C_T1 0xf2f5f2
#define C_T2 0x95a7ac
#define C_T3 0x81949b
#define C_LINE 0x2a3a43
#define C_ACCENT 0x44e7c0
#define C_GOOD 0x44e7c0
#define C_GOOD_BG 0x183a36
#define C_INFO_BG 0x20343e
#define C_CRIT 0xf18487
#define C_CRIT_BG 0x452a32
#define C_WARM 0xf6bd78

// ---------- 数据 ----------
#define MAX_PLAT 8
typedef struct {
    char id[12];
    char name[20];
    int total, today, week;
    bool today_known, week_known;
} plat_t;
typedef struct {
    uint32_t magic;
    bool demo;
    bool today_known, week_known, stale;
    int total, today, week;
    int history30[30];
    plat_t plat[MAX_PLAT];
    int nplat;
    bool has_latest;
    char title[120];
    bool latest_untitled; // Fits the previous alignment padding before views.
    int views, inter, hours;
    bool has_site;
    char site_name[28];
    int users, reg, vip;
    int revenue;
    char updated[8];
    char reserved_msg_badge[2][5], reserved_msg_time[2][8]; // Preserve previous RTC layout; badges now use separate RAM.
    int studio_source, studio_counts[XUAN_STUDIO_COUNT];
} data_t;
#define DATA_MAGIC 0x4d543036
static xuan_message_t message_cache[2];
static bool messages_connected;
static RTC_DATA_ATTR data_t D; // 深睡后保留，唤醒先显示上次的数

static const struct {
    const char *id;
    uint32_t color;
    const lv_image_dsc_t *icon;
} PLATS[] = {
    {"bilibili", 0x00a1d6, &ic_bilibili}, {"douyin", C_ACCENT, &ic_douyin}, {"xhs", C_WARM, &ic_xhs}, {"channels", 0xfa9d3b, &ic_channels},
    {"youtube", 0xff0033, &ic_youtube},   {"x", 0x6e6e73, &ic_x},           {"instagram", 0xd6246e, NULL}, {"threads", 0x101010, NULL},
};
static int plat_meta(const char *id)
{
    for (int i = 0; i < (int)(sizeof(PLATS) / sizeof(PLATS[0])); i++)
        if (!strcmp(PLATS[i].id, id)) return i;
    return -1;
}

// ---------- 配置（NVS，串口写入，不进源码） ----------
#define MAX_WIFI 3
static char cfg_ssid[MAX_WIFI][33], cfg_pass[MAX_WIFI][65];
static char cfg_host[64] = "", cfg_token[96], cfg_pin[10] = "UUDDO"; // host 和 token 用串口写入；pin 是收入页的按键密码，建议改掉
static xuan_display_t display_settings = XUAN_DISPLAY_DEFAULT;
static xuan_display_t saved_display = XUAN_DISPLAY_DEFAULT;
static int64_t preview_until_us;
static xuan_clock_t desk_clock;
static bool demo_mode; // only selected when a real source is not configured
static bool has_live_config(void)
{
    bool wifi_configured = false;
    for (int i = 0; i < MAX_WIFI; i++) if (cfg_ssid[i][0]) wifi_configured = true;
    return wifi_configured && cfg_host[0] && cfg_token[0];
}
static void load_demo(void)
{
    // An explicit mock snapshot. Never fetched from a social platform.
    D = (data_t){.magic = DATA_MAGIC, .demo = true, .today_known = true, .week_known = true,
        .total = 10960, .today = 128, .week = 642,
        .plat = {
            {.id = "douyin", .name = "抖音", .total = 7340, .today = 81, .week = 392, .today_known = true, .week_known = true},
            {.id = "xhs", .name = "小红书", .total = 3620, .today = 47, .week = 250, .today_known = true, .week_known = true}
        },
        .nplat = 2, .has_latest = true, .title = "AI 工牌开箱",
        .views = 8260, .inter = 486, .hours = 2, .has_site = false, .studio_source=1, .studio_counts={9,1,8,54,0,0}};
    for (int i = 0; i < 30; i++) D.history30[i] = 8300 + i * 90;
    D.history30[22] = D.total - D.week;
    D.history30[28] = D.total - D.today;
    D.history30[29] = D.total;
}

static void cfg_load(void)
{
    nvs_handle_t h;
    if (nvs_open("mt", NVS_READONLY, &h) != ESP_OK) return;
    size_t n;
    for (int i = 0; i < MAX_WIFI; i++) {
        char k[8];
        snprintf(k, sizeof k, "ssid%d", i);
        n = sizeof cfg_ssid[i];
        nvs_get_str(h, k, cfg_ssid[i], &n);
        snprintf(k, sizeof k, "pass%d", i);
        n = sizeof cfg_pass[i];
        nvs_get_str(h, k, cfg_pass[i], &n);
    }
    n = sizeof cfg_host;
    nvs_get_str(h, "host", cfg_host, &n);
    n = sizeof cfg_token;
    nvs_get_str(h, "token", cfg_token, &n);
    n = sizeof cfg_pin;
    nvs_get_str(h, "pin", cfg_pin, &n);
    xuan_display_t stored;
    n = sizeof stored;
    if (nvs_get_blob(h, "display1", &stored, &n) == ESP_OK &&
        n == sizeof stored && xuan_display_valid(stored)) {
        display_settings = stored;
    } else {
        int32_t legacy;
        if (nvs_get_i32(h, "sleep", &legacy) == ESP_OK && legacy == 0)
            display_settings.mode = DISPLAY_DESK;
    }
    saved_display = display_settings;
    nvs_close(h);
}
static void cfg_set(const char *k, const char *v)
{
    nvs_handle_t h;
    if (nvs_open("mt", NVS_READWRITE, &h) != ESP_OK) return;
    nvs_set_str(h, k, v);
    nvs_commit(h);
    nvs_close(h);
}
static bool save_display(xuan_display_t next)
{
    if (!xuan_display_valid(next)) return false;
    if (!memcmp(&next, &saved_display, sizeof next)) return true;
    nvs_handle_t h;
    if (nvs_open("mt", NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_blob(h, "display1", &next, sizeof next);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err == ESP_OK;
}

// ---------- 小工具 ----------
static const char *commas(int v, char *buf)
{
    char t[16];
    int n = snprintf(t, sizeof t, "%u", v < 0 ? 0u - (unsigned)v : (unsigned)v), o = 0;
    if (v < 0) buf[o++] = '-';
    for (int i = 0; i < n; i++) {
        buf[o++] = t[i];
        if ((n - i - 1) % 3 == 0 && i != n - 1) buf[o++] = ',';
    }
    buf[o] = 0;
    return buf;
}
static const char *signedc(int v, char *buf)
{
    char t[20];
    snprintf(buf, 24, "%s%s", v > 0 ? "+" : "", commas(v, t));
    return buf;
}

// Used only when the exact values would clip on the 220 px card.
static const char *compact_count(int value, bool sign, char buf[24])
{
    uint64_t n = value < 0 ? 0u - (unsigned)value : (unsigned)value;
    if (n < 10000) return sign ? signedc(value, buf) : commas(value, buf);
    unsigned scale = n >= 999500000 ? 1000000000 : n >= 999500 ? 1000000 : 1000;
    char unit = scale == 1000000000 ? 'B' : scale == 1000000 ? 'M' : 'K';
    const char *prefix = value < 0 ? "-" : sign ? "+" : "";
    unsigned tenths = (unsigned)((n * 10 + scale / 2) / scale);
    if (tenths >= 1000 || !(tenths % 10))
        snprintf(buf, 24, "%s%u%c", prefix, (unsigned)((n + scale / 2) / scale), unit);
    else
        snprintf(buf, 24, "%s%u.%u%c", prefix, tenths / 10, tenths % 10, unit);
    return buf;
}

// ---------- 界面 ----------
enum { PG_OVERVIEW, PG_PLATS, PG_LATEST, PG_MESSAGES, PG_STUDIO, PG_OPS, PG_SITE, PG_REVENUE, PG_COUNT };
_Static_assert(PG_OVERVIEW == 0 && PG_PLATS == 1 && PG_LATEST == 2, "Check public rotation order");
static atomic_bool screen_on = true;
static uint32_t last_input_ms, last_page_ms;
static bool manual_page, shot_on;
static int64_t shot_deadline;
static int backlight_level = -1;
static void backlight(int pct);
static lv_obj_t *display_menu, *menu_row[4], *menu_value[4], *menu_hint;
static xuan_display_t draft;
static int selected;
static lv_obj_t *clock_time, *clock_date, *clock_day;
static lv_obj_t *page, *dots[PG_COUNT], *lbl_status, *lbl_batt, *batt_fill, *wifi_dot, *splash, *splash_msg;
static lv_obj_t *battery_panel, *battery_percent, *battery_meter, *battery_voltage, *battery_uptime;
static lv_timer_t *battery_timeout;
static xuan_battery_sample_t battery_sample = {-1, -1}; // Protected by the LVGL lock.
static bool battery_pending;
static int cur_page = -1;
static bool studio_connected;
static int visible_pages = 6; // site/revenue only when an actual site is configured
// 各页控件
static lv_obj_t *ov_total, *ov_today, *ov_week, *ov_bar, *ov_legend[4];
static lv_obj_t *pl_card;
static lv_obj_t *la_when, *la_title, *la_views, *la_inter;
static lv_obj_t *msg_value[2], *msg_status[2];
static lv_obj_t *studio_status, *studio_value[XUAN_STUDIO_COUNT];
static lv_obj_t *ops_status, *ops_value[XUAN_OPS_COUNT];
static int ops_source, ops_counts[XUAN_OPS_COUNT];
static bool ops_fresh;
static lv_obj_t *st_name, *st_users, *st_reg, *st_vip;
static lv_obj_t *rv_lock, *rv_open, *rv_amount, *rv_dots[8], *rv_hint;
static bool rv_unlocked, rv_input;
static char rv_buf[10];

static lv_obj_t *box(lv_obj_t *p, int x, int y, int w, int h, uint32_t bg, int radius)
{
    lv_obj_t *o = lv_obj_create(p);
    lv_obj_remove_style_all(o);
    lv_obj_set_pos(o, x, y);
    lv_obj_set_size(o, w, h);
    lv_obj_set_style_bg_color(o, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(o, radius, 0);
    lv_obj_set_scrollable(o, false);
    return o;
}
static lv_obj_t *card(lv_obj_t *p, int y, int h)
{
    lv_obj_t *o = box(p, 0, y, 220, h, C_CARD, 9);
    lv_obj_set_style_border_width(o, 1, 0);
    lv_obj_set_style_border_color(o, lv_color_hex(C_LINE), 0);
    return o;
}
static lv_obj_t *text(lv_obj_t *p, const lv_font_t *f, uint32_t color, int x, int y, const char *s)
{
    lv_obj_t *l = lv_label_create(p);
    lv_obj_set_style_text_font(l, f, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(color), 0);
    lv_obj_set_pos(l, x, y);
    lv_label_set_text(l, s);
    return l;
}
// 胶囊标签：返回里面的 label
static lv_obj_t *pill(lv_obj_t *p, int x, int y, uint32_t bg, uint32_t fg, const char *s)
{
    lv_obj_t *o = box(p, x, y, LV_SIZE_CONTENT, 26, bg, 13);
    lv_obj_set_style_pad_hor(o, 10, 0);
    lv_obj_t *l = lv_label_create(o);
    lv_obj_set_style_text_font(l, &f_cn13, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(fg), 0);
    lv_label_set_text(l, s);
    lv_obj_align(l, LV_ALIGN_LEFT_MID, 0, 0);
    return l;
}

static void update_clock(void)
{
    static const char *days[] = {"周日","周一","周二","周三","周四","周五","周六"};
    xuan_clock_t now;
    char timebuf[16] = "--:--", datebuf[16] = "--/--";
    bool synced = xuan_clock_now(desk_clock, esp_timer_get_time(), &now);
    if (synced) {
        snprintf(timebuf, sizeof timebuf, "%02u:%02u", (unsigned)now.second / 3600,
                 (unsigned)now.second / 60 % 60);
        snprintf(datebuf, sizeof datebuf, "%02u/%02u", (unsigned)now.month % 100, (unsigned)now.day % 100);
    }
    if (strcmp(lv_label_get_text(clock_time), timebuf)) lv_label_set_text(clock_time, timebuf);
    if (strcmp(lv_label_get_text(clock_date), datebuf)) lv_label_set_text(clock_date, datebuf);
    const char *day = synced ? days[now.weekday] : "未同步";
    if (strcmp(lv_label_get_text(clock_day), day)) lv_label_set_text(clock_day, day);
}

static void build_clock(lv_obj_t *pg)
{
    lv_obj_t *c = card(pg, 0, 98);
    text(c, &f_cn16, C_T2, 15, 10, "北京时间");
    lv_obj_t *mode = text(c, &f_cn16, C_ACCENT, 0, 0,
                          display_settings.mode == DISPLAY_ROTATE ? "轮播" : "常亮");
    lv_obj_align(mode, LV_ALIGN_TOP_RIGHT, -16, 10);
    clock_time = text(c, &f_num40, C_ACCENT, 14, 34, "--:--");
    clock_date = text(c, &lv_font_montserrat_14, C_T1, 0, 0, "--/--");
    lv_obj_align(clock_date, LV_ALIGN_TOP_RIGHT, -16, 41);
    clock_day = text(c, &f_cn16, C_T2, 0, 0, "未同步");
    lv_obj_align(clock_day, LV_ALIGN_TOP_RIGHT, -16, 62);
    update_clock();
}

static void build_overview(lv_obj_t *pg)
{
    bool desk = display_settings.mode != DISPLAY_PORTABLE;
    if (desk) build_clock(pg);
    lv_obj_t *c = card(pg, desk ? 108 : 0, 140);
    text(c, &f_cn13, C_T2, 16, 14, "全网粉丝");
    ov_total = text(c, &f_num40, C_T1, 15, 36, "--");
    ov_today = pill(c, 16, 98, C_GOOD_BG, C_GOOD, "今日 --");
    ov_week = pill(c, 110, 98, C_INFO_BG, C_ACCENT, "7 天 --");
    if (desk) return;
    c = card(pg, 150, 98);
    text(c, &f_cn13, C_T2, 16, 14, "平台分布");
    ov_bar = box(c, 16, 38, 188, 10, C_LINE, 5);
    lv_obj_set_style_clip_corner(ov_bar, true, 0);
    for (int i = 0; i < 4; i++) {
        ov_legend[i] = box(c, 16 + (i % 2) * 98, 57 + (i / 2) * 19, 94, 16, C_CARD, 0);
        lv_obj_set_style_bg_opa(ov_legend[i], LV_OPA_TRANSP, 0);
    }
}
static void build_plats(lv_obj_t *pg) { pl_card = card(pg, 0, 248); }
static void build_latest(lv_obj_t *pg)
{
    lv_obj_t *c = card(pg, 0, 248);
    la_when = text(c, &f_cn13, C_T2, 16, 14, "最新一期");
    la_title = text(c, &f_cn16, C_T1, 16, 40, "");
    lv_obj_set_size(la_title, 188, 66);
    lv_label_set_long_mode(la_title, LV_LABEL_LONG_DOT);
    lv_obj_set_style_text_line_space(la_title, 4, 0);
    lv_obj_t *ln = box(c, 16, 120, 188, 1, C_LINE, 0);
    (void)ln;
    text(c, &f_cn13, C_T2, 16, 134, "播放");
    la_views = text(c, &f_num40, C_T1, 15, 154, "--");
    la_inter = pill(c, 16, 208, C_INFO_BG, C_ACCENT, "互动 --");
}
static void build_messages(lv_obj_t *pg)
{
    lv_obj_t *c=card(pg,0,248);
    text(c,&f_cn16,C_T1,16,14,"消息中心");
    text(c,&lv_font_montserrat_14,C_T3,16,36,"WEB / BADGES");
    for(int i=0;i<2;i++){
        int y=59+i*77;
        box(c,16,y,188,1,C_LINE,0);
        lv_obj_t *ic=lv_image_create(c);
        lv_image_set_src(ic,i==0?&ic_douyin:&ic_xhs);
        lv_obj_set_pos(ic,16,y+15);
        text(c,&f_cn16,C_T1,50,y+8,i==0?"抖音":"小红书");
        msg_status[i]=text(c,&f_cn16,C_T3,50,y+33,"未获取");
        msg_value[i]=text(c,&f_num30,C_ACCENT,0,0,"--");
        lv_obj_align(msg_value[i],LV_ALIGN_TOP_RIGHT,-16,y+12);
    }
    text(c,&f_cn16,C_T3,16,220,"仅角标，不含正文");
}
static void render_messages(bool connected)
{
    if (cur_page != PG_MESSAGES) return;
    shot_on = false;
    for(int i=0;i<2;i++){
        bool known=xuan_message_known(&message_cache[i],esp_timer_get_time());
        lv_label_set_text(msg_value[i],known?message_cache[i].badge:"--");
        lv_obj_align(msg_value[i],LV_ALIGN_TOP_RIGHT,-16,71+i*77);
        lv_obj_set_style_text_color(msg_value[i],lv_color_hex(known&&connected?C_ACCENT:C_T3),0);
        if(!connected) lv_label_set_text(msg_status[i],"未更新");
        else if(!known) lv_label_set_text(msg_status[i],"未获取");
        else lv_label_set_text_fmt(msg_status[i],"%s 更新",message_cache[i].time);
    }
}
static void build_studio(lv_obj_t *pg)
{
    static const char *labels[]={"Planned","Awaiting user","Scheduled","Published","Alerts","Unknown"};
    lv_obj_t *c=card(pg,0,248);
    text(c,&lv_font_montserrat_20,C_T1,16,12,"CREATOR STUDIO");
    studio_status=text(c,&lv_font_montserrat_14,C_T3,16,41,"NOT CONNECTED");
    for(int i=0;i<XUAN_STUDIO_COUNT;i++){
        int y=65+i*29;
        box(c,16,y,188,1,C_LINE,0);
        text(c,&lv_font_montserrat_14,C_T2,16,y+6,labels[i]);
        studio_value[i]=text(c,&f_num22,C_T1,0,0,"--");
        lv_obj_align(studio_value[i],LV_ALIGN_TOP_RIGHT,-16,y+3);
    }
}
static void render_studio(bool connected)
{
    studio_connected = connected;
    if (cur_page != PG_STUDIO) return;
    shot_on = false;
    bool known=D.studio_source!=0;
    const char *status=!known?"NOT CONNECTED":D.studio_source==1?(connected||D.demo?"DEMO / TASKS":"DEMO / CACHED"):(connected?"LIVE / TASKS":"LIVE / CACHED");
    lv_label_set_text(studio_status,status);
    lv_obj_set_style_text_color(studio_status,lv_color_hex(known&&(connected||D.demo)?C_ACCENT:C_T3),0);
    for(int i=0;i<XUAN_STUDIO_COUNT;i++){
        if(known)lv_label_set_text_fmt(studio_value[i],"%d",D.studio_counts[i]);else lv_label_set_text(studio_value[i],"--");
        lv_obj_set_style_text_color(studio_value[i],lv_color_hex(!known||(!connected&&!D.demo)?C_T3:i==4&&D.studio_counts[i]>0?C_CRIT:i==1&&D.studio_counts[i]>0?C_WARM:C_T1),0);
        lv_obj_align(studio_value[i],LV_ALIGN_TOP_RIGHT,-16,68+i*29);
    }
}
static void build_ops(lv_obj_t *pg)
{
    static const char *labels[]={"Draft review","To register","Work alerts","Platform alerts","Overdue","Review due"};
    lv_obj_t *c=card(pg,0,248);
    text(c,&lv_font_montserrat_20,C_T1,16,12,"XUAN / TODO");
    ops_status=text(c,&lv_font_montserrat_14,C_T3,16,41,"NOT CONNECTED");
    for(int i=0;i<XUAN_OPS_COUNT;i++){
        int y=65+i*29;
        box(c,16,y,188,1,C_LINE,0);
        text(c,&lv_font_montserrat_14,C_T2,16,y+6,labels[i]);
        ops_value[i]=text(c,&f_num22,C_T1,0,0,"--");
        lv_obj_align(ops_value[i],LV_ALIGN_TOP_RIGHT,-16,y+3);
    }
}
static void render_ops(void)
{
    if (cur_page != PG_OPS) return;
    shot_on = false;
    const char *label=!ops_source?"NOT CONNECTED":ops_source==1?(ops_fresh?"DEMO / WORKS":"DEMO / CACHED"):(ops_fresh?"LIVE / WORKS":"LIVE / CACHED");
    lv_label_set_text(ops_status,label);
    lv_obj_set_style_text_color(ops_status,lv_color_hex(ops_source&&ops_fresh?C_ACCENT:C_T3),0);
    for(int i=0;i<XUAN_OPS_COUNT;i++){
        if(ops_source)lv_label_set_text_fmt(ops_value[i],"%d",ops_counts[i]);else lv_label_set_text(ops_value[i],"--");
        lv_obj_set_style_text_color(ops_value[i],lv_color_hex(!ops_source||!ops_fresh?C_T3:ops_counts[i]>0?(i==3||i==4?C_CRIT:C_WARM):C_T1),0);
        lv_obj_align(ops_value[i],LV_ALIGN_TOP_RIGHT,-16,68+i*29);
    }
}
static void build_site(lv_obj_t *pg)
{
    lv_obj_t *c = card(pg, 0, 248);
    lv_obj_t *ic = lv_image_create(c);
    lv_image_set_src(ic, &ic_zsz);
    lv_obj_set_pos(ic, 16, 16);
    st_name = text(c, &f_cn16, C_T1, 50, 20, "知识站");
    text(c, &f_cn13, C_T2, 16, 66, "注册用户");
    st_users = text(c, &f_num40, C_T1, 15, 88, "--");
    lv_obj_t *ln = box(c, 16, 150, 188, 1, C_LINE, 0);
    (void)ln;
    text(c, &f_cn13, C_T2, 16, 164, "近 7 天");
    st_reg = pill(c, 16, 190, C_GOOD_BG, C_GOOD, "注册 --");
    st_vip = pill(c, 112, 190, 0xeeeefc, 0x5e5ce6, "VIP --");
}
static void build_revenue(lv_obj_t *pg)
{
    lv_obj_t *c = card(pg, 0, 248);
    text(c, &f_cn13, C_T2, 16, 14, "知识站收入");
    // 锁定态
    rv_lock = box(c, 0, 36, 220, 210, C_CARD, 0);
    lv_obj_set_style_bg_opa(rv_lock, LV_OPA_TRANSP, 0);
    lv_obj_t *qr = lv_qrcode_create(rv_lock);
    lv_qrcode_set_size(qr, 108);
    lv_qrcode_set_dark_color(qr, lv_color_hex(0x000000));
    lv_qrcode_set_light_color(qr, lv_color_hex(0xffffff));
    char url[96];
    snprintf(url, sizeof url, "%s%s", strstr(cfg_host, "://") ? "" : "https://", cfg_host);
    lv_qrcode_update(qr, url, strlen(url));
    lv_obj_align(qr, LV_ALIGN_TOP_MID, 0, 4);
    lv_obj_t *l = text(rv_lock, &f_cn13, C_T2, 0, 0, "扫码在手机上看");
    lv_obj_align(l, LV_ALIGN_TOP_MID, 0, 120);
    int n = strlen(cfg_pin);
    for (int i = 0; i < n; i++) rv_dots[i] = box(rv_lock, 110 - (n * 16 - 6) / 2 + i * 16, 152, 10, 10, C_LINE, 5);
    rv_hint = text(rv_lock, &f_cn13, C_T3, 0, 0, "按确认键输入密码");
    lv_obj_set_width(rv_hint, 220);
    lv_obj_set_style_text_align(rv_hint, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_pos(rv_hint, 0, 176);
    // 解锁态
    rv_open = box(c, 0, 36, 220, 210, C_CARD, 0);
    lv_obj_set_style_bg_opa(rv_open, LV_OPA_TRANSP, 0);
    text(rv_open, &f_cn13, C_T2, 16, 30, "近 7 天收入");
    rv_amount = text(rv_open, &f_num40, C_T1, 15, 54, "--");
    pill(rv_open, 16, 124, C_GOOD_BG, C_GOOD, "已解锁");
    text(rv_open, &f_cn13, C_T3, 16, 176, "离开本页自动上锁");
    lv_obj_set_hidden(rv_open, true);
}

static void rv_refresh(void)
{
    int n = strlen(cfg_pin), k = strlen(rv_buf);
    for (int i = 0; i < n; i++) lv_obj_set_style_bg_color(rv_dots[i], lv_color_hex(rv_input && i < k ? C_ACCENT : C_LINE), 0);
    lv_obj_set_hidden(rv_lock, rv_unlocked);
    lv_obj_set_hidden(rv_open, !rv_unlocked);
}
static void rv_relock(void)
{
    shot_on = false;
    rv_unlocked = rv_input = false;
    rv_buf[0] = 0;
    lv_label_set_text(rv_hint, "按确认键输入密码");
    lv_obj_set_style_text_color(rv_hint, lv_color_hex(C_T3), 0);
    rv_refresh();
}

static void render_current_page(void);
static void show_page(int p)
{
    shot_on = false;
    static void (*const build[PG_COUNT])(lv_obj_t *) = {
        build_overview, build_plats, build_latest, build_messages,
        build_studio, build_ops, build_site, build_revenue
    };
    if (p < 0 || p >= visible_pages) p = 0;
    if (cur_page == PG_REVENUE && p != PG_REVENUE) rv_relock();
    // Allow offline navigation without falsely rendering zero social values.
    if (splash && (p != PG_OVERVIEW || display_settings.mode != DISPLAY_PORTABLE)) {
        lv_obj_delete(splash);
        splash = NULL;
    }
    // Only the selected page owns widgets. Data and connection state outlive them.
    bool first = cur_page < 0;
    if (cur_page != p) {
        last_page_ms = (uint32_t)(esp_timer_get_time() / 1000);
        lv_obj_clean(page);
        cur_page = p;
        build[p](page);
        lv_obj_fade_in(page, 140, 0);
    }
    if (!first) render_current_page();
    for (int i = 0; i < PG_COUNT; i++) {
        lv_obj_set_hidden(dots[i], i >= visible_pages);
        lv_obj_set_width(dots[i], i == p ? 16 : 6);
        lv_obj_set_style_bg_color(dots[i], lv_color_hex(i == p ? C_ACCENT : C_LINE), 0);
    }
}

static uint32_t battery_color(int soc)
{
    return soc < 0 || soc > 100 ? C_T3 : soc <= 15 ? C_CRIT : soc <= 30 ? C_WARM : C_GOOD;
}

// Called with the LVGL lock held. An unavailable gauge must not look like 0% or 100%.
static void render_battery(int soc)
{
    bool known = soc >= 0 && soc <= 100;
    uint32_t color = battery_color(soc);
    if (known) lv_label_set_text_fmt(lbl_batt, "%d%%", soc);
    else lv_label_set_text(lbl_batt, "--%");
    lv_obj_set_style_text_color(lbl_batt, lv_color_hex(!known ? C_T3 : soc <= 30 ? color : C_T1), 0);
    lv_obj_set_hidden(batt_fill, !known || soc == 0);
    if (known && soc > 0) {
        lv_obj_set_width(batt_fill, (22 * soc + 99) / 100);
        lv_obj_set_style_bg_color(batt_fill, lv_color_hex(color), 0);
    }
}

static void close_battery_panel(lv_timer_t *timer)
{
    shot_on = false;
    lv_obj_set_hidden(battery_panel, true);
    lv_timer_pause(timer);
}

static void build_battery_panel(void)
{
    // A temporary layer leaves the current page and its scroll/lock state intact.
    battery_panel = box(lv_layer_top(), 0, 40, LCD_HRES, LCD_VRES - 40, C_BG, 0);
    lv_obj_set_hidden(battery_panel, true);
    lv_obj_t *c = card(battery_panel, 4, 248);
    lv_obj_set_x(c, 10);
    text(c, &f_cn16, C_T1, 16, 14, "电池状态");
    lv_obj_t *gauge = text(c, &lv_font_montserrat_14, C_T3, 0, 0, "CW2017");
    lv_obj_align(gauge, LV_ALIGN_TOP_RIGHT, -16, 18);
    battery_percent = text(c, &f_num40, C_T1, 15, 40, "--%");
    lv_obj_t *track = box(c, 16, 108, 188, 10, C_LINE, 5);
    battery_meter = box(track, 0, 0, 1, 10, C_GOOD, 5);
    text(c, &f_cn16, C_T2, 16, 146, "电池电压");
    battery_voltage = text(c, &lv_font_montserrat_20, C_T1, 0, 0, "--");
    box(c, 16, 186, 188, 1, C_LINE, 0);
    text(c, &f_cn16, C_T2, 16, 201, "开机时长");
    battery_uptime = text(c, &lv_font_montserrat_14, C_T1, 0, 0, "--");
    lv_obj_t *hint = text(battery_panel, &f_cn13, C_T2, 0, 0, "按键返回");
    lv_obj_align(hint, LV_ALIGN_TOP_MID, 0, 258);
    battery_timeout = lv_timer_create(close_battery_panel, 12000, NULL);
    lv_timer_pause(battery_timeout);
}

static void update_battery_panel(void)
{
    int soc = battery_sample.soc;
    lv_color_t color = lv_color_hex(battery_color(soc));
    lv_label_set_text(battery_percent, lv_label_get_text(lbl_batt));
    lv_obj_set_style_text_color(battery_percent, color, 0);
    lv_obj_set_hidden(battery_meter, soc <= 0);
    if (soc > 0) {
        lv_obj_set_width(battery_meter, (188 * soc + 99) / 100);
        lv_obj_set_style_bg_color(battery_meter, color, 0);
    }
    if (battery_sample.mv >= 0) lv_label_set_text_fmt(battery_voltage, "%d mV", battery_sample.mv);
    else lv_label_set_text(battery_voltage, "--");
    lv_obj_align(battery_voltage, LV_ALIGN_TOP_RIGHT, -16, 145);
    unsigned minutes = (unsigned)(esp_timer_get_time() / 60000000LL);
    if (!minutes) lv_label_set_text(battery_uptime, "< 1 min");
    else lv_label_set_text_fmt(battery_uptime, "%u h %02u min", minutes / 60, minutes % 60);
    lv_obj_align(battery_uptime, LV_ALIGN_TOP_RIGHT, -16, 205);
}

static void open_battery_panel(void)
{
    update_battery_panel();
    lv_obj_set_hidden(battery_panel, false);
    lv_timer_reset(battery_timeout);
    lv_timer_resume(battery_timeout);
}

static void render_display_menu(void)
{
    static const char *modes[] = {"随身", "常亮", "轮播"};
    lv_label_set_text(menu_value[0], modes[draft.mode]);
    lv_label_set_text_fmt(menu_value[1], "%u%%", (unsigned)draft.brightness);
    lv_label_set_text_fmt(menu_value[2], "%u 秒", (unsigned)draft.off_seconds);
    lv_label_set_text_fmt(menu_value[3], "%u 秒", (unsigned)draft.dwell_seconds);
    for (int i = 0; i < 4; ++i) {
        lv_obj_set_style_bg_color(menu_row[i], lv_color_hex(i == selected ? C_GOOD_BG : C_CARD), 0);
        lv_obj_set_style_text_color(menu_value[i], lv_color_hex(i == selected ? C_ACCENT : C_T2), 0);
    }
    backlight(draft.brightness);
}

static void open_display_menu(void)
{
    static const char *labels[] = {"显示模式","屏幕亮度","随身熄屏","轮播间隔"};
    selected = 0;
    draft = display_settings;
    display_menu = box(lv_layer_top(), 0, 40, LCD_HRES, LCD_VRES - 40, C_BG, 0);
    lv_obj_t *c = card(display_menu, 4, 216);
    lv_obj_set_x(c, 10);
    text(c, &f_cn16, C_T1, 16, 12, "显示设置");
    lv_obj_t *tag = text(c, &lv_font_montserrat_14, C_T3, 0, 0, "DISPLAY");
    lv_obj_align(tag, LV_ALIGN_TOP_RIGHT, -16, 15);
    for (int i = 0; i < 4; ++i) {
        menu_row[i] = box(c, 7, 44 + i * 41, 204, 38, C_CARD, 6);
        lv_obj_t *label = text(menu_row[i], &f_cn16, C_T1, 0, 0, labels[i]);
        lv_obj_align(label, LV_ALIGN_LEFT_MID, 10, 0);
        menu_value[i] = text(menu_row[i], &f_cn16, C_T2, 0, 0, "");
        lv_obj_align(menu_value[i], LV_ALIGN_RIGHT_MID, -10, 0);
    }
    menu_hint = text(display_menu, &f_cn16, C_T2, 0, 0, "上下选择  确认切换");
    lv_obj_align(menu_hint, LV_ALIGN_TOP_MID, 0, 228);
    lv_obj_t *hint = text(display_menu, &f_cn16, C_T2, 0, 0, "长按确认保存  长按下取消");
    lv_obj_align(hint, LV_ALIGN_TOP_MID, 0, 252);
    render_display_menu();
}

static void cancel_display_menu(void)
{
    if (!display_menu) return;
    shot_on = false;
    lv_obj_delete(display_menu);
    display_menu = NULL;
    backlight(display_settings.brightness);
}

// Updates the screen only. Temporary previews never write the NVS partition.
static void use_display(xuan_display_t next)
{
    display_settings = next;
    cancel_display_menu();
    close_battery_panel(battery_timeout);
    bool rebuilding = cur_page == PG_OVERVIEW;
    if (rebuilding) cur_page = -1; // The two layouts own different widgets.
    show_page(PG_OVERVIEW);
    if (rebuilding) render_current_page();
    manual_page = false;
    last_input_ms = last_page_ms = (uint32_t)(esp_timer_get_time() / 1000);
    screen_on = true;
    backlight(display_settings.brightness);
}

// Called only by the key or console task with the LVGL lock held.
static bool apply_display(xuan_display_t next)
{
    if (!save_display(next)) return false;
    saved_display = next;
    preview_until_us = 0;
    use_display(next);
    return true;
}

static bool preview_display(const char *mode)
{
    if (!mode || display_menu) return false;
    xuan_display_t next = saved_display;
    if (!strcmp(mode, "desk")) next.mode = DISPLAY_DESK;
    else if (!strcmp(mode, "rotate")) next.mode = DISPLAY_ROTATE;
    else if (strcmp(mode, "off")) return false;
    preview_until_us = !strcmp(mode, "off") ? 0 : esp_timer_get_time() + 90000000LL;
    use_display(next);
    return true;
}

static void menu_key(int k)
{
    if (k == K_DOWN_LONG) { cancel_display_menu(); return; }
    if (k == K_OK_LONG) {
        if (!apply_display(draft)) {
            lv_label_set_text(menu_hint, "保存失败，请重试");
            lv_obj_set_style_text_color(menu_hint, lv_color_hex(C_CRIT), 0);
        }
        return;
    }
    if (k == K_UP) selected = (selected + 3) % 4;
    if (k == K_DOWN) selected = (selected + 1) % 4;
    if (k == K_OK) xuan_cycle_setting(&draft, selected);
    render_display_menu();
}

static void display_tick(lv_timer_t *timer)
{
    (void)timer;
    uint32_t now = (uint32_t)(esp_timer_get_time() / 1000);
    uint32_t idle = now - last_input_ms;
    if (shot_on && esp_timer_get_time() >= shot_deadline) shot_on = false;
    if (!shot_on && battery_pending) {
        battery_pending = false;
        render_battery(battery_sample.soc);
        if (!lv_obj_is_hidden(battery_panel)) update_battery_panel();
    }
    if (display_menu && idle >= 20000) cancel_display_menu();
    if (display_menu) return;
    if (preview_until_us && esp_timer_get_time() >= preview_until_us) {
        preview_until_us = 0;
        use_display(saved_display);
        return;
    }

    unsigned level = xuan_backlight(display_settings, idle);
    if (cur_page == PG_REVENUE && (rv_unlocked || rv_input) && (!level || idle >= 60000))
        rv_relock();
    screen_on = level != 0;
    backlight(level);
    if (!level || shot_on || !lv_obj_is_hidden(battery_panel)) return;
    if (cur_page == PG_OVERVIEW && display_settings.mode != DISPLAY_PORTABLE) update_clock();
    if (xuan_rotation_due(display_settings, now - last_page_ms, idle, manual_page,
                          D.magic != DATA_MAGIC || splash != NULL)) {
        uint32_t anchor = xuan_rotation_anchor(display_settings, last_page_ms, now, manual_page);
        manual_page = false;
        show_page(xuan_next_public_page(cur_page, D.has_latest && !D.latest_untitled));
        last_page_ms = anchor;
    }
}

static void build_ui(void)
{
    lv_obj_t *s = lv_screen_active();
    lv_obj_set_style_bg_color(s, lv_color_hex(C_BG), 0);
    lv_obj_set_scrollable(s, false);
    // 顶栏
    box(s, 12, 11, 5, 15, C_ACCENT, 2);
    text(s, &lv_font_montserrat_20, C_T1, 24, 8, demo_mode ? "XUAN" : "XUAN / OS");
    if (demo_mode) text(s, &lv_font_montserrat_14, C_ACCENT, 92, 12, "DEMO");
    wifi_dot = box(s, 134, 17, 8, 8, C_LINE, 4);
    lv_obj_set_hidden(wifi_dot, demo_mode);
    lbl_batt = text(s, &lv_font_montserrat_14, C_T3, 146, 12, "--%");
    lv_obj_set_width(lbl_batt, 40);
    lv_obj_set_style_text_align(lbl_batt, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_t *bt = box(s, 192, 13, 30, 16, C_BG, 5);
    lv_obj_set_style_border_width(bt, 2, 0);
    lv_obj_set_style_border_color(bt, lv_color_hex(0xb4b4bb), 0);
    batt_fill = box(bt, 2, 2, 22, 8, C_LINE, 2);
    box(s, 223, 18, 3, 6, 0xb4b4bb, 1);
    lv_obj_set_hidden(batt_fill, true);
    // 内容区
    page = box(s, 10, 44, 220, 250, C_BG, 0);
    lv_obj_set_style_bg_opa(page, LV_OPA_TRANSP, 0);
    // 底栏：页码点 + 状态
    lv_obj_t *dotrow = lv_obj_create(s);
    lv_obj_remove_style_all(dotrow);
    lv_obj_set_size(dotrow, LV_SIZE_CONTENT, 6);
    lv_obj_set_flex_flow(dotrow, LV_FLEX_FLOW_ROW);
    lv_obj_set_style_pad_column(dotrow, 5, 0);
    lv_obj_set_pos(dotrow, 12, 304);
    for (int i = 0; i < PG_COUNT; i++) {
        dots[i] = lv_obj_create(dotrow);
        lv_obj_remove_style_all(dots[i]);
        lv_obj_set_size(dots[i], 6, 6);
        lv_obj_set_style_radius(dots[i], 3, 0);
        lv_obj_set_style_bg_opa(dots[i], LV_OPA_COVER, 0);
    }
    lbl_status = text(s, &f_cn13, C_T3, 0, 0, "");
    lv_obj_set_width(lbl_status, 130);
    lv_obj_set_style_text_align(lbl_status, LV_TEXT_ALIGN_RIGHT, 0);
    lv_obj_set_pos(lbl_status, 98, 299);
    show_page(0);
    build_battery_panel();
    lv_timer_create(display_tick, 500, NULL);
}

static void build_splash(const char *msg)
{
    // Keep the battery and network indicators visible while waiting for the first snapshot.
    splash = box(lv_screen_active(), 0, 40, LCD_HRES, LCD_VRES - 40, C_BG, 0);
    lv_obj_t *mark = box(splash, 0, 0, 44, 44, C_ACCENT, 8);
    lv_obj_align(mark, LV_ALIGN_CENTER, 0, -39);
    lv_obj_t *l = text(splash, &lv_font_montserrat_28, C_T1, 0, 0, "XUAN OS");
    lv_obj_align(l, LV_ALIGN_CENTER, 0, 34);
    splash_msg = text(splash, &f_cn13, C_T2, 0, 0, msg);
    lv_obj_set_width(splash_msg, 220);
    lv_obj_set_style_text_align(splash_msg, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(splash_msg, LV_ALIGN_CENTER, 0, 66);
}

static void set_status(const char *s)
{
    lvgl_port_lock(0);
    shot_on = false;
    lv_label_set_text(lbl_status, s);
    if (splash) lv_label_set_text(splash_msg, s);
    lvgl_port_unlock();
}

static void set_big(lv_obj_t *l, const char *s)
{
    lv_point_t sz;
    const lv_font_t *fonts[] = {&f_num40, &f_num30, &f_num22};
    int i = 0;
    for (; i < 2; ++i) {
        lv_text_get_size(&sz, s, fonts[i], 0, 0, LV_COORD_MAX, LV_TEXT_FLAG_NONE);
        if (sz.x <= 188) break;
    }
    lv_obj_set_style_text_font(l, fonts[i], 0);
    lv_obj_set_style_translate_y(l, i * 6, 0);
    lv_label_set_text(l, s);
}
// 把数据刷到界面（调用方持有 LVGL 锁）
static void draw_fan_trend(lv_obj_t *parent, int y, int days)
{
    const int *values = D.history30 + 30 - days;
    int minimum = INT_MAX, maximum = -1, count = 0;
    for (int i = 0; i < days; i++) {
        if (values[i] < 0) continue;
        if (values[i] < minimum) minimum = values[i];
        if (values[i] > maximum) maximum = values[i];
        count++;
    }
    box(parent, 16, y, 188, 1, C_LINE, 0);
    lv_obj_t *title = text(parent, &f_cn13, C_T2, 16, y + 7, "");
    lv_label_set_text_fmt(title, "%d 天粉丝", days);
    lv_obj_t *coverage = text(parent, &lv_font_montserrat_14, C_T3, 0, 0, "");
    lv_label_set_text_fmt(coverage, "%d/%d", count, days);
    lv_obj_align(coverage, LV_ALIGN_TOP_RIGHT, -16, y + 6);
    box(parent, 16, y + 28, 188, 29, C_BG, 3);
    box(parent, 16, y + 42, 188, 1, C_LINE, 0);
    for (int i = 0; i < days; i++) {
        int py = xuan_chart_y(values[i], minimum, maximum, 24);
        if (py < 0) continue;
        int px = 18 + i * 182 / (days - 1);
        box(parent, px, y + 30 + py, 4, 4, days == 7 ? C_ACCENT : C_WARM, 2);
    }
}
static void fit_deltas(void)
{
    lv_obj_t *today = lv_obj_get_parent(ov_today), *week = lv_obj_get_parent(ov_week);
    lv_obj_set_style_pad_hor(today, 10, 0);
    lv_obj_set_style_pad_hor(week, 10, 0);
    lv_obj_update_layout(today);
    if (lv_obj_get_width(today) + lv_obj_get_width(week) + 8 > 188) {
        char a[24];
        lv_label_set_text_fmt(ov_today, "今日 %s", D.today_known ? compact_count(D.today, true, a) : "--");
        lv_label_set_text_fmt(ov_week, "7 天 %s", D.week_known ? compact_count(D.week, true, a) : "--");
        lv_obj_set_style_pad_hor(today, 6, 0);
        lv_obj_set_style_pad_hor(week, 6, 0);
        lv_obj_update_layout(today);
    }
    lv_obj_set_x(week, 16 + lv_obj_get_width(today) + 8);
}

static void render_overview(const int *idx, int n)
{
    char a[24];
    set_big(ov_total, commas(D.total, a));
    lv_label_set_text_fmt(ov_today, "今日 %s", D.today_known ? signedc(D.today, a) : "--");
    lv_label_set_text_fmt(ov_week, "7 天 %s", D.week_known ? signedc(D.week, a) : "--");
    lv_obj_set_style_text_color(ov_today, lv_color_hex(!D.today_known ? C_T2 : D.today < 0 ? C_CRIT : C_GOOD), 0);
    lv_obj_set_style_bg_color(lv_obj_get_parent(ov_today),
                               lv_color_hex(!D.today_known ? C_INFO_BG : D.today < 0 ? C_CRIT_BG : C_GOOD_BG), 0);
    lv_obj_set_style_text_color(ov_week, lv_color_hex(!D.week_known ? C_T2 : D.week < 0 ? C_CRIT : C_GOOD), 0);
    lv_obj_set_style_bg_color(lv_obj_get_parent(ov_week),
                               lv_color_hex(D.week_known && D.week < 0 ? C_CRIT_BG : C_INFO_BG), 0);
    fit_deltas();
    if (display_settings.mode != DISPLAY_PORTABLE) {
        update_clock();
        return;
    }

    // Round cumulative positions so complete breakdowns sum to 100%. Leave
    // unreported totals uncoloured instead of assigning them to the last row.
    lv_obj_clean(ov_bar);
    int64_t total = 0, prefix = 0;
    for (int i = 0; i < n; ++i) total += D.plat[idx[i]].total;
    if (D.total > total) total = D.total;
    int shares[MAX_PLAT] = {0};
    int x = 0, percent = 0;
    for (int i = 0; i < n && total > 0; i++) {
        plat_t *p = &D.plat[idx[i]];
        prefix += p->total;
        int right = (int)((188 * prefix + total / 2) / total);
        int next = (int)((100 * prefix + total / 2) / total);
        shares[i] = next - percent;
        percent = next;
        int m = plat_meta(p->id), w = right - x;
        if (w < 1) continue;
        box(ov_bar, x, 0, w > 1 ? w - 1 : w, 10, m >= 0 ? PLATS[m].color : C_T3, 0);
        x += w;
    }
    for (int i = 0; i < 4; i++) {
        lv_obj_clean(ov_legend[i]);
        if (i >= n) continue;
        plat_t *p = &D.plat[idx[i]];
        int m = plat_meta(p->id);
        box(ov_legend[i], 0, 4, 8, 8, m >= 0 ? PLATS[m].color : C_T3, 4);
        lv_obj_t *l = text(ov_legend[i], &f_cn13, C_T2, 12, 0, "");
        lv_label_set_text_fmt(l, "%s %d%%", p->name, shares[i]);
    }
}

static void render_platforms(const int *idx, int n)
{
    char a[24], b[24];
    lv_obj_clean(pl_card);
    for (int i = 0; i < n && i < 6; i++) {
        plat_t *p = &D.plat[idx[i]];
        int m = plat_meta(p->id), y = 4 + i * 40;
        if (m >= 0 && PLATS[m].icon) {
            lv_obj_t *ic = lv_image_create(pl_card);
            lv_image_set_src(ic, PLATS[m].icon);
            lv_obj_set_pos(ic, 14, y + 7);
        } else {
            lv_obj_t *t = box(pl_card, 14, y + 7, 26, 26, m >= 0 ? PLATS[m].color : C_T3, 7);
            lv_obj_t *l = text(t, &f_cn13, 0xffffff, 0, 0, "");
            char ini[2] = {p->name[0] >= 'a' && p->name[0] <= 'z' ? p->name[0] - 32 : p->name[0], 0};
            lv_label_set_text(l, (unsigned char)p->name[0] < 128 ? ini : "");
            lv_obj_center(l);
        }
        lv_obj_t *name = text(pl_card, &f_cn16, C_T1, 50, y + 3, p->name);
        lv_obj_set_width(name, 77);
        lv_label_set_long_mode(name, LV_LABEL_LONG_DOT);
        lv_obj_t *d = text(pl_card, &f_cn13, p->today > 0 ? C_GOOD : p->today < 0 ? C_CRIT : C_T3, 50, y + 22, "");
        lv_label_set_text_fmt(d, "今日 %s", p->today_known ? compact_count(p->today, true, a) : "--");
        bool large = p->total >= 100000;
        lv_obj_t *t = text(pl_card, large ? &lv_font_montserrat_20 : &f_num22, C_T1, 0, 0,
                           large ? compact_count(p->total, false, b) : commas(p->total, b));
        lv_obj_align(t, LV_ALIGN_TOP_RIGHT, -14, y + 9);
        if (i < n - 1 && i < 5) box(pl_card, 50, y + 39, 156, 1, C_LINE, 0);
    }
    if (n <= 2) {
        draw_fan_trend(pl_card, 94, 7);
        draw_fan_trend(pl_card, 165, 30);
    }
}

static void render_latest(void)
{
    char a[24];
    if (D.has_latest) {
        if (D.hours < 1)
            lv_label_set_text(la_when, "最新一期 · 刚刚发布");
        else if (D.hours < 48)
            lv_label_set_text_fmt(la_when, "最新一期 · %d 小时前", D.hours);
        else
            lv_label_set_text_fmt(la_when, "最新一期 · %d 天前", D.hours / 24);
        lv_label_set_text(la_title, D.title);
        set_big(la_views, commas(D.views, a));
        lv_label_set_text_fmt(la_inter, "互动 %s", D.inter < 0 ? "--" : commas(D.inter, a));
    } else {
        lv_label_set_text(la_when, "最新一期");
        lv_label_set_text(la_title, "还没有已发布的内容");
        set_big(la_views, "--");
        lv_label_set_text(la_inter, "互动 --");
    }
}

static void render_current_page(void)
{
    if (cur_page == PG_MESSAGES) { render_messages(messages_connected); return; }
    if (cur_page == PG_STUDIO) { render_studio(studio_connected); return; }
    if (cur_page == PG_OPS) { render_ops(); return; }
    if (D.magic != DATA_MAGIC) return;
    char a[24], b[24];
    if (cur_page == PG_OVERVIEW || cur_page == PG_PLATS) {
        int idx[MAX_PLAT], n = 0;
        for (int i = 0; i < D.nplat && i < MAX_PLAT; i++)
            if (D.plat[i].total >= 0) idx[n++] = i;
        for (int i = 0; i < n; i++)
            for (int j = i + 1; j < n; j++)
                if (D.plat[idx[j]].total > D.plat[idx[i]].total) {
                    int t = idx[i];
                    idx[i] = idx[j];
                    idx[j] = t;
                }
        if (cur_page == PG_OVERVIEW) render_overview(idx, n);
        else render_platforms(idx, n);
    } else if (cur_page == PG_LATEST) {
        render_latest();
    } else if (cur_page == PG_SITE && D.has_site) {
        lv_label_set_text(st_name, D.site_name);
        set_big(st_users, commas(D.users, a));
        lv_label_set_text_fmt(st_reg, "注册 %s", signedc(D.reg, a));
        lv_label_set_text_fmt(st_vip, "VIP %s", signedc(D.vip, a));
        lv_obj_update_layout(lv_obj_get_parent(st_reg));
        lv_obj_set_x(lv_obj_get_parent(st_vip), 16 + lv_obj_get_width(lv_obj_get_parent(st_reg)) + 8);
    } else if (cur_page == PG_REVENUE && D.has_site) {
        snprintf(b, sizeof b, "¥%s", commas(D.revenue, a));
        set_big(rv_amount, b);
    }
}

static void render(void)
{
    if (D.magic != DATA_MAGIC) return;
    shot_on = false;
    studio_connected = !D.demo;
    int count = (!D.demo && D.has_site) ? PG_COUNT : PG_SITE;
    if (count != visible_pages) {
        visible_pages = count;
        show_page(cur_page < visible_pages ? cur_page : 0);
    } else {
        render_current_page();
    }
    if (D.demo) {
        lv_obj_set_style_text_font(lbl_status, &lv_font_montserrat_14, 0);
        lv_label_set_text(lbl_status, "DEMO / OFFLINE");
    } else {
        lv_obj_set_style_text_font(lbl_status, &f_cn13, 0);
        lv_label_set_text_fmt(lbl_status, "%s %s", D.updated, D.stale ? "未更新" : "更新");
        lv_obj_set_style_bg_color(wifi_dot, lv_color_hex(D.stale ? C_WARM : C_GOOD), 0);
    }
    if (splash) {
        lv_obj_delete(splash);
        splash = NULL;
    }
}

// ---------- 屏幕与截图 ----------
static lv_display_flush_cb_t orig_flush;
static xuan_stripe_t shot_stripe;
static TaskHandle_t shot_reader;

// The port invokes this with the LVGL lock. Never do USB I/O or wait here.
static void flush_wrap(lv_display_t *d, const lv_area_t *a, uint8_t *px)
{
    if (shot_on && shot_reader &&
        xuan_copy_stripe(&shot_stripe, a->x1, a->y1, a->x2, a->y2, px)) {
        TaskHandle_t reader = shot_reader;
        shot_reader = NULL; // The console now owns the bytes until the next request.
        xTaskNotifyGive(reader);
    }
    orig_flush(d, a, px);
}

static bool send_stripe(const uint8_t *pixels, int y)
{
    static const char hex[] = "0123456789abcdef";
    char chunk[512];
    printf("\n#SHOT 0 %d %d %d ", y, LCD_HRES - 1, y + XUAN_SHOT_LINES - 1);
    for (int i = 0; i < XUAN_SHOT_BYTES; ) {
        size_t used = 0;
        while (i < XUAN_SHOT_BYTES && used < sizeof chunk) {
            uint8_t v = pixels[i++];
            chunk[used++] = hex[v >> 4];
            chunk[used++] = hex[v & 15];
        }
        if (fwrite(chunk, 1, used, stdout) != used) return false;
    }
    return putchar('\n') != EOF;
}

static void capture_screen(void)
{
    uint8_t *pixels = malloc(XUAN_SHOT_BYTES);
    if (!pixels) { puts("#SHOTERR memory\n#SHOTEND"); return; }
    vTaskDelay(pdMS_TO_TICKS(160)); // Let page fade-in finish before the first stripe.
    lvgl_port_lock(0);
    shot_on = true;
    shot_deadline = esp_timer_get_time() + 35000000LL;
    lvgl_port_unlock();

    bool complete = true;
    for (int y = 0; y < LCD_VRES; y += XUAN_SHOT_LINES) {
        lv_area_t rect = {0, y, LCD_HRES - 1, y + XUAN_SHOT_LINES - 1};
        ulTaskNotifyTake(pdTRUE, 0);
        lvgl_port_lock(0);
        bool active = shot_on;
        if (active) {
            shot_stripe = (xuan_stripe_t){.pixels = pixels, .y = y};
            shot_reader = xTaskGetCurrentTaskHandle();
            lv_obj_invalidate_area(lv_screen_active(), &rect);
        }
        lvgl_port_unlock();
        if (!active || !ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(1200)) ||
            !send_stripe(pixels, y)) {
            complete = false;
            break;
        }
    }
    lvgl_port_lock(0);
    complete &= shot_on;
    shot_reader = NULL;
    shot_stripe = (xuan_stripe_t){0};
    shot_on = false;
    lvgl_port_unlock();
    free(pixels);
    if (!complete) puts("\n#SHOTERR interrupted");
    puts("#SHOTEND");
}
static void backlight(int pct)
{
    static bool inited;
    if (pct == backlight_level) return;
    if (!inited) {
        ledc_timer_config_t t = {.speed_mode = LEDC_LOW_SPEED_MODE, .timer_num = LEDC_TIMER_0, .duty_resolution = LEDC_TIMER_10_BIT, .freq_hz = 5000, .clk_cfg = LEDC_AUTO_CLK};
        ledc_timer_config(&t);
        ledc_channel_config_t c = {.gpio_num = PIN_LCD_BL, .speed_mode = LEDC_LOW_SPEED_MODE, .channel = LEDC_CHANNEL_0, .timer_sel = LEDC_TIMER_0, .duty = 0};
        ledc_channel_config(&c);
        inited = true;
    }
    if (ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, 1023 * pct / 100) == ESP_OK &&
        ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0) == ESP_OK) backlight_level = pct;
}
static void display_init(void)
{
    spi_bus_config_t bus = {.mosi_io_num = PIN_LCD_MOSI, .miso_io_num = -1, .sclk_io_num = PIN_LCD_SCLK, .quadwp_io_num = -1, .quadhd_io_num = -1, .max_transfer_sz = LCD_HRES * 40 * 2};
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_spi_config_t ioc = {.cs_gpio_num = PIN_LCD_CS, .dc_gpio_num = PIN_LCD_DC, .spi_mode = 0, .pclk_hz = LCD_PCLK_HZ, .trans_queue_depth = 10, .lcd_cmd_bits = 8, .lcd_param_bits = 8};
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &ioc, &io));
    esp_lcd_panel_handle_t panel;
    esp_lcd_panel_dev_config_t pc = {.reset_gpio_num = -1, .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB, .bits_per_pixel = 16};
    ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(io, &pc, &panel));
    esp_lcd_panel_reset(panel);
    esp_lcd_panel_init(panel);
    esp_lcd_panel_invert_color(panel, true);
    esp_lcd_panel_disp_on_off(panel, true);
    lvgl_port_cfg_t lc = ESP_LVGL_PORT_INIT_CONFIG();
    lc.task_stack = 8192;
    lvgl_port_init(&lc);
    lvgl_port_display_cfg_t dc = {.io_handle = io, .panel_handle = panel, .buffer_size = LCD_HRES * 40, .double_buffer = false, .hres = LCD_HRES, .vres = LCD_VRES,
                                  .color_format = LV_COLOR_FORMAT_RGB565, .flags = {.swap_bytes = true}};
    lv_display_t *d = lvgl_port_add_disp(&dc);
    orig_flush = d->flush_cb;
    lv_display_set_flush_cb(d, flush_wrap);
}

// ---------- 电量（CW2017） ----------
static i2c_master_dev_handle_t cw;
static void battery_init(void)
{
    i2c_master_bus_config_t bc = {.i2c_port = 0, .sda_io_num = PIN_I2C_SDA, .scl_io_num = PIN_I2C_SCL, .clk_source = I2C_CLK_SRC_DEFAULT, .glitch_ignore_cnt = 7, .flags.enable_internal_pullup = true};
    i2c_master_bus_handle_t bus;
    if (i2c_new_master_bus(&bc, &bus) != ESP_OK) return;
    i2c_device_config_t dv = {.dev_addr_length = I2C_ADDR_BIT_LEN_7, .device_address = 0x63, .scl_speed_hz = 100000};
    i2c_master_bus_add_device(bus, &dv, &cw);
}
static TaskHandle_t battery_worker;
enum { BATTERY_REFRESH = 1, BATTERY_REPORT = 2 };

static bool battery_read_register(void *ctx, uint8_t reg, uint8_t *out, size_t len)
{
    (void)ctx;
    return cw && i2c_master_transmit_receive(cw, &reg, 1, out, len, 100) == ESP_OK;
}

// One owner for the gauge. Neither HTTP timeouts nor I2C reads hold up the UI.
static void battery_task(void *arg)
{
    uint32_t events = 0;
    for (;;) {
        xuan_battery_sample_t sample = xuan_battery_read(battery_read_register, NULL);
        if (events & BATTERY_REPORT) {
            char report[64];
            xuan_battery_report(sample, report, sizeof report);
            puts(report);
        }
        lvgl_port_lock(0);
        if (shot_on) battery_pending = true;
        else if (battery_sample.soc != sample.soc) render_battery(sample.soc);
        battery_sample = sample;
        if (!shot_on && !lv_obj_is_hidden(battery_panel)) update_battery_panel();
        lvgl_port_unlock();
        events = 0;
        xTaskNotifyWait(0, UINT32_MAX, &events, pdMS_TO_TICKS(screen_on ? 5000 : 30000));
    }
}

// ---------- Wi-Fi 与取数 ----------
static EventGroupHandle_t wifi_ev;
#define EV_GOT_IP BIT0
#define EV_FAIL BIT1
static volatile bool wifi_up;
static void on_wifi(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        wifi_up = false;
        xEventGroupSetBits(wifi_ev, EV_FAIL);
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        wifi_up = true;
        xEventGroupSetBits(wifi_ev, EV_GOT_IP);
    }
}
static void wifi_init(void)
{
    wifi_ev = xEventGroupCreate();
    esp_netif_init();
    esp_event_loop_create_default();
    esp_netif_create_default_wifi_sta();
    wifi_init_config_t ic = WIFI_INIT_CONFIG_DEFAULT();
    esp_wifi_init(&ic);
    esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_wifi, NULL);
    esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_wifi, NULL);
    esp_wifi_set_mode(WIFI_MODE_STA);
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    esp_wifi_start();
}
static bool wifi_connect(void)
{
    if (wifi_up) return true;
    for (int i = 0; i < MAX_WIFI; i++) {
        if (!cfg_ssid[i][0]) continue;
        wifi_config_t wc = {0};
        strlcpy((char *)wc.sta.ssid, cfg_ssid[i], sizeof wc.sta.ssid);
        strlcpy((char *)wc.sta.password, cfg_pass[i], sizeof wc.sta.password);
        esp_wifi_disconnect();
        vTaskDelay(pdMS_TO_TICKS(100));
        xEventGroupClearBits(wifi_ev, EV_GOT_IP | EV_FAIL);
        esp_wifi_set_config(WIFI_IF_STA, &wc);
        esp_wifi_connect();
        EventBits_t b = xEventGroupWaitBits(wifi_ev, EV_GOT_IP | EV_FAIL, pdFALSE, pdFALSE, pdMS_TO_TICKS(12000));
        if (b & EV_GOT_IP) return true;
    }
    return false;
}

typedef struct {
    char *data;
    size_t len, capacity;
    bool overflow;
    xuan_clock_t clock;
} http_body_t;

static esp_err_t on_http(esp_http_client_event_t *e)
{
    http_body_t *body = e->user_data;
    if (e->event_id == HTTP_EVENT_ON_HEADER && e->header_key && !strcasecmp(e->header_key, "Date"))
        xuan_http_date(&body->clock, e->header_value, esp_timer_get_time());
    if (e->event_id != HTTP_EVENT_ON_DATA || !e->data_len) return ESP_OK;
    if (e->data_len < 0 || (size_t)e->data_len >= body->capacity - body->len) {
        body->overflow = true;
    } else if (!body->overflow) {
        memcpy(body->data + body->len, e->data, e->data_len);
        body->len += e->data_len;
    }
    return ESP_OK;
}

// Each request owns its response storage. Only the widget carries history and titles.
static const char *fetch_json(xuan_route_t route, int *status, cJSON **out)
{
    static const char *paths[POLL_COUNT] = {"/api/widget", "/api/messages", "/api/operations"};
    *status = 0;
    *out = NULL;
    if (!cfg_host[0]) return "未设置麦田 host";
    if (!cfg_token[0]) return "未设置口令";
    char url[128];
    int len = snprintf(url, sizeof url, "%s%s%s", strstr(cfg_host, "://") ? "" : "https://", cfg_host, paths[route]);
    if (len < 0 || len >= (int)sizeof url) return "麦田返回异常";
    http_body_t body = {.capacity = route == POLL_WIDGET ? 6144 : 1024};
    body.data = malloc(body.capacity);
    if (!body.data) return "内存不足";
    esp_http_client_config_t hc = {
        .url = url, .event_handler = on_http, .user_data = &body,
        .crt_bundle_attach = esp_crt_bundle_attach, .disable_auto_redirect = true,
        .timeout_ms = route == POLL_WIDGET ? 15000 : 4000,
    };
    esp_http_client_handle_t client = esp_http_client_init(&hc);
    esp_err_t err = ESP_FAIL;
    if (client) {
        err = esp_http_client_set_header(client, "x-widget-token", cfg_token);
        if (err == ESP_OK) err = esp_http_client_perform(client);
        if (err == ESP_OK) *status = esp_http_client_get_status_code(client);
        esp_http_client_cleanup(client);
    }
    const char *why = NULL;
    if (err != ESP_OK) why = "连不上麦田";
    else if (*status == 401 || *status == 403) why = "口令不对";
    else if (*status == 503 && route == POLL_WIDGET) why = "粉丝未更新";
    else if (*status != 200) why = "麦田返回异常";
    else if (body.overflow || memchr(body.data, 0, body.len)) why = "数据解析失败";
    else {
        body.data[body.len] = 0;
        *out = cJSON_ParseWithLengthOpts(body.data, body.len + 1, NULL, true);
        if (!*out) why = "数据解析失败";
        else if (body.clock.year && cJSON_IsObject(*out)) {
            lvgl_port_lock(0);
            if (body.clock.sampled_us >= desk_clock.sampled_us) desk_clock = body.clock;
            lvgl_port_unlock();
        }
    }
    free(body.data);
    if (why) ESP_LOGW(TAG, "%s err=%s code=%d", paths[route], esp_err_to_name(err), *status);
    return why;
}

static int jint(cJSON *o, const char *k)
{
    cJSON *v = cJSON_GetObjectItem(o, k);
    if (!cJSON_IsNumber(v)) return 0;
    if (v->valuedouble >= INT_MAX) return INT_MAX;
    if (v->valuedouble <= INT_MIN) return INT_MIN;
    return (int)(v->valuedouble + (v->valuedouble >= 0 ? 0.5 : -0.5));
}
static void jstr(cJSON *o, const char *k, char *dst, size_t n)
{
    cJSON *v = cJSON_GetObjectItem(o, k);
    if (!n || !cJSON_IsString(v)) return;
    const char *src = v->valuestring;
    size_t len = strlen(src);
    if (len >= n) {
        len = n - 1;
        while (len && ((unsigned char)src[len] & 0xc0) == 0x80) --len;
    }
    memcpy(dst, src, len);
    dst[len] = 0;
}

static bool valid_count(const cJSON *v)
{
    return cJSON_IsNumber(v) && v->valuedouble >= 0 && v->valuedouble == v->valueint;
}
// 返回 NULL 表示成功，否则是给人看的原因
static const char *fetch_widget(int *status)
{
    cJSON *j;
    const char *why = fetch_json(POLL_WIDGET, status, &j);
    if (why) return why;
    cJSON *f = cJSON_GetObjectItem(j, "fans");
    cJSON *list = cJSON_GetObjectItem(j, "platforms");
    if (!cJSON_IsObject(f) || !cJSON_IsArray(list) ||
        !valid_count(cJSON_GetObjectItem(f, "total")) ||
        !cJSON_IsNumber(cJSON_GetObjectItem(f, "today")) ||
        !cJSON_IsNumber(cJSON_GetObjectItem(f, "week"))) {
        cJSON_Delete(j);
        return "数据解析失败";
    }
    data_t *n = calloc(1, sizeof(data_t));
    if (!n) { cJSON_Delete(j); return "内存不足"; }
    for (int i = 0; i < 30; i++) n->history30[i] = -1;
    cJSON *history = cJSON_GetObjectItem(j, "history30");
    if (cJSON_IsArray(history) && cJSON_GetArraySize(history) == 30) {
        for (int i = 0; i < 30; i++) {
            cJSON *point = cJSON_GetArrayItem(history, i);
            if (cJSON_IsNumber(point) && point->valuedouble >= 0 && point->valuedouble <= INT_MAX)
                n->history30[i] = point->valueint;
        }
    }
    n->stale = cJSON_IsTrue(cJSON_GetObjectItem(j, "stale"));
    n->total = jint(f, "total");
    n->today = jint(f, "today");
    n->week = jint(f, "week");
    n->today_known = !cJSON_IsFalse(cJSON_GetObjectItem(f, "todayKnown"));
    n->week_known = !cJSON_IsFalse(cJSON_GetObjectItem(f, "weekKnown"));
    cJSON *p;
    cJSON_ArrayForEach(p, cJSON_GetObjectItem(j, "platforms"))
    {
        if (n->nplat >= MAX_PLAT) break;
        if (!valid_count(cJSON_GetObjectItem(p, "total"))) continue;
        plat_t *q = &n->plat[n->nplat++];
        jstr(p, "id", q->id, sizeof q->id);
        jstr(p, "name", q->name, sizeof q->name);
        q->total = jint(p, "total");
        q->today = jint(p, "today");
        q->week = jint(p, "week");
        q->today_known = !cJSON_IsFalse(cJSON_GetObjectItem(p, "todayKnown"));
        q->week_known = !cJSON_IsFalse(cJSON_GetObjectItem(p, "weekKnown"));
    }
    cJSON *l = cJSON_GetObjectItem(j, "latest");
    if (cJSON_IsObject(l) && valid_count(cJSON_GetObjectItem(l, "views")) &&
        valid_count(cJSON_GetObjectItem(l, "hours"))) {
        jstr(l, "title", n->title, sizeof n->title);
        n->has_latest = n->title[0] != 0;
        cJSON *known = cJSON_GetObjectItem(l, "titleKnown");
        n->latest_untitled = cJSON_IsBool(known) ? cJSON_IsFalse(known) : xuan_legacy_video_id(n->title);
        if (n->latest_untitled && xuan_legacy_video_id(n->title))
            strcpy(n->title, "抖音 · 暂无标题");
        n->views = jint(l, "views");
        n->inter = valid_count(cJSON_GetObjectItem(l, "inter")) ? jint(l, "inter") : -1;
        n->hours = jint(l, "hours");
    }
    cJSON *studio=cJSON_GetObjectItem(j,"studio");
    if(cJSON_IsObject(studio)){
        const char *keys[]={"planned","awaiting","scheduled","published","errors","unknown"};
        cJSON *src=cJSON_GetObjectItem(studio,"source"),*total=cJSON_GetObjectItem(studio,"total");
        double counts[XUAN_STUDIO_COUNT];
        bool valid=cJSON_IsString(src)&&cJSON_IsNumber(total);
        for(int i=0;i<XUAN_STUDIO_COUNT;i++){
            cJSON *v=cJSON_GetObjectItem(studio,keys[i]);
            if(!cJSON_IsNumber(v)){valid=false;counts[i]=-1;}else counts[i]=v->valuedouble;
        }
        if(valid&&xuan_studio_valid(counts,total->valuedouble)){
            n->studio_source=!strcmp(src->valuestring,"demo")?1:!strcmp(src->valuestring,"live")?2:0;
            if(n->studio_source)for(int i=0;i<XUAN_STUDIO_COUNT;i++)n->studio_counts[i]=(int)counts[i];
        }
    }
    cJSON *s = cJSON_GetObjectItem(j, "site");
    if (cJSON_IsObject(s)) {
        n->has_site = true;
        strcpy(n->site_name, "知识站");
        jstr(s, "name", n->site_name, sizeof n->site_name);
        n->users = jint(s, "users");
        n->reg = jint(s, "reg");
        n->vip = jint(s, "vip");
        n->revenue = jint(s, "revenue");
    }
    // now 是 UTC 的 ISO 时间，换成北京时间的 HH:MM
    char now[32] = "";
    jstr(j, "now", now, sizeof now);
    if (strlen(now) >= 16) snprintf(n->updated, sizeof n->updated, "%02d:%c%c", (atoi(now + 11) + 8) % 24, now[14], now[15]);
    n->magic = DATA_MAGIC;
    cJSON_Delete(j);
    lvgl_port_lock(0);
    D = *n;
    render();
    lvgl_port_unlock();
    free(n);
    return NULL;
}

// Run on LVGL's thread so a slow Wi-Fi connection cannot delay cache expiry.
static void expire_messages(lv_timer_t *timer)
{
    (void)timer;
    int64_t now = esp_timer_get_time();
    bool changed = false;
    for (int i = 0; i < 2; i++) {
        if (message_cache[i].badge[0] && !xuan_message_known(&message_cache[i], now)) {
            memset(&message_cache[i], 0, sizeof message_cache[i]);
            changed = true;
        }
    }
    if (changed) render_messages(messages_connected);
}

static bool fetch_messages(bool online, int *status)
{
    xuan_message_t next[2] = {0};
    int64_t started = esp_timer_get_time();
    cJSON *j = NULL;
    bool received = online && !fetch_json(POLL_MESSAGES, status, &j);
    const char *ids[] = {"douyin", "xhs"};
    for (int i = 0; received && i < 2; i++) {
        cJSON *item = cJSON_GetObjectItem(j, ids[i]);
        cJSON *badge = cJSON_GetObjectItem(item, "badge");
        cJSON *at = cJSON_GetObjectItem(item, "checkedAt");
        cJSON *ttl = cJSON_GetObjectItem(item, "validForSeconds");
        // An explicit unknown is authoritative. A malformed response is a failed refresh.
        if (cJSON_IsNull(badge) && cJSON_IsNumber(ttl) && ttl->valuedouble == 0) continue;
        received = cJSON_IsString(badge) && cJSON_IsString(at) && cJSON_IsNumber(ttl) &&
                   xuan_message_set(&next[i], badge->valuestring, at->valuestring, ttl->valuedouble, started);
    }
    cJSON_Delete(j);
    lvgl_port_lock(0);
    messages_connected = received;
    if (received) memcpy(message_cache, next, sizeof next);
    render_messages(received);
    lvgl_port_unlock();
    return received;
}

static bool fetch_ops(bool online, int *status)
{
    static const char *keys[] = {"drafts", "exported", "attention", "platformAttention", "overdue", "reviewDue"};
    int source = 0;
    double values[XUAN_OPS_COUNT];
    cJSON *j = NULL;
    if (online && !fetch_json(POLL_OPS, status, &j)) {
        cJSON *src = cJSON_GetObjectItem(j, "source"), *total = cJSON_GetObjectItem(j, "total");
        for (int i = 0; i < XUAN_OPS_COUNT; i++) {
            cJSON *v = cJSON_GetObjectItem(j, keys[i]);
            values[i] = cJSON_IsNumber(v) ? v->valuedouble : -1;
        }
        if (cJSON_IsString(src) && cJSON_IsNumber(total) && xuan_ops_valid(values, total->valuedouble))
            source = !strcmp(src->valuestring, "demo") ? 1 : !strcmp(src->valuestring, "live") ? 2 : 0;
    }
    cJSON_Delete(j);
    lvgl_port_lock(0);
    ops_fresh = source != 0;
    if (ops_fresh) {
        ops_source = source;
        for (int i = 0; i < XUAN_OPS_COUNT; i++) ops_counts[i] = (int)values[i];
    }
    render_ops();
    lvgl_port_unlock();
    return source != 0;
}
static atomic_bool want_refresh = true;
static void refresh_routes(xuan_poll_t polls[POLL_COUNT], bool force, bool online)
{
    int64_t now = esp_timer_get_time();
    int status = 0;
    if (xuan_poll_due(&polls[POLL_MESSAGES], now, force)) {
        bool ok = fetch_messages(online, &status);
        xuan_poll_finish(&polls[POLL_MESSAGES], POLL_MESSAGES, status, ok, esp_timer_get_time());
    }
    if (xuan_poll_due(&polls[POLL_WIDGET], now, force)) {
        status = 0;
        const char *why = online ? fetch_widget(&status) : "Wi-Fi 连不上";
        if (why) {
            set_status(why);
            lvgl_port_lock(0);
            render_studio(false);
            lvgl_port_unlock();
        }
        xuan_poll_finish(&polls[POLL_WIDGET], POLL_WIDGET, status, !why, esp_timer_get_time());
    }
    lvgl_port_lock(0);
    // A badge-only installation has no widget snapshot to dismiss the boot screen.
    if (splash && messages_connected) show_page(PG_MESSAGES);
    lvgl_port_unlock();
    if (xuan_poll_due(&polls[POLL_OPS], now, force)) {
        status = 0;
        bool ok = fetch_ops(online, &status);
        xuan_poll_finish(&polls[POLL_OPS], POLL_OPS, status, ok, esp_timer_get_time());
    }
}

static void net_task(void *arg)
{
    xuan_poll_t polls[POLL_COUNT] = {0};
    bool previous_wifi = false;
    while (1) {
        int64_t now = esp_timer_get_time();
        bool force = atomic_exchange(&want_refresh, false) || (previous_wifi && !wifi_up);
        bool due = force;
        for (int i = 0; i < POLL_COUNT; i++) due |= xuan_poll_due(&polls[i], now, false);
        if (due) {
            force |= !wifi_up;
            if (xuan_poll_due(&polls[POLL_WIDGET], now, force)) set_status("正在更新…");
            bool online = wifi_connect();
            if (force || !online) {
                lvgl_port_lock(0);
                lv_obj_set_style_bg_color(wifi_dot, lv_color_hex(online ? C_WARM : C_T3), 0);
                lvgl_port_unlock();
            }
            refresh_routes(polls, force || !online, online);
            previous_wifi = online;
        }
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}

// ---------- 按键 ----------
static void wake_screen(void)
{
    last_input_ms = (unsigned)(esp_timer_get_time() / 1000);
    manual_page = true;
    backlight(display_menu ? draft.brightness : display_settings.brightness);
    if (!screen_on) {
        screen_on = true;
        if (battery_worker) xTaskNotify(battery_worker, BATTERY_REFRESH, eSetBits);
    }
}
static void on_key(int k)
{
    lvgl_port_lock(0);
    shot_on = false;
    wake_screen();
    if (k == K_WAKE) { lvgl_port_unlock(); return; }
    if (k == K_DOWN_LONG && cur_page == PG_REVENUE) k = K_DOWN;
    if (display_menu) {
        menu_key(k);
    } else if (!lv_obj_is_hidden(battery_panel)) {
        close_battery_panel(battery_timeout);
    } else if (k == K_DOWN_LONG) {
        open_display_menu();
    } else if (k == K_OK_LONG && cur_page != PG_REVENUE) {
        open_battery_panel();
        if (battery_worker) xTaskNotify(battery_worker, BATTERY_REFRESH, eSetBits);
    } else if (cur_page == PG_REVENUE && rv_input) {
        int n = strlen(cfg_pin), len = strlen(rv_buf);
        rv_buf[len] = k == K_UP ? 'U' : k == K_DOWN ? 'D' : 'O';
        rv_buf[len + 1] = 0;
        if (len + 1 >= n) {
            rv_input = false;
            if (!strcmp(rv_buf, cfg_pin)) {
                rv_unlocked = true;
            } else {
                lv_label_set_text(rv_hint, "密码不对，按确认键重试");
                lv_obj_set_style_text_color(rv_hint, lv_color_hex(C_CRIT), 0);
            }
            rv_buf[0] = 0;
        }
        rv_refresh();
    } else if (k == K_UP) {
        show_page((cur_page + visible_pages - 1) % visible_pages);
    } else if (k == K_DOWN) {
        show_page((cur_page + 1) % visible_pages);
    } else if ((k == K_OK || k == K_OK_LONG) && cur_page == PG_REVENUE && !rv_unlocked) {
        rv_input = true;
        rv_buf[0] = 0;
        lv_label_set_text(rv_hint, "请按键输入密码");
        lv_obj_set_style_text_color(rv_hint, lv_color_hex(C_ACCENT), 0);
        rv_refresh();
    } else if (k == K_OK || k == K_OK_LONG) {
        want_refresh = true;
    }
    lvgl_port_unlock();
}
static int key_of(int mv) { return mv < 150 ? K_UP : mv < 450 ? K_DOWN : mv < 900 ? K_OK : K_NONE; }
static void key_task(void *arg)
{
    adc_oneshot_unit_handle_t adc;
    adc_oneshot_unit_init_cfg_t uc = {.unit_id = ADC_UNIT_1};
    adc_oneshot_new_unit(&uc, &adc);
    adc_oneshot_chan_cfg_t cc = {.atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT};
    adc_oneshot_config_channel(adc, BTN_ADC_CHANNEL, &cc);
    adc_cali_handle_t cali = NULL;
    adc_cali_curve_fitting_config_t cf = {.unit_id = ADC_UNIT_1, .chan = BTN_ADC_CHANNEL, .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_DEFAULT};
    adc_cali_create_scheme_curve_fitting(&cf, &cali);
    xuan_keys_t keys = {0};
    while (1) {
        int raw = 0, mv = 3000;
        int k = K_NONE;
        if (cali && adc_oneshot_read(adc, BTN_ADC_CHANNEL, &raw) == ESP_OK &&
            adc_cali_raw_to_voltage(cali, raw, &mv) == ESP_OK)
            k = xuan_key_update(&keys, key_of(mv), esp_timer_get_time(), screen_on);
        if (k != K_NONE) on_key(k);
        if (demo_mode && !screen_on && !keys.held) {
            lvgl_port_lock(0);
            bool sleep = !screen_on && !shot_on && display_settings.mode == DISPLAY_PORTABLE &&
                         (uint32_t)(esp_timer_get_time() / 1000) - last_input_ms >= 300000;
            lvgl_port_unlock();
            if (sleep) {
                ESP_LOGI(TAG, "deep sleep");
                esp_deep_sleep_enable_gpio_wakeup(BIT(0), ESP_GPIO_WAKEUP_GPIO_LOW);
                esp_deep_sleep_start();
            }
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}

// ---------- 串口指令（配置与调试） ----------
static void handle_line(char *s)
{
    char *a = strchr(s, ' ');
    if (a) *a++ = 0;
    if (!strcmp(s, "wifi") && a) { // wifi <序号0-2> <ssid> <密码>
        int i = atoi(a);
        char *ssid = strchr(a, ' ');
        if (!ssid || i < 0 || i >= MAX_WIFI) {
            printf("#ERR usage: wifi <0-2> <ssid> <pass>\n");
            return;
        }
        *ssid++ = 0;
        char *pass = strchr(ssid, ' ');
        if (pass) *pass++ = 0;
        char k[8];
        snprintf(k, sizeof k, "ssid%d", i);
        cfg_set(k, ssid);
        snprintf(k, sizeof k, "pass%d", i);
        cfg_set(k, pass ? pass : "");
        strlcpy(cfg_ssid[i], ssid, sizeof cfg_ssid[i]);
        strlcpy(cfg_pass[i], pass ? pass : "", sizeof cfg_pass[i]);
        printf("#OK wifi%d\n", i);
        want_refresh = true;
    } else if (!strcmp(s, "token") && a) {
        cfg_set("token", a);
        strlcpy(cfg_token, a, sizeof cfg_token);
        printf("#OK token\n");
        want_refresh = true;
    } else if (!strcmp(s, "host") && a) {
        cfg_set("host", a);
        printf("#OK host (reboot)\n");
    } else if (!strcmp(s, "pin") && a) {
        size_t n = strlen(a);
        if (n < 3 || n > 8 || strspn(a, "UDO") != n) {
            printf("#ERR pin: 3-8 chars of U/D/O\n");
            return;
        }
        cfg_set("pin", a);
        printf("#OK pin (reboot)\n");
    } else if (!strcmp(s, "sleep")) {
        if (!a || (strcmp(a, "0") && strcmp(a, "1"))) {
            puts("#ERR usage: sleep <0|1>");
            return;
        }
        lvgl_port_lock(0);
        xuan_display_t next = display_settings;
        next.mode = a[0] == '0' ? DISPLAY_DESK : DISPLAY_PORTABLE;
        bool saved = !display_menu && apply_display(next);
        lvgl_port_unlock();
        if (saved) printf("#OK sleep=%s\n", a);
        else puts("#ERR display busy or save failed");
    } else if (!strcmp(s, "preview")) {
        lvgl_port_lock(0);
        bool accepted = preview_display(a);
        lvgl_port_unlock();
        puts(accepted ? "#OK preview" : "#ERR close menu, use preview <desk|rotate|off>");
    } else if (!strcmp(s, "display") && !a) {
        static const char *modes[] = {"portable", "desk", "rotate"};
        lvgl_port_lock(0);
        xuan_display_t d = display_settings;
        xuan_clock_t now;
        bool synced = xuan_clock_now(desk_clock, esp_timer_get_time(), &now);
        bool preview = preview_until_us != 0;
        int current = cur_page, level = backlight_level;
        const char *overlay = display_menu ? "settings" : !lv_obj_is_hidden(battery_panel) ? "battery" : "none";
        lvgl_port_unlock();
        printf("#DISPLAY mode=%s brightness=%u off_s=%u dwell_s=%u synced=%d page=%d light=%d overlay=%s preview=%d\n",
               modes[d.mode], (unsigned)d.brightness, (unsigned)d.off_seconds, (unsigned)d.dwell_seconds,
               synced, current, level, overlay, preview);
    } else if (!strcmp(s, "time")) {
        xuan_clock_t sync;
        if (!xuan_http_date(&sync, a, esp_timer_get_time())) {
            puts("#ERR expected UTC HTTP date");
            return;
        }
        lvgl_port_lock(0);
        desk_clock = sync;
        lvgl_port_unlock();
        puts("#OK time");
    } else if (!strcmp(s, "key") && a) {
        int key = !strcmp(a, "long") ? K_OK_LONG : !strcmp(a, "settings") ? K_DOWN_LONG :
                  !strcmp(a, "up") || !strcmp(a, "u") ? K_UP :
                  !strcmp(a, "down") || !strcmp(a, "d") ? K_DOWN :
                  !strcmp(a, "ok") || !strcmp(a, "o") ? K_OK : K_NONE;
        if (!key) { puts("#ERR usage: key <up|down|ok|long|settings>"); return; }
        on_key(key);
        printf("#OK key\n");
    } else if (!strcmp(s, "page") && a) {
        lvgl_port_lock(0);
        wake_screen();
        cancel_display_menu();
        close_battery_panel(battery_timeout);
        show_page(atoi(a));
        lvgl_port_unlock();
        printf("#OK page\n");
    } else if (!strcmp(s, "shot")) {
        capture_screen();
    } else if (!strcmp(s, "refresh")) {
        want_refresh = true;
        printf("#OK refresh\n");
    } else if (!strcmp(s, "battery")) {
        if (battery_worker) xTaskNotify(battery_worker, BATTERY_REPORT, eSetBits);
        else puts("#BATTERY soc=unknown mv=unknown");
    } else if (!strcmp(s, "status")) {
        lv_mem_monitor_t mem;
        lvgl_port_lock(0);
        lv_mem_monitor(&mem);
        lvgl_port_unlock();
        printf("#STATUS version=%s uptime_s=%u reset=%d wifi=%d demo=%d heap_min=%u lv_free=%u lv_largest=%u\n",
               esp_app_get_description()->version, (unsigned)(esp_timer_get_time() / 1000000),
               (int)esp_reset_reason(), wifi_up, demo_mode, (unsigned)esp_get_minimum_free_heap_size(),
               (unsigned)mem.free_size, (unsigned)mem.free_biggest_size);
    } else if (!strcmp(s, "info")) {
        lvgl_port_lock(0);
        bool sleep = display_settings.mode == DISPLAY_PORTABLE;
        lvgl_port_unlock();
        printf("#INFO wifi0=%s host=%s token=%s pinlen=%d sleep=%d heap=%u min=%u up=%d\n", cfg_ssid[0], cfg_host, cfg_token[0] ? "set" : "unset", (int)strlen(cfg_pin), sleep,
               (unsigned)esp_get_free_heap_size(), (unsigned)esp_get_minimum_free_heap_size(), wifi_up);
    } else if (!strcmp(s, "reboot")) {
        esp_restart();
    }
}
static void console_task(void *arg)
{
    usb_serial_jtag_driver_config_t uc = {.rx_buffer_size = 512, .tx_buffer_size = 4096};
    usb_serial_jtag_driver_install(&uc);
    static char line[256];
    int n = 0;
    while (1) {
        uint8_t c;
        if (usb_serial_jtag_read_bytes(&c, 1, pdMS_TO_TICKS(200)) != 1) continue;
        if (c == '\n' || c == '\r') {
            line[n] = 0;
            if (n) handle_line(line);
            n = 0;
        } else if (n < (int)sizeof(line) - 1)
            line[n++] = c;
    }
}

void app_main(void)
{
    esp_err_t e = nvs_flash_init();
    if (e == ESP_OK) cfg_load();
    else ESP_LOGE(TAG, "NVS unavailable (%s), leaving stored data intact", esp_err_to_name(e));
    demo_mode = !has_live_config();
    display_init();
    lvgl_port_lock(0);
    build_ui();
    if (!demo_mode) lv_timer_create(expire_messages, 1000, NULL);
    if (demo_mode) {
        load_demo();
        ops_source=1;ops_fresh=true;
        const int demo_ops[]={1,1,3,2,1,1};memcpy(ops_counts,demo_ops,sizeof demo_ops);
        render_ops();
        render();
    } else if (D.magic == DATA_MAGIC && !D.demo) {
        render();
        render_messages(false); render_studio(false);
    } else {
        memset(&D, 0, sizeof(D)); // no mock/cached fake counts in live mode
        if (display_settings.mode == DISPLAY_PORTABLE) build_splash("正在连接…");
        else lv_label_set_text(lbl_status, "正在连接…");
    }
    backlight(display_settings.brightness);
    last_input_ms = (unsigned)(esp_timer_get_time() / 1000);
    lvgl_port_unlock();
    battery_init();
    xTaskCreate(battery_task, "battery", 4096, NULL, 4, &battery_worker);
    if (!demo_mode) wifi_init();
    xTaskCreate(console_task, "console", 4096, NULL, 4, NULL);
    xTaskCreate(key_task, "keys", 4096, NULL, 6, NULL);
    if (!demo_mode) xTaskCreate(net_task, "net", 8192, NULL, 5, NULL);
}
