# XUAN Passport · 自媒体桌面工牌

基于 [麦田卡](https://github.com/CzzzzzzJ/mdldm-maitian/tree/main/devices/maitian-card)（MIT）的二次开发，面向 FoloToy AI Passport ESP32-C3 8MB / 240×320 ST7789。借助 AI 编程工具实现自定义界面、本地只读数据服务与真机验证。

## 内容运营工作台

可选 [XUAN Creator Studio](studio/README.md) 基于固定版麦田，提供素材准备、发布计划、人工确认分发和作品复盘。工牌新增发布任务统计页。详见独立部署与模拟演示说明。自研 [内容实验室](studio/lab/README.md) 连接本地模型、不同平台草案、人工审核与同龄复盘实验卡。

## 功能

- 顶栏显示电量计读数（0% 至 100%）和电池图标，等待联网时也能看到。电量降到 30% 时变橙，15% 及以下变红。读取失败或数值异常时显示灰色 `--%`，真实的零电量显示 `0%`。
- 亮屏后，长按确认键约 0.9 秒可查看电量、电池电压和开机时长。按任意键返回，或等待 12 秒自动返回。短按确认键仍刷新数据，收入页保留原有解锁操作。熄屏后第一下按键只唤醒。
- 亮屏后在普通页面长按下键约 0.9 秒打开显示设置。可直接在工牌上选择随身、常亮或轮播，调整亮度、熄屏时间和轮播间隔。
- 六屏：粉丝总览、7/30 日趋势、最新作品、消息中心、发布计划、运营待办；有实际站点配置时额外显示站点/收益页。
- 抖音、小红书本人账号的网页导航消息角标（例如 99+）。这是网页消息角标，不是精确私信数量；不打开会话、不读取正文、不自动回复。
- 角标约每 10 分钟刷新；粉丝和作品约 6 小时采集。缺失和过期显示未知；图表只绘制实际观察点；失败保留缓存并标记未更新。
- 工牌后端的 `/api/widget`、`/api/messages`、`/api/operations` 和 `/api/health` 只接受带 token 的 GET 请求。仅在可信局域网内使用，配置最终服务地址，固件不跟随重定向。

## 免硬件演示（Windows / Node.js 22.13+）

从仓库根目录运行，不需要登录、ESP32、Ollama 或连接正式工作区：

```powershell
node studio/lab/server.mjs --serve --demo-only --port=0
```

打开终端输出的 127.0.0.1 地址（随机空闲端口），体验三平台模板草稿、人工审阅和模拟复盘。不会占用已运行的正式 Lab 8791 端口，不允许访问保存的草稿或调用本地模型、登记发布。Ctrl+C 停止演示。需要固定演示端口时可使用 `--port=8797`。

## 后端（Windows，Node.js ≥22.13，Chrome）

```powershell
cd backend
node setup.mjs
node login.mjs
```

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

诊断只通过带 token 的 GET /api/health 读取状态和时间，独立于 /api/widget，不显示粉丝数、账号、私信、token 或本地路径。Collection 为 paused 表示未启用新采集；Widget 为 unavailable 时可分别定位抖音、小红书的快照问题。fresh=新鲜，stale=可用但过时，expired=超过有效期，missing=暂无记录，invalid=坏数据或时间，unavailable=最近检查未获取到角标。粉丝快照跨北京时间日期或超过12小时变旧，超过36小时失效；消息角标超过30分钟失效。诊断不启动浏览器、不会写入数据，也不会将未知误作0。旧版服务需在方便时重启后才能使用此命令。

## 固件

实测 ESP-IDF 5.5.3。连接正确的 ESP32-C3 8MB 设备，先确认串口、型号、分区，并在本地独立备份原始 Flash（备份可能包含密钥，绝不要公开）。

```bash
cd firmware
idf.py set-target esp32c3
idf.py build
```

首次安装需根据构建的 flasher_args.json 和板型判断 bootloader、partition、app；已使用本项目同款固件的设备升级可只刷新 0x10000 应用分区。参考 ESP-IDF 官方刷写文档，勿全擦。利用 tools/card.py 通过串口录入 Wi-Fi、后端 host 与本地 widgetToken；确保命令记录不被共享。上/下键切页，串口 page 3 可到消息中心。未配置真实数据源时标记 DEMO。

### 随身和桌面使用

在设置菜单中，短按上、下键选择项目，短按确认键切换数值。亮度可以即时预览。长按确认键保存并回到首页，长按下键取消。20 秒无操作会放弃修改并恢复原亮度。收入页保留密码键位，请先离开该页再进入显示设置。

| 模式 | 首页和翻页 | 背光 |
| --- | --- | --- |
| 随身 | 粉丝、今日和七日增减、平台分布，手动翻页 | 30、60、120 或 180 秒后熄屏，最后 10 秒亮度降到最多 15% |
| 常亮 | 北京时间、日期、星期和粉丝数据，手动翻页 | 保持所选亮度 |
| 轮播 | 按总览、趋势、最新作品的顺序展示。缺少有效作品或标题时跳过作品页 | 保持所选亮度，每页停留 5、10、15 或 30 秒 |

默认随身模式，亮度 85%，60 秒熄屏，轮播间隔 10 秒。亮度可选 10%、25%、40%、60%、85%、100%。常亮和轮播更耗电，适合接电摆放。旧固件保存过的 `sleep 0` 会沿用为常亮。新版串口 `sleep 0` 和 `sleep 1` 分别保存常亮和随身模式。没有保存变更时不会重写显示配置。

轮播采用公开页白名单，消息、发布计划、运营待办、站点和收入页只允许手动打开。手动操作后暂停轮播 30 秒，电池详情、设置菜单和截图期间也会暂停。收入页在离开、熄屏或闲置 60 秒后重新上锁。未取得粉丝快照时不会自动轮播。

新版服务会检查作品发布时间和播放量，通过 `titleKnown` 区分真实标题与平台的占位编号。旧服务没有该字段时，固件会把仅含“抖音”和 16 至 20 位数字的标题当作编号处理，短数字标题仍正常显示。手动进入作品页可查看无标题作品的播放和互动数据。新版服务只有在赞、评、收藏和分享四项齐全时才返回互动合计，缺失时显示 `--`，真实的零显示 `0`。

桌面时钟使用后端成功返回 JSON 时的 HTTP `Date`，按北京时间显示，页脚仍为采集时间。显示时钟不会改动系统时钟。离线时可用 USB 校时，重启或满 24 小时未同步会显示 `--:--`。演示模式不会联网。平台分布按累计占比取整，已知项之和小于总数时保留未分配区域。过长的增减数字使用 K、M、B 表示千、百万、十亿。

本版沿用[麦田卡](https://github.com/CzzzzzzJ/mdldm-maitian/tree/main/devices/maitian-card)的粉丝看板和串口操作，轮播间隔、亮度控制参考 [AWTRIX 3](https://github.com/Blueforcer/awtrix3/blob/main/docs/api.md)，时钟有效性检查参考 [ESPHome](https://github.com/esphome/esphome/blob/dev/esphome/components/time/real_time_clock.cpp)。按键和屏幕刷新遵循 [FoloToy 硬件开发指南](https://github.com/FoloToy/ai-passport/blob/main/docs/hardware-design/AI_HARDWARE_DEVELOPMENT_GUIDE.zh_CN.md)所述的硬件约束，使用单键长按，避免在 LVGL 刷屏回调中传输串口数据。

### 电池与串口诊断

电量采样由独立任务执行，亮屏约每 5 秒读取一次，熄屏约每 30 秒读取一次。唤醒、打开电池详情和发送 `battery` 时立即请求一次读数。界面仅为当前页面创建控件，切页时保留业务数据。

电量计采用仓库 `62a5797` 的只读策略。按 [FoloToy 硬件开发指南第 9 节](https://github.com/FoloToy/ai-passport/blob/main/docs/hardware-design/AI_HARDWARE_DEVELOPMENT_GUIDE.zh_CN.md) 分别读取 CW2017 的 SOC 和电压，任一失败只将对应项显示为未知。不改电芯参数，不依据电压推测充电状态或剩余续航。界面上的 100% 是电量计估计值。

在仓库根目录使用 Python 3.10+。串口工具只自动选择唯一的 Espressif USB Serial/JTAG 设备。多块板子时请先确认串口，再设置 `CARD_PORT`。

```powershell
python -m pip install pyserial "Pillow>=9.1"
# $env:CARD_PORT="COM4"  # 按实际串口设置
python tools/card.py cmd status
python tools/card.py cmd display
python tools/card.py sync-time
python tools/card.py cmd "preview rotate"
python tools/card.py cmd "preview off"
python tools/card.py cmd "key settings"  # 打开设置
python tools/card.py cmd "key settings"  # 取消并返回
python tools/card.py cmd battery
python tools/card.py cmd "key long"
python tools/card.py shot battery.png
python tools/card.py cmd "page 0"
```

`status` 返回固件版本、开机秒数、复位原因编号、Wi-Fi 状态和内存余量，不含 SSID、后端地址或口令。`battery` 的示例返回为 `#BATTERY soc=86 mv=4021`，不可用字段为 `unknown`。`display` 查询模式、保存的亮度、熄屏和轮播秒数、时钟状态、当前页、背光档位、面板和临时预览状态。`preview desk` 或 `preview rotate` 临时试用 90 秒，`preview off` 提前恢复，均不写入闪存。`key settings` 模拟长按下键，进入菜单后再次发送可取消。

截图时，固件按 20 行分块暂存 RGB565 像素，每块占用 9,600 字节。串口任务负责传输。截图工具检查结束标记、像素范围、重叠和完整性，中断时最多尝试三次。截图可能包含个人数据，分享前请核对。USB 刚打开时，若 `status`、`display` 或 `battery` 没有应答或只收到启动日志，工具会重试一次。按键、保存和重启命令不会重发。

## 验证

完整回归需要仓库锁定的麦田子模块。从仓库根目录运行：

```powershell
git submodule update --init studio/maitian
python -X utf8 -m unittest discover -s tests -p 'test_*.py' -v
foreach ($source in Get-ChildItem tests/test_*.c) {
    $out = Join-Path $env:TEMP ($source.BaseName + ".exe")
    gcc -std=c11 -Wall -Wextra -Werror -O2 $source.FullName -o $out
    if ($LASTEXITCODE) { throw "C 编译失败" }
    & $out
    if ($LASTEXITCODE) { throw "C 测试失败" }
}
cd backend
npm test
```

后端回归覆盖认证、拒绝写请求、部分数据、缺失日期、陈旧数据、角标解析与状态区分。实体 ESP32-C3 已验证应用分区刷写、联网、原有页面与两平台角标显示；未声称精确私信数量、正文或实时推送。

## 结构

- firmware/ ESP-IDF + LVGL 固件
- tools/ 串口工具、字库生成
- backend/ 独立的只读监控最小运行版本，使用 Node 内置模块与专用 Chrome
- tests/ 固件电量、按键、退避、趋势、角标和串口工具测试

## 许可

原项目 [CzzzzzzJ/mdldm-maitian](https://github.com/CzzzzzzJ/mdldm-maitian) 固件移植基线 b948d17bbed26d1b7174b95ec18b3ae9fe395d14，Creator Studio 子模块固定版本 1912eb1518d1a86545f3b52920214f33217c8709，保留原版权与 MIT 许可。字库基于 Noto Sans SC (SIL OFL 1.1)，详见 THIRD_PARTY_NOTICES.md。平台图标用于标示来源。非官方 FoloToy、抖音、小红书项目。

### 仅消息角标模式

冷启动时若粉丝快照不可用、消息接口可用，工牌自动进入消息中心。已手动切页时保持当前页。消息角标在界面线程每秒检查一次有效期，Wi-Fi 重连时也会清除过期值。

三个接口独立计时，正常每 10 分钟刷新。发生超时或响应解析失败时，仅重试失败的接口，间隔从 15 秒逐步增加到 5 分钟。粉丝或待办返回 503 时按正常周期再试。确认键可提前刷新，收入页解锁操作除外。

禁用粉丝和作品采集时，可通过 `XUAN_BADGES=1` 每10分钟只读本人已登录网站主页可见消息角标（`XUAN_SYNC` 保持未设置或为0）。不打开会话、不读私信正文、不改变红点、不自动回复。未采集到角标显示未知。带 token 的 `GET /api/messages` 独立提供角标、检查时间及 `validForSeconds` 剩余有效期，新固件直接读取该接口，不依赖 `/api/widget` 粉丝快照。连接失败时只在有效期内保留灰色缓存，过期清空，重启后重新取数。新固件需配套此版本后端；旧固件仍走 `/api/widget`。
