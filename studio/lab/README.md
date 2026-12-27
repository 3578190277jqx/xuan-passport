# XUAN Content Lab · 自研内容实验室

与麦田的关系：麦田负责成熟的计划、发布页适配、采集和档案；XUAN Lab 自己实现素材证据、平台化文案、两个开头候选、质量提示、人工版本锁定、计划登记和下一期实验卡。不是直接换皮，也不是宣称整个麦田由本项目从零实现。

## 演示（不会读正式工作库、调用模型或写发布文件）
```powershell
node studio/lab/server.mjs --serve --demo-only --port=0
```
浏览器打开终端打印的 127.0.0.1 地址（随机空闲端口；可与正式 8791 服务同时运行） ，点生成三平台草案、选择 A/B 开头、锁定版本、载入模拟对照并生成下一期实验卡。所有演示指标明确标为模拟；不允许导出或登记。Ctrl+C 停止。

## 正式素材工作流（本人主动运行）
1. `node studio/cli.mjs setup` 生成隔离工作区和配置，不启动平台登录。
2. `node studio/lab/server.mjs --serve` 进入本机实验室；填写真实的素材事实、目标受众和目的。模板草案无需模型；Ollama 模式只连接本机 127.0.0.1:11434，需用户自己启动 Ollama、选择已安装本地模型，不自动下载模型、不使用云模型。参考 [Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs)。
3. 生成三个平台的短标题、各两种开头、正文、标签、素材编号。编号是可追溯提示，不是事实准确性证明；人工核对内容与原文，界面提示夸张承诺或泛点击诱导措辞。
4. 在 studio/runtime/projects/<作品编号>/ 放置真正的视频和相应比例封面；确认相对文件路径。选开头并修改标题、正文，锁定当前版本，用人工确认勾选后导出。严格验证路径、结构和版本摘要；不覆盖已有 publish.json 或 xuan-review.json。后者保留已审版本、素材编号和所选开头，登记前检查计划摘要，发现改动拒绝推进。正式上传前麦田插件仍需进行媒体及平台字段校验。
5. 点击“登记至麦田日历”：通过固定上游 SQLite 接口单事务登记，检查实际数据库的作品和三个待处理平台任务；重复同一计划不再登记，ID冲突或状态不完整拒绝覆盖。没有浏览器上传、自动发布或守护进程。
6. 需要辅助填表时，点页顶“麦田分发工作台”查看启动说明。在项目根目录使用相同的工作区配置运行 `node studio/cli.mjs web`，再打开 8790 工作台。只有在本人选择平台后才开始填表，填写过程中可能上传素材，最终发布由本人确认。
7. 作品实际发布并采集后，可用两个真实作品ID、同一平台、发布后第1/3/7天做复盘。实际发布时间缺失、数据缺失、播放不足100、采样时间差超过3小时都不给结论；不以计划时间冒充实际发布。生成下一期实验卡只建议控制变量复测，不称随机对照因果结论。

## 验证
- RTX 4070 SUPER 12GB 上，用本地已安装 qwen2.5:7b、合成素材两次真实生成：约10.6秒、8.0秒。第二次至少两条素材编号/平台，各2种开头；标题仍需人工校正，质量提示可识别泛营销措辞。仅单组短素材，不代表总体性能或准确率。
- 在 `backend/` 执行 `node --test tests/release-smoke.test.mjs`。测试会用临时媒体、数据库和回环地址的 HTTP 服务完成草稿审核、导出、登记及去重，并核对两种工牌接口和麦田工作台的 `/api/overview`。未确认时登记被拒绝，成功后抖音、小红书、B 站各一条待处理任务。测试单独运行麦田 `hub web`，使用系统分配的端口，不占用正式工作台。
- 真浏览器检查模板草案、三平台、开头选择、版本锁定和模拟复盘。真实社交账号、实际媒体上传与发布未验证，仍保持停止。
- 数据、配置、素材和实验过程只存本机 runtime；模型接口不会访问任何社交账号，不把素材发给第三方。仅本机访问与临时会话令牌，不建议暴露公网。
## 本地草稿库与可恢复分发流程

```text
素材事实 → 三平台草稿 → SQLite 不可变版本
                       ↓ 手工核对与确认
               publish.json + xuan-review.json
                       ↓ 单独点击登记
               麦田计划 / 平台任务 / 后续复盘
```

- “保存新版本”将素材、文案、开头选择、媒体相对路径写入 `studio/runtime/lab-drafts.db`，不写麦田的 hub.db、不触发生成模型或分发。刷新页面、关掉服务后重开都可以从草稿库载入。
- 同一作品相同内容重复保存不增加版本；有修改才新增。并行窗口使用版本号校验，旧窗口收到 409 而不是覆盖另一窗口的成果。历史版本可查看，再显式恢复为新版本，不删除历史。每个作品最多 500 个版本。
- 草稿版本不是审核凭证。通常载入后必须重新锁定文案并核对；唯一例外是此前已经明确审核、导出，且当前草稿哈希、导出文件和审核凭据完全匹配的版本，允许恢复下一步“登记至麦田日历”。已经登记的版本通过只读数据库比对显示真实登记状态，不重复执行。若文件缺失、被篡改、版本不同或任务记录冲突，停止登记。登记不代表发布成功。
- 演示模式不能读写草稿库或查询真实分发计划。数据库只保存在本机被忽略的 runtime 目录；备份时应关闭工作台后自行备份该目录，不提交到 GitHub。
- 多窗口使用时，点“刷新登记状态”或“刷新本地状态”即可核对当前作品和本地运营看板。素材发生变化、审核版本不匹配或核验失败都会停用登记。若登记过程中连接中断，先刷新确认结果。平台任务时间以北京时间显示。演示看板与正式数据分开。

## 发布前素材预检（FFmpeg / ffprobe）

安装 FFmpeg 并将 ffprobe、ffmpeg 加到 PATH。正式模式锁定文案时，对作品目录内 MP4 及三张封面实际运行 ffprobe，展示视频宽高、时长、编码、音轨、文件大小，检查图像可识别性和 3:4 / 4:3 / 16:9 封面比例（相对误差 1%）。本地限制为视频 512 MiB、每张封面 20 MiB；不是各平台官方上传限额。读取限制在对应作品目录内，不接受指向外部的文件路径或 URL。探测媒体元数据，不逐帧解码，不代表平台最终认可。

- 仅四项全部通过才允许审核导出。SHA-256 绑定实际素材字节，导出时重新校验；登记日历前再确认文件没有变动。素材、封面变更后须重新审核，已生成的分发计划不覆盖。
- 新版审核凭据 version 2 包含素材清单及摘要。旧版未校验素材的待登记计划不自动迁移，正式界面需要使用新作品 ID 重新审核导出；既有登记任务仍可只读查看。低层旧版导出/登记函数保留兼容性，不是正式 UI 的入口。
- 逐平台展示麦田本地计划中、待人工发布、已定时、异常等状态；状态刷新只读数据库，未知状态不会视为成功。即使本地记录显示发布，也不代表 Xuan 已独立核对平台回执。
- 测试依赖 FFmpeg/ffprobe：用 FFmpeg 生成真实 1 秒 240×320 H.264 合成视频及三张封面，测试伪媒体、比率错误、审核后换文件、登记前换文件、逐平台状态变更。正式服务未启动、没有真实上传。执行 cd backend; npm test。

## 运营实验闭环 / 本地实验记忆

1. 同龄复盘选择真实作品、平台和第 1/3/7 天，只有满足实际发布时间、采样同龄性、播放量及四项互动完整性的结果才能保存。服务重新核对证据摘要，不能把模拟卡、缺失样本或者过期比较冒充成真实结果。
2. 保存实验卡时将前后样本和基准快照固定在本机 lab-experiments.db；同一证据重复保存返回原卡。
3. 从实验库选卡，选择问题式或直接陈述式开头，关联到不同作品 ID。生成仅调整指定平台的开头 A，历史互动数据和实验 ID 不进入模型创作素材；可手工编辑两个开头。审核时要求指定平台选 A，并做问号形式检查（只是编辑规则，不等于语义验证或有效性证明），其他平台不受影响。草稿版本及审核凭据保留实验引用。
4. 在未来真实发布并有相同年龄的样本后，输入关联的新作品 ID，点击核验并保存观察结果。只接受已审核登记、确实在对应平台记录发布的作品；不足数据继续等待，不生成虚假成绩。若已有基准样本被修改，停止比较并要求创建新卡。结果快照独立留存、重复核验去重，不擅自给出因果结论。
5. 模拟复盘只能展示说明，不能读取或写入真实实验库。数据留在 runtime（不提交）。不会启动采集、上传素材或发布内容。

回归覆盖：真实数据结构的合成 SQLite 样本、同一证据去重、重启还原、假证据/错误平台/同作品/错误开头拒绝、草稿与审核绑定、无样本等待、观察结果去重及基准变动拒绝；浏览器验证保存卡→关联新作品→生成指定开头→保存草稿→刷新后恢复关联。结果全部使用隔离的模拟数据，不属于本人真实运营成绩。

## 运营中枢：日历、待办、分发及复盘

对照麦田的日历和本地任务视图，Xuan 运营中枢将自己的草稿库、审核导出的作品、平台任务和实验库进行只读汇总；不需要启动麦田 Web 或真实采集服务。麦田原生工作台仍负责完整发布流程，本页面只显示 Xuan 作品。

- 提供北京时间未来 7/14/30 天日历，按计划日期、草稿、待登记、过期、需处理或待复盘筛选。默认所有作品可见，范围外的异常不会被日历窗口隐去；已过计划时间不等于平台发布失败。
- 同一作品只计一次，显示最新草稿版本和已审核分发计划之间的冲突，同时保留实际平台任务状态，不用新草稿冒充已登记计划。
- 素材快速检查仅校验文件位置、存在性与大小；即使大小相同也展示“摘要待核”，不会把快照当成完整 SHA-256 校验。完整校验仍在打开作品、审核导出和登记前进行。
- 实验复盘提醒依据实际记录的对应平台发布时间和实验卡指定 1/3/7 天窗口，不以计划时间代替真实发布时间；无真实样本时不生成复盘结果。
- 数据源缺失、凭据损坏、任务不完整均保留已知事实并提示；只读查询不创建数据库，不读账号凭据、浏览器、私信正文或平台链接。示例模式为独立合成数据。
- 自动化测试覆盖运营聚合与窗口、过期与异常、版本冲突、素材大小变化、发布复盘与结果保存，使用独立测试数据。

## ESP32 operations page (XUAN / TODO)

The sixth screen reads the independent authenticated GET /api/operations endpoint on the existing widget host. It presents six counts: draft review, exported waiting registration, works with alerts, platform task alerts, overdue works and due experiments. These categories overlap, and platform alerts count tasks, not works. The social widget may be unavailable while this read-only endpoint is healthy. Missing, disabled or failed requests show NOT CONNECTED or a gray CACHED label instead of fabricated zeros. The separate native CREATOR STUDIO page retains its original task counts.

Opt-in only, no real collection or publishing is required. From the backend working directory, set XUAN_OPS_MODE=live and XUAN_OPS_RUNTIME to the absolute studio/runtime directory; use XUAN_OPS_MODE=demo for synthetic data, without reading live workspace files. Keep XUAN_SYNC unset to avoid social collection. Use the existing widget token, bind only to the appropriate trusted LAN interface for the device, and never expose either endpoint to the public internet. Firmware page 5 (zero-based) selects the operations screen. Existing NVS configuration and other pages are retained during app-only update.

## Local asset catalog / 本地素材库

Enter an existing work ID and click 查找素材 to list MP4, PNG and JPEG candidates directly inside that work directory. The catalog exposes only relative names, file kind and byte size, never file contents, absolute paths or symlink targets. By default it scans the work root; enter an optional relative subfolder (for example `media/covers`) to scan exactly that directory, not recurse. Every component must be an existing regular directory, with links, traversal and hidden paths refused. It scans at most 256 entries and displays up to 64 candidates, with an explicit truncation notice. The selected media path includes the subfolder and still requires preflight and review. Assign a video or a cover slot from the results. Selection invalidates the previous review; pixel dimensions, ratios, duration and SHA-256 are checked only by the existing explicit media preflight, not by catalog discovery. The demo mode cannot list real assets. No upload, copy, rename, database mutation or publication is performed by discovery. If this is a new work and its directory is missing, the catalog offers an explicit prepare-folder button. It creates only `projects/<work-id>` under an initialized local workspace, never moves, uploads or overwrites files, and refuses a symlink, conflicting path or invalid work ID. An existing regular folder is left intact. The displayed location is relative to the configured Studio runtime, not an absolute private path. Put the media there and scan again; demo mode cannot prepare folders.

## 已审核文案手动复制

审核导出后，分发状态区显示抖音、小红书、B站各自的只读标题、正文、标签和素材文件名。仅当计划版本与审核凭证、素材摘要全部匹配时展示；再次编辑、重新审核或重新核对发现素材变动后隐藏。手动选择文字复制，不会读取剪贴板、登录平台、上传或发布。

点击“下载审核文案 TXT”时重新核验该版本与本地素材摘要；只下载当前审核版本的 UTF-8 文本（含三个平台的标题、正文、标签、相对素材名、版本及北京时间）。编辑或素材变化会停止下载；不打包原视频、登录信息，不上传或发布。

## 人工发布回执（只记录，不代发布）

计划登记后，可在分发状态为每个平台填写自己已手动发布的公开作品链接并勾选确认。仅接收对应平台规范 HTTPS 作品链接（抖音 /video/ID、小红书 /explore/ID、B站 /video/BV或av），去除查询参数和片段以避免保存跟踪或分享令牌。每个审核版本、每个平台仅保留一条链接，重复保存幂等，不同链接不会覆盖。记录独立存于本地 lab-manual-receipts.db，标明本人报告、未核验；不读取链接、不修改上游任务状态、不生成虚假的发布或指标。素材摘要改变后不能添加新回执。

运营中枢同步显示该已登记审核版本的人工链接进度（本人已报 / 待报），可按待报人工链接筛选，并在保存链接后刷新。它只读项目 ID、审核哈希和平台名称，不读取或返回链接正文；旧审核版本的链接不计入当前版本。数据库读取失败显示未知，不能当作零条记录。人工报告不改变麦田任务状态或实验复盘的真实发布时间，ESP32 接口仍保持原有计数协议。

若本人填错链接或重新发布，可展开「更正误填链接」，选择原因并再次确认。更正必须针对当前已登记审核版本、素材摘要及当前链接版本；旧页面因并发更正失效，不能覆盖新记录。原链接、新链接、生效版本、原因和时间保存在同一私有本地数据库里；只更新本人报告的链接，不修改平台任务或实际发布时间。

已更正过的链接可按需查看「更正历史」，每页最多10条，展示旧链接、新链接、原因、版本和北京时间，仅对当前已登记审核版本及所选平台开放。历史只读，不主动访问外部网址；版本变动提示刷新，不混合不同版本的记录。

### 日历 CSV 导出
运营中枢按所选未来 7/14/30 天重新读取只读快照并下载 CSV（不受列表筛选影响，不含今天之前的计划）。包含北京时间、阶段、各平台任务状态、素材/风险与人工登记进度；不含链接、文件路径或账号配置。模拟数据单独标记，数据源不可用时中止导出。UTF-8 BOM 与公式转义兼容表格软件。仅本地下载，不发布、不上传。

### 人工运营复盘（不调用平台）

在已完成审核、已登记的作品分发页，保存公开作品链接后可展开「人工运营复盘」。填写实际发布时间、观察时间（北京时间）、播放/浏览量及可获得的点赞、评论、收藏、分享数；缺失互动项留空，不按零计算。数据均标为本人记录，只有互动项完整且播放量大于零才显示互动率。相同链接版本与观察时间重复提交不新增，冲突不覆盖；更正链接后新旧版本分离。保存不改变上游发布任务、采集样本或自动实验数据，不访问外部平台。

### 固定龄期人工复盘

在已登记作品的「人工运营复盘」中，D1（24 小时 ±3 小时）、D3（72 小时 ±6 小时）、D7（168 小时 ±12 小时）分别选取当前链接版本内最靠近目标龄期的真实手工观察（同距离选择较早观察）。显示实际观察龄期、播放/阅读量、互动率及等待中/窗口开启/错过/已记录状态。缺样本不使用较晚的累计值代替，缺互动字段仍显示未知。更正链接后新版本没有复盘样本，旧样本继续保留但不进入新窗口。此功能不验证平台数据、不自动写入已发布状态或实验样本。

运营中枢新增人工复盘队列：按当前审核版本和当前链接修订列出各平台 D1/D3/D7 状态，支持窗口开放、错过和待录实际发布时间三类筛选。计数按平台窗口（待录按链接）统计，不与实验复盘或平台发布状态混合。未知数据源显示未知，不以零代替。点击最新草稿回到对应作品；队列无外部链接、无真实指标详情，不触发采集或发布。

### 仅登记发布时间

人工复盘支持先记录真实发布时间并开启 D1/D3/D7 窗口，不要求填写初次播放量或互动指标。时间以当前登记审核哈希及链接修订版本为边界，重复相同时间幂等，冲突或未来时间拒绝；历史版本的观察仍可保留但不沿用到新链接。未采集指标保持未知，独立于麦田的平台证据。已有人工观察的旧数据无需迁移即可使用。

### 人工同龄对比

已登记的两个不同作品可选同一平台、D1/D3/D7 手工观察窗口比较；显示实际样本年龄、播放差值和完整互动率差值。仅使用当前审核及链接修订，缺少数据、同一帖子或未知互动项不补零，不将人工数据混入平台核验实验。

运营中枢的人工复盘栏：已有实际 D1/D3/D7 观察时，可直接点对应窗口「作为基准」/「作为对照」，无需抄写作品 ID；切换平台或观察窗口自动清掉另一侧旧选择，仍需手动点对比。登记实际时间或新增观察后自动刷新运营中枢，不请求外部平台。

### 人工同龄复盘 CSV

同平台 D1/D3/D7 对比完成后，点击「重新核对并导出 CSV」。导出请求重新只读核对当前登记版本、链接版本和对应观察记录；导出与当前显示同步更新，切换对比对象时会放弃过期请求。CSV 含人工记录来源、核对时刻、实际观察年龄、时间戳、各项指标及可比较状态；未知值标为 unknown，缺少窗口或重复链接不计算差值。文件不含作品链接、账号标识或真实平台认证数据，不会上传或自动发布，示例模式不可导出人工记录。

### 草稿版本差异

草稿库先载入作品，再选择历史版本并点击「对比历史与最新」，可查看主题、事实、各平台标题/正文/开头/标签/引用、选定开头及素材路径的差异。仅从本地 SQLite 同一读取快照查询已保存版本，不包含未保存编辑，不恢复、不审核、不登记、不发布。展开差异即可查看前后内容；历史版本恢复仍须显式保存并重新审核。

### 从历史版本派生独立作品

在草稿库选择作品及已保存版本，展开“从选中历史版本创建新作品草稿”，填入未使用的作品 ID 和北京时间，点击创建。新草稿从 v1 开始，复制选题、素材事实、平台文案与开头选择；不继承实验绑定、旧素材路径、文件、审核、登记和发布/复盘记录。原作品历史不受影响。请把新素材放入新作品目录、重新核对事实与时间并独立审核。若 ID 已被草稿、素材目录或发布数据库占用则拒绝，不会覆盖；演示模式禁止。

### 导出全部运营待办

运营中枢的导出范围可选择“全部运营待办”，实时重新核对工作台后输出每个待办一行的 CSV，覆盖逾期、素材、人工审核和登记、平台异常、人工链接缺失、D1/D3/D7 当前开放或已错过的复盘窗口。不受未来日历范围、界面筛选约束；UTC 时间列，优先级 high / review / normal，错过窗口不应用晚采样补写。工作台来源不可用则拒绝导出，不输出链接、原始素材路径、账号数据或凭据，不触发发布。模拟数据独立标记。

### 本地草稿备份与恢复

在草稿库选择已保存的历史版本，点击“下载选中版本 JSON”。备份只包含选中版本的主题、受众、目标、事实、文案和开头选择；不包含素材文件/文件名、实验绑定、审核或分发记录、账号配置。备份可能包含私有文案，请自行妥善保管，不要提交到公开仓库。恢复时选择 JSON、新的作品 ID 和计划时间；服务验证版本及 SHA-256 完整性（用于检测意外损坏，不是签名或加密），拒绝已存在作品/素材目录/分发记录 ID，创建独立 v1。原作品不改动，恢复后需重新放置素材和审核。演示模式不可备份或恢复。

### 草稿归档（可恢复）

在草稿库选中未审核导出、未登记的作品，确认归档后保留所有历史版本和素材，但不再显示于活跃草稿列表、运营日程、待办 CSV 或工牌运营计数。已导出或登记的项目、缺一份审核文件的异常项目均不可归档；归档期间禁止保存、预览审核及导出，恢复后重新审核。选中已归档作品可恢复到待办，不改变原版本。后端以最新版本和归档时间做状态校验，拒绝其他窗口的过期操作；不会删除任何真实资料。

Archive concurrency: current Content Lab instances that share one draft database use the same SQLite writer transaction for archiving, exporting and registering. Export/registration recheck the active draft under that lock before creating a local plan; an already committed archive wins. This is not a distributed lock for external tools or older releases. Run only one production Lab per runtime and keep development tests isolated.

### 跨窗口审核保护

工作台在预览时绑定当前已加载的草稿版本，导出时在 SQLite 写事务中再次校验。另一窗口保存新版本后，旧窗口审核与导出均返回 409，须重新加载再审核；未保存的新作品按版本 0 处理。已有审核凭证的登记仍以不可变审核摘要和素材校验为准，不改变已登记计划。

同一窗口成功保存新版本也会撤销正在进行或已完成的旧审核。若导出收到 409 冲突，界面撤销勾选并禁用导出和登记，提示重新加载或预检；暂时性请求失败仍允许在审核未改变时重试。

### Manual receipt scheduling reminders
A scheduled work is overdue only while at least one registered platform has neither a terminal upstream task state nor a manually reported public link for the current review hash. The operations board, action CSV, and aggregate device counter use the same rule. A manually reported link is not platform-verified publication: it does not modify upstream task states, hide platform failures, or satisfy experiment publication verification. Manual review windows still require an actual publication time. If receipt data cannot be read, the workbench reports the unavailable source and the device summary is unavailable rather than presenting an incorrect count.

### Correct an initial publication time
Before recording the first observation for a current public-link revision, use the correction button in its manual review panel. Confirm the corrected actual time. The server checks the previous recorded timestamp under a SQLite write lock, keeps an audit row containing the former and new times, and recalculates D1/D3/D7. Once any observation exists for that link revision, the timestamp remains locked so historical ages cannot be silently rewritten. Correcting a publication time does not change the platform or the registered distribution state.

### 导出人工观察记录

在当前链接的人工运营复盘中，点击“导出当前链接观察记录 CSV”。导出该链接版本的所有本人录入观察（按实际观察时间升序，上限 10000 条；超限拒绝而不截断），保留实际发布时间、观察时间、作品 ID、审核哈希、播放/阅读、互动指标与未知值。旧链接版本不会混入，链接变化时返回冲突并要求刷新；不包含公开作品链接、账号信息或本地路径，不访问平台、不修改数据。CSV 仅是本人记录，未经平台独立核验。

### Interrupted export recovery

If an export was interrupted after a complete v2 `xuan-review.json` was saved but before `publish.json` exists, reopen the same draft, preflight the same media, explicitly confirm and export again. The Lab will recreate only the missing plan when the original approved content, choices, schedule and media manifest match exactly; the original receipt is preserved byte-for-byte. Registration is refused while either file is missing. If the receipt is damaged, the content or media has changed, or a partial/existing plan is present, recovery will not overwrite anything; keep the original files and use a new work ID for a different review. No upload or publication is performed.

### Atomic local calendar registration

The Lab uses the pinned Maitian database API in a dedicated subprocess, not the general hub CLI. The reviewed plan and media are rechecked; episode, immutable plan snapshot, three platform tasks and the plan log are committed together in one SQLite writer transaction. A failure or interruption before commit leaves none of them, so an unchanged reviewed export can be retried. Identical existing registrations remain idempotent; pre-existing incomplete/conflicting records (including orphan tasks) are refused, never automatically deleted or repaired. The separate upstream CLI is unchanged. No browser, notification, upload or publication is invoked by this Lab registration.
