# XUAN Passport · 自媒体桌面工牌

基于 [麦田卡](https://github.com/CzzzzzzJ/mdldm-maitian/tree/main/devices/maitian-card)（MIT）的二次开发，面向 FoloToy AI Passport ESP32-C3 8MB / 240×320 ST7789。借助 AI 编程工具实现自定义界面、本地只读数据服务与真机验证。

## 内容运营工作台

可选 [XUAN Creator Studio](studio/README.md) 基于固定版麦田，提供素材准备、发布计划、人工确认分发和作品复盘。工牌新增发布任务统计页。详见独立部署与模拟演示说明。自研 [内容实验室](studio/lab/README.md) 连接本地模型、不同平台草案、人工审核与同龄复盘实验卡。

## 功能

- 六屏：粉丝总览、7/30 日趋势、最新作品、消息中心、发布计划、运营待办；有实际站点配置时额外显示站点/收益页。
- 抖音、小红书本人账号的网页导航消息角标（例如 99+）。这是网页消息角标，不是精确私信数量；不打开会话、不读取正文、不自动回复。
- 角标约每 10 分钟刷新；粉丝和作品约 6 小时采集。缺失和过期显示未知；图表只绘制实际观察点；失败保留缓存并标记未更新。
- 仅提供需 token 认证的 GET /api/widget，无公开隧道。仅在可信局域网内使用。

## 免硬件演示（Windows / Node.js 22.13+）

从仓库根目录运行，不需要登录、ESP32、Ollama 或连接正式工作区：

```powershell
node studio/lab/server.mjs --serve --demo-only --port=0
````

打开终端输出的 127.0.0.1 地址（随机空闲端口），体验三平台模板草稿、人工审阅和模拟复盘。不会占用已运行的正式 Lab 8791 端口，不允许访问保存的草稿或调用本地模型、登记发布。Ctrl+C 停止演示。需要固定演示端口时可使用 `--port=8797`。

## 后端（Windows，Node.js ≥22.13，Chrome）

```powershell
cd backend
node setup.mjs
node login.mjs
```

For a new independent monitor runtime outside the source checkout (Windows PowerShell), set **both** paths before setup and use the same environment when starting the monitor, login or doctor:

```powershell
$env:MAITIAN_CONFIG = 'D:\XuanMonitorData\config.json'
$env:MAITIAN_DB = 'D:\XuanMonitorData\hub.db'
node setup.mjs
```

Setup creates only the selected configuration, assigns a new external configuration an absolute dedicated Chrome profile beside it and never overwrites an existing config/token. The database and profile are not created by setup; existing configurations are not migrated. Keep this runtime private, outside version control. Do not use a new runtime to replace an existing account history.


在专用 Chrome 窗口手动登录自己的创作者后台与网页版，平台登录及验证由本人完成。然后填写本机局域网地址：

```powershell
$env:XUAN_WIDGET_HOST="YOUR_LAN_IP"
$env:XUAN_SYNC="1"
$env:TZ="Asia/Shanghai"
node src/xuan-monitor.mjs --serve
```

默认绑定 127.0.0.1，未显式开启 XUAN_SYNC 不采集。配置、登录资料与数据库仅保存在本机。不使用平台未授权账号，不绕过风控；网页结构变化可能导致取数失效。

## 本地诊断

如果工牌不更新，先检查本地监控服务，不需要重新扫码或开启采集。在已配置 token 的 backend 目录，使用与监控服务相同的 MAITIAN_CONFIG 和 XUAN_WIDGET_HOST：

```powershell
node doctor.mjs
```

**Release-readiness check (optional):** `node doctor.mjs --check-widget` also reads `/api/widget` twice, once as a legacy device and once with `x-widget-schema: 2`. Both contracts must pass; missing data or an old server ignoring schema 2 returns exit code 2. Only status is printed, never follower counts, post titles or tokens. Stale-but-usable data is labelled by the health output. This checks HTTP compatibility, not physical-device rendering or charging. The normal doctor command remains a read-only diagnostic and does not fetch the widget payload.

**Independent monitor verification:** keep the regular device endpoint on port 8787. In an isolated checkout with a separate synthetic config/database, set `XUAN_WIDGET_HOST=127.0.0.1`, `XUAN_WIDGET_PORT=0` for an OS-assigned free port (or another fixed local port), and clear `XUAN_SYNC` and `XUAN_BADGES`. Run `node src/xuan-monitor.mjs --serve`; the console prints the actual listening port. In a second terminal with the same isolated config, set `XUAN_WIDGET_PORT` to that printed port and run `node doctor.mjs --check-widget`. Alternative ports reject LAN binding and enabled collection, and the normal endpoint retains its default. Stop only the isolated process with Ctrl+C; never point a candidate at production data. Empty synthetic data correctly reports unavailable; the CLI regression test seeds its own synthetic database.

For a repeatable cross-component release acceptance, from `backend/` run `node --test tests/release-smoke.test.mjs` (Node.js, FFmpeg/ffprobe, initialized pinned submodule). It creates its own temporary monitor config, synthetic follower SQLite data and media, starts the actual isolated monitor CLI alongside a loopback Lab handler, verifies reviewed export and duplicate-safe local registration, checks both widget schemas and operation totals, and cleans up. This is not a physical-device or real-account acceptance test.




诊断只通过带 token 的 GET /api/health 读取状态和时间，独立于 /api/widget，不显示粉丝数、账号、私信、token 或本地路径。Collection 为 paused 表示未启用新采集；Widget 为 unavailable 时可分别定位抖音、小红书的快照问题。fresh=新鲜，stale=可用但过时，expired=超过有效期，missing=暂无记录，invalid=坏数据或时间，unavailable=最近检查未获取到角标。粉丝快照跨北京时间日期或超过12小时变旧，超过36小时失效；消息角标超过30分钟失效。诊断不启动浏览器、不会写入数据，也不会将未知误作0。旧版服务需在方便时重启后才能使用此命令。

## 固件

实测 ESP-IDF 5.5.3。连接正确的 ESP32-C3 8MB 设备，先确认串口、型号、分区，并在本地独立备份原始 Flash（备份可能包含密钥，绝不要公开）。

```bash
cd firmware
idf.py set-target esp32c3
idf.py build
```

首次安装需根据构建的 flasher_args.json 和板型判断 bootloader、partition、app；已使用本项目同款固件的设备升级可只刷新 0x10000 应用分区。参考 ESP-IDF 官方刷写文档，勿全擦。利用 tools/card.py 通过串口录入 Wi-Fi、后端 host 与本地 widgetToken；确保命令记录不被共享。上/下键切页，串口 page 3 可到消息中心。未配置真实数据源时标记 DEMO。

## 验证

```powershell
cd backend
npm test
```

后端回归覆盖认证、拒绝写请求、部分数据、缺失日期、陈旧数据、角标解析与状态区分。实体 ESP32-C3 已验证应用分区刷写、联网、原有页面与两平台角标显示；未声称精确私信数量、正文或实时推送。

## 结构

- firmware/ ESP-IDF + LVGL 固件
- tools/ 串口工具、字库生成
- backend/ 独立的只读监控最小运行版本，使用 Node 内置模块与专用 Chrome
- tests/ 固件退避、趋势单元测试

## 许可

原项目 [CzzzzzzJ/mdldm-maitian](https://github.com/CzzzzzzJ/mdldm-maitian) 固件移植基线 b948d17bbed26d1b7174b95ec18b3ae9fe395d14，Creator Studio 子模块固定版本 1912eb1518d1a86545f3b52920214f33217c8709，保留原版权与 MIT 许可。字库基于 Noto Sans SC (SIL OFL 1.1)，详见 THIRD_PARTY_NOTICES.md。平台图标用于标示来源。非官方 FoloToy、抖音、小红书项目。

### 仅消息角标模式

禁用粉丝和作品采集时，可通过 `XUAN_BADGES=1` 每10分钟只读本人已登录网站主页可见消息角标（`XUAN_SYNC` 保持未设置或为0）。不打开会话、不读私信正文、不改变红点、不自动回复。未采集到角标显示未知。带 token 的 `GET /api/messages` 独立提供角标、检查时间及 `validForSeconds` 剩余有效期，新固件直接读取该接口，不依赖 `/api/widget` 粉丝快照。连接失败时只在有效期内保留灰色缓存，过期清空，重启后重新取数。新固件需配套此版本后端；旧固件仍走 `/api/widget`。

### Latest post data contract

Both legacy and schema 2 devices store follower counters as signed 32-bit integers. A platform or current total outside 0..2147483647 makes the widget unavailable, never a saturated count; out-of-range combined historical totals are null chart gaps and cannot establish aggregate growth. Health reports the same unavailable current-total state.

The updated firmware requests `x-widget-schema: 2` from GET /api/widget. The server returns numeric `widgetSchema: 2` only for that exact opt-in. A newest post with missing views or incomplete interaction counters is not replaced by an older post; its unknown metric is JSON null and is displayed as --. A post with stale (older than 36 hours) or inconsistent collection/publish time is unavailable. Without the exact schema header (legacy clients), only a complete latest object is returned; incomplete data yields latest:null, not synthetic zero values. The new firmware hides latest data from older backends that do not acknowledge schema 2, while other widget data remains available. It clears previous latest details when data is unavailable and invalidates pre-schema RTC snapshots on upgrade. Legacy firmware may still retain old pixels when receiving latest:null; upgrading the firmware is required to fix that pre-existing UI behavior.

### CW2017 battery diagnostics (custom firmware)

After the firmware containing this diagnostic has been installed and verified,
use the existing USB console (set the correct CARD_PORT for your own device):

    python tools/card.py cmd battery

A successful example is `#BATTERY soc=55 mv=3750`; each unavailable value is
reported as `unknown` independently. The battery bar is neutral gray until a
valid SOC is available (including when a subsequent I2C read fails), red at
0–15%, orange at 16–30%, and green above 30%.

The command only reads the gauge: SOC registers 0x04–0x05 (integer high byte,
0–100) and VCELL registers 0x02–0x03 (14-bit, 312.5 µV/count, rounded to mV
within the specified 2.5–4.9 V measurement range). No profile or configuration
registers are changed. SOC is an estimate dependent on the cell/profile; neither
SOC nor cell voltage proves that the USB charger is supplying current. This
command does not exist in the original factory firmware.

References:
- [FoloToy AI Passport hardware development guide, CW2017 section](https://github.com/FoloToy/ai-passport/blob/main/docs/hardware-design/AI_HARDWARE_DEVELOPMENT_GUIDE.zh_CN.md)
- [Cellwise CW2017 datasheet](https://www.cellwise-semi.com/Public/assests/menu/20260416/69e07c54c971c.pdf)

Host-only test (no USB connection, flashing, or battery-register writes):

    cc -std=c11 -Wall -Wextra -Werror tests/test_battery.c -o test_battery
    ./test_battery
