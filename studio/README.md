# XUAN Creator Studio

基于麦田官方 MIT 开源工作台的 **可选内容运营模块**，固定子模块版本，保持上游完整的素材工程、平台适配器、计划日历、每期复盘和档案。Xuan 工牌自身仍是只读显示器，不上传、不发布。

## 自研内容实验室

新增 [XUAN Content Lab](lab/README.md)：本地模型生成三平台文案与两种开头、事实编号、版本审核、登记至麦田日历、同龄复盘和下一期实验卡。演示模式完全隔离。

## 快速体验（模拟数据）
从仓库根目录执行：
```powershell
git submodule update --init --recursive
node studio/cli.mjs demo
```
打开 http://127.0.0.1:8788/?key=demo 。页面的所有作品、粉丝、收入均是上游模拟数据，不能作为真实账号报告。只看大屏、日历、流量、档案和复盘；不点击任何平台相关操作。Ctrl+C 停止。用另一终端运行 `node studio/cli.mjs summary demo`，读取演示库的发布任务汇总。

## 正式工作区（需要操作者主动启用）
```powershell
node studio/cli.mjs setup
node studio/cli.mjs web
```
首次 setup 只生成 `studio/runtime/` 本地配置和素材目录，不自动启动、不采集、不登录。网页仅 127.0.0.1:8790，口令仅在本地 config.json。浏览器使用独立 profile 与 19334 端口，旧工牌不受影响。
默认仅抖音、小红书、B站，auto 为空，其他平台禁用，不启用守护进程、隧道或飞书。可以根据[上游发布 Skill](https://github.com/CzzzzzzJ/mdldm-maitian/tree/main/skills/maitian-publish) 准备素材及各平台文案、封面与 publish.json。每个作品工程放在 runtime/projects 下，不提交到 Git。
- `node studio/cli.mjs plan <完整工程路径>`：登记分发计划，不上传。
- `node studio/cli.mjs login douyin`：本人主动打开并扫码，首次需要在专用 Chrome 安装麦田发布助手。
- `node studio/cli.mjs fill <完整工程路径> douyin`：仅操作者明确执行后调用麦田填表流程，最后由本人核对并点发布。不可用于绕过平台限制。
- `node studio/cli.mjs review <作品ID>`：读取已采集的作品复盘。真实账号数据需要后续本人授权采集或在麦田工作台手动采集。
- `node studio/cli.mjs summary live`：汇总当前正式工作库，无库/读取失败时输出 null，不冒充零。

## 工牌第五页
旧的四页保留；新增 CREATOR STUDIO，显示待处理、等待人工确认、已定时、已发布、异常、未知的**平台任务条数**（不是作品数）。模拟与正式明确区分；缓存变灰；无数据显示 --。要关联工作台，在以后明确恢复运行时，添加以下环境变量再启动原本的只读后端：
```powershell
$env:XUAN_STUDIO_DB = (Resolve-Path 'studio/runtime/hub.db').Path
$env:XUAN_STUDIO_MODE = 'live'
```
演示验证也可用 studio/maitian/demo/hub.db 和 demo 模式，不把演示标为真实。后端只读 SQLite 并聚合状态，不读取作品正文或公开任何可写入口。正常 widget 数据可用时追加 studio 字段；未配置、库不存在、读失败时返回 null。不改变原角标、粉丝及作品数据来源。
固件升级需另行确认设备，禁止自动刷写。

## 当前验证与限制
本地真实浏览器验证了上游模拟大屏、分发日历和每期复盘；用独立数据库验证只读汇总与认证。未登录真实账号、未上传、未发布、没有把真实采集后台重新打开。麦田平台填写和账号登录行为仍依赖上游适配器及浏览器插件，平台变动时需重新验收。上游 MIT 许可保留在子模块，Xuan 新增适配器与固件使用本仓库 MIT 许可。

## 独立正式版本与数据目录

正式版可使用独立代码目录，持续开发不影响正在运行的工作台。通过绝对路径指定原有工作空间；CLI 和内容实验室都会使用同一个目录，不自动迁移或复制账号、素材和凭证。

```powershell
$env:XUAN_STUDIO_RUNTIME = 'D:\XuanPassportData'
node studio/cli.mjs setup
node studio/lab/server.mjs --serve
```

已有工作空间应填写原目录（不新建空目录替换历史数据）。监控服务的 XUAN_STUDIO_DB 和 XUAN_OPS_RUNTIME 也应指向这个空间的 hub.db 和根目录。所有真实数据目录不得提交到 Git。
