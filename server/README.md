# 周末读书运营后台

运营工作台分为运营中心、内容管理、读者服务和系统管理。概览、功能和用户详情可切换近 7 天或近 30 天。反馈处理覆盖全部工单。使用「快速前往」或 ⌘ K、Ctrl K 可按功能名检索当前角色有权访问的页面。手机端也从「快速前往」切换页面。功能使用及 AI 与听书页提供「跳至栏目」菜单。

## 在这台 Mac 使用

双击本目录的 **启动本地后台.command**，或运行 `node local-operations.mjs`。需要 Node.js 22.13 或以上，使用内置 SQLite，无需安装 npm 依赖。服务在本机运行，保持启动它的终端窗口开启即可。

打开[管理员登录页](http://127.0.0.1:8787/admin/login)，输入用户名 `admin`。本地启动程序首次运行时生成密码，保存在 `data/本地后台密码.txt`，仅当前操作系统用户可读。工作结束时点击「退出登录」。同一浏览器里打开的后台标签页会一并退出。登录有效期为 8 小时，重启服务后需要重新登录。数据库为 `data/local-operations.sqlite`，已有运营记录会保留。

### 连接 Android 联调版

1. 在 Android 8.0 或以上的设备上安装「周末读书」的 USB 联调版 APK（`localOps`）。联调版使用独立包名，可与离线版并存，桌面名称均为「周末读书」。
2. 开启手机的 USB 调试，通过数据线连接 Mac，接受手机上的调试授权。启动本地后台的脚本在发现单台授权设备时会自动设置转发。若后台已开或 USB 已重连，运行以下命令。
   
   ```sh
   adb devices
   adb reverse tcp:8787 tcp:8787
   ```

   多设备时用 `adb -s 设备编号 reverse tcp:8787 tcp:8787`。macOS 默认 SDK 的 adb 位于 `$HOME/Library/Android/sdk/platform-tools/adb`。
3. 打开手机上的「周末读书」，注册联调账号，试读、写作或提交反馈。在浏览器后台点击「刷新」，从「用户管理」打开这个账号即可核对。原离线包的本机账号和历史阅读记录不会回填为后台统计。
4. 停止联调时可执行 `adb reverse --remove tcp:8787`。再次连接时保留原账号，恢复转发即可。

联调 APK 经 USB 将设备上的回环端口转到本机后台。仅本构建对 `127.0.0.1` 允许 HTTP，发布用构建仍使用 HTTPS。远程读者使用下文的公网部署方式。

## 周末选读

负责人和内容运营可进入「内容管理 → 周末选读」。在「新建选读」中填写标题（最多 36 字）、纯文字正文（最多 600 字）和按北京时间计算的起止时间。可先保存草稿并预览，再发布或定时上线。栏目决定读者点开内容时可以执行的操作。

| 栏目 | App 内的操作 |
| --- | --- |
| 荐读 | 直接打开关联的《山窗来信》《末班渡船》或《钟表铺的雨》。未关联时去书架找书 |
| 阅读挑战 | 设置阅读目标 |
| 写作灵感 | 带着灵感写作 |

- **展示规则**　读者登录联网版 App，进入「周末选读」或主动刷新即可看到「编辑来信」。按开始时间倒序排列，开始时间相同则新建的在前。开始时间包含在展示期内，结束时间不包含在内。同一时刻最多展示 12 条。下线后，读者下次刷新就看不到该条内容。选读不分发图书文件，也不要求提供读者的私人书目。
- **排期与复用**　点「下次上线」查看已排期内容，离上线最近的排在最前。点「即将到期」查看展示中的选读，最先到期的排在最前。点「复制」可沿用标题、正文和关联短篇，展示时间默认重置为当前至七天后。确认另存后会建立独立草稿，重新发布后单独统计。
- **编辑与下线**　可按标题、正文或状态筛选。已发布的内容可以直接更新或下线，转存草稿前请先下线。多人同时编辑同一篇时，后保存的操作会提示冲突。复制未保存的内容，刷新并核对后再改。创建、修改和下线记录可由负责人在操作日志中查看。
- **效果统计**　每条选读汇总过去 30 天内主动打开详情的去重账号、打开次数和操作按钮跳转次数。编辑、下线后再发布沿用该条编号和统计。新建另一条可单独统计。数据来自客户端操作回执，离线补报和账号注销会使历史结果变化。
- **阅读习惯与新功能**　负责人和分析角色在「功能使用」可查看选读、阅读目标、日历、书单、笔记、书内搜索、筛选、听书定时、写作目标、正文替换和会话搜索等操作的次数与去重人数，支持按日期对比和 CSV 汇总导出。自选区间按北京时间自然日统计。书内搜索与书架筛选在旧版功能目录也有独立记录，请勿将两处数据相加。新操作统计不传笔记、书名、检索词、目标数值、正文或聊天内容。

服务启动时按需创建 `editions` 表，旧表自动补上默认空字符串的 `book_id`，并给 `engagement_events` 增加可空的选读编号与索引。旧版客户端仍可正常上报。更新服务后可运行 `node --test editions.test.mjs`，测试只使用内存数据库。

## 运营数据的含义

- **书稿云保存失败率**按客户端实际发出的书稿保存请求统计，失败次数除以上报的总请求数。每次重试算一次请求，重复上报同一事件只计一次。概览列出按账号和作品去重后的受影响作品数，以及网络、版本冲突等原因。上报字段中包含作品内部编号，服务端只在统计表保留其账号范围内的摘要。
- **好友分享入架率**按选定时段内成功发送的可入架书籍消息统计。每条消息计一次，普通文件和超出导入上限的文件排除。只有接收者将书成功写入本机书架后才确认，收件人多次操作或多次上报只计一次。旧客户端缺少入架回执，因此版本过渡期间看到的是已确认的入架比例。

- **活跃用户**指时段内至少有一次可归属操作的去重账号。**功能使用率**是使用该功能的去重人数除以同时段活跃人数。前后台重绘不会增加一次功能使用。
- **每日趋势**按北京时间自然日展示。新客户端的功能使用按操作发生时间计算。登录、注册、反馈、导入导出结果采用服务端记录时间。注册和反馈可从历史数据库还原；新版接入前未采集的操作无法补造。
- **8 组功能**覆盖账号与应用打开、书架、导入、阅读、创作、导出、备份与存储、反馈。进入「功能使用」可逐项查看计数、人数和趋势。编辑章节按一次编辑会话内首次成功保存计；每次按键不会重复计数。
- **导入导出异常**按任务结果计算。按任务类型筛选后可查看最近 100 条失败记录的时间、原因与关联账号，并打开用户详情。取消选择文件不算失败。旧版本缺少用户标识的历史任务仍计入总次数和失败次数，单独标记为归属未知。
- **用户详情**显示周期内的功能使用及最近 100 条活动。运营人员可以启停用户、查看用户主动提交的反馈和记录处理结果。停用账号会撤销在线会话；断网设备在下次联网验证时获知状态。
- 使用统计记录预定义动作、时间和错误类别。短时断网时按账号排队，重新联网后去重补报。使用统计最多保留最近 2,000 条待报事件，最长 31 天。
- **系统书库**　点「导入图书」上传 EPUB 或 TXT，可修改书名、补充作者。读者已上传的图书文件也会收录，按文件内容去重。点书目旁的「推送给读者」，搜索账号并确认，对方联网后会在「藏书」看到该书。同一账号重复接收同一文件只显示一本。读者移除后，管理员可明确选择「确认再次推送」送回该书。读者移除藏书或注销账号后，系统书库仍保留文件。
- **用户书库**　管理员可按账号、来源、书名或作者查书，查看正文摘录并下载原件。联网账号的作品自动保存，可编辑数据保存在 SQLite 的 `cloud_drafts`。管理员可以下载含章节和自定义封面的 EPUB，用户可以在新设备登录后继续编辑。导入图书默认自动上传，用户可在书库同步设置中暂停。旧版仅存正文的导入书会先作为 TXT 归档，重新选择原件后更新。主动分享书架书或作品也会归档该书。
- **好友和私聊**　完整账号搜索、好友申请、私聊记录、未读位置和附件均持久化在 SQLite。聊天文件只有发送者与获授权的接收者可以下载。解除好友关系会关闭该会话的下载权限。运营书库显示导入书和创作书，普通聊天附件不出现在书库。
- 原件和附件分块存入同一 SQLite 数据库，同内容复用存储，发布前的一致性快照也包含文件。每账号书库和附件上限为 1 GiB，单次导入书上传上限 48 MiB，创作快照和普通附件为 32 MiB。未发送的普通附件保留 24 小时。已发送书稿以快照保存，后续改稿不会改写好友拿到的那份。

## 公网服务

### 当前线上部署

运营人员从 [管理员登录页](https://admin.aisunna.cn/admin/login) 进入后台。Android 公网测试版连接 `https://api.aisunna.cn/api/`，可与 USB 联调版并存。

| 项目 | 线上位置 |
| --- | --- |
| 当前程序 | `/opt/weekend-reader/current/server/`，链接到 `/opt/weekend-reader/releases/` 下的发布版本 |
| 数据库 | `/var/lib/weekend-reader/weekend.sqlite` |
| 服务配置 | `/etc/systemd/system/weekend-reader.service`，由 `weekend-reader` 系统账号运行 |
| 管理员凭据 | `/etc/weekend-reader/service.env`，仅 root 可读 |
| HTTPS 入口 | `/etc/caddy/Caddyfile.d/weekend-reader.caddyfile`，Caddy 管理两个子域名的证书及续期 |

发布配置的副本在 [systemd 单元](deploy/weekend-reader.service) 和 [Caddy 站点配置](deploy/weekend-reader.caddyfile)。服务器使用 OpenCloudOS 9 和系统软件包提供的 `/usr/bin/node-22`。查看服务状态可执行 `systemctl status weekend-reader caddy`，查看后台最近的日志可执行 `journalctl -u weekend-reader -n 50`。

### 豆包写作与生图

在火山方舟北京地域开通 `doubao-seed-2-1-lite-260915` 和 `doubao-seedream-5-0-flash-260915`，并为同一项目的密钥授权这两个模型。在服务器用 `sudoedit /etc/weekend-reader/service.env` 追加 `ARK_API_KEY` 环境变量（格式为 `ARK_API_KEY=实际值`）。密钥仅保存在服务器。服务在下次启动时加载配置。未设置密钥时，读者请求 AI 功能会收到配置提示，阅读和写作照常使用。[火山方舟密钥权限](https://console.volcengine.com/ark/region%3Acn-beijing/docs/manage-api-keys)

使用自定义推理接入点时，可在同一文件设置 `ARK_TEXT_MODEL` 和 `ARK_IMAGE_MODEL`，分别填入已授权的 Lite 和 Flash 接入点 ID。使用上述默认公共模型时可省略这两项。

两个接口均需有效读者会话。文字接口 `POST /api/ai/text` 支持选段润色、章节校对、章节自检和按描述生成。图片接口 `POST /api/ai/image` 生成封面或人物图，每次返回一张 JPEG。服务将作者提交的文本发送至方舟北京地域，文字调用关闭 Responses 上下文存储。用量表只记录请求数。

默认以北京时间零点划分每日限额。每账号文字 50 次、图片 5 次，全站文字 1000 次、图片 100 次。需要调整时，可分别设置 `ARK_USER_DAILY_TEXT`、`ARK_USER_DAILY_IMAGES`、`ARK_SITE_DAILY_TEXT`、`ARK_SITE_DAILY_IMAGES`；填非负整数，0 表示关闭对应额度。服务把已向方舟发出的请求计入当日限额，包括中途取消或超时的请求，方舟账单按实际计费规则结算。同一账号同时只能发起一项生成，全站同时最多四项，失败后由作者决定是否重试。

### 章节自检与听书

章节自检复用现有 `ARK_API_KEY`、`ARK_TEXT_MODEL` 和文字日额度，默认使用 Seed 2.1 Lite。请求使用 `POST /api/ai/text`，指定 `task=selfcheck`。约 5,000 字的章节一次检查全文，正文上限沿用 32,000 个 UTF-16 单元。可选的 `previous` 为上章最后 1,500 个字符以内的文本，`notes` 为 2,000 字符以内的作者设定。仅自检启用低强度思考。服务校验原文和对照引文，返回最多 10 条建议，不保存报告，不回写书稿。

云端听书使用[豆包语音合成 3.0 单向流式接口](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh)。发布新版服务后，在[豆包语音控制台](https://console.volcengine.com/speech/new/setting/activate?projectName=default)切换到开通语音合成 3.0 的项目，从 API 管理获取该项目的密钥。在服务器执行 `sudoedit /etc/weekend-reader/service.env`，单独添加下列变量。保留原有文字和图片配置。不要将真实密钥提交到 Git、写入 APK 或发送到聊天。

```dotenv
DOUBAO_VOICE_API_KEY=替换为豆包语音项目密钥
VOICE_USER_DAILY_CHARS=20000
VOICE_SITE_DAILY_CHARS=100000
```

保存后执行 `sudo systemctl restart weekend-reader.service`，再用 `systemctl is-active weekend-reader.service` 确认运行状态。USB 联调版可在本地终端设置同名环境变量后运行 `node local-operations.mjs`。本地和线上环境需要分别配置。未提供语音密钥时，云端音色列表为空，不影响本机朗读、文字自检或其他阅读功能。

- 默认音色为擎苍、团子、深夜播客、悬疑解说、儿童绘本。可用 `DOUBAO_VOICES` 覆盖，值为包含 1–40 个音色的 JSON 数组。例如 `DOUBAO_VOICES='[{"id":"multi_male_qingcang_v3_uranus_bigtts","name":"擎苍"}]'`。请使用[当前项目可用的 3.0 音色](https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh)。空数组或非法配置将关闭云端朗读。
- 默认按北京时间每日每账号 20,000、全站 100,000 个计费字符限额。按[语音合成 3.0 计费规则](https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-intro?lang=zh)估算，汉字每个计 2，其他字符每个计 1。任一上限为 0 可关闭云端合成。每账号最多 1 个在途请求，全站最多 4 个。请求发出前预扣，超时、中断也占用应用日额度，实际费用以供应商账单为准。
- 服务端按短句接收完整 MP3 后返回，不存储音频和正文。客户端按句高亮，播放本句时最多预取下一句。手动暂停会保留已发出的请求，切音色或退出会中止未完成的请求。应用私有临时目录内的音频按账号、音色及正文摘要查找，总上限约 48 MiB。注销账号会清空设备中的朗读临时文件。
- 上线验证可用联网测试账号在「AI 助手 → 章节自检」检查一章，复核定位后确认原文未变。再打开样书的「听书」，选择一个云端音色点播放，确认续句和暂停，检查用量。真实联调会产生模型用量。运行 `node --test ai.test.mjs voice.test.mjs` 可在不调用付费服务的情况下验证服务端接口。

### 配置服务器的发布入口

从工程根目录在管理员 Mac 上执行 `bash server/deploy/authorize-publisher.sh`，给 `weekend-deploy` 配置专用公钥。仓库的 Actions Secret `WEEKEND_DEPLOY_KEY` 保存对应私钥。随后执行 `bash server/deploy/install-publisher.sh` 安装受限入口。脚本用发布密钥执行只读的 `status`，成功时显示当前线上版本。

实际发布时，接收器校验文件和摘要，在切换版本前将 SQLite 一致性快照保存到 `/var/backups/weekend-reader/`。切换后会重启后台并检查登录页和 API。若新版本启动失败，接收器切回原程序并重新检查。数据库恢复是单独的运维操作，涉及表结构的改动仍需确认与旧版的兼容性。

### 发布上传超时的修复

若 Actions 显示 `Alarm clock`、退出码 142，且尚未出现版本切换日志，说明旧接收器在上传期间触发了 90 秒超时。发送端现在启用 SSH 压缩，接收端保留 16 MiB 大小限制和 SHA-256 校验，将接收时限调整为 300 秒，并输出接收阶段错误。SSH 总等待上限为 900 秒，工作流上限为 20 分钟。

更新时先在具备服务器管理员 SSH 权限的 Mac 上运行 `bash server/deploy/install-publisher.sh`，将新版接收器安装到服务器；仅提交仓库不会更新服务器的受限发布入口。随后提交并推送发送脚本和工作流，再从 Actions 手动发布新提交。旧失败任务的 Re-run 仍使用旧提交，不能代替发布修复后的提交。

可先运行 `python3 -m unittest discover -s server/deploy -p 'test_*.py'` 和 `python3 server/deploy/send-release.py --check`。后者只从当前 Git 提交打包、启动临时内存数据库并验证 APK，不使用部署密钥、不连接生产服务器，也不包含未提交修改。CI 会执行这两项检查。

### 从 GitHub Actions 发布后台

日常推送到 `main` 会运行自动测试。准备上线时，打开仓库的 **Actions → 发布周末读书后台 → Run workflow**，选择 `main` 并确认运行。该工作流先测试本次选定的提交，通过后才上传同一提交中的后台程序。Android 安装包单独发布。

在「发布到生产服务器」的日志中，`发布成功` 后面的提交编号就是线上版本。重复运行同一提交时，服务器会检查当前版本的健康状态。若看到 `已恢复后台版本`，请按日志中的提交编号核对回退结果，修复导致失败的问题后再发布。

**书稿功能的发布顺序**　先发布服务端，确认旧版 Android 仍可编辑保存、运营后台能下载 EPUB，再分发新版 Android。新版服务端接受旧客户端的整本保存请求。新版 Android 连接旧服务时也能整本保存，章节历史、回收同步和增量上传需使用新版服务端。

**降级到 v1.0.2 服务端前**　新版按需生成后台下载的 EPUB。降级后，旧后台直接读取 SQLite 里已生成的文件，尚未生成的作品会显示 0 字节。作品正文保存在书稿快照中。先停止服务写入，备份当前数据库，再以服务账号在**新版** `server/` 目录使用服务实际的 `DB_PATH` 执行以下命令，为所有在架书稿生成旧版可下载的 EPUB。

```sh
node server.mjs --prepare-legacy-exports
```

命令逐部保存并核对结果。维护模式会为旧服务写入所有在架作品的 EPUB，包括会超过新版账号导出缓存配额的作品。执行前预留磁盘空间。磁盘不足或命令中断时，保留新版、维持停写，排除问题后重跑即可从缺失文件继续。看到“在架书稿均可供旧版下载”后再切换旧程序并恢复服务。旧服务期间的编辑不会产生新的章节历史。

### 数据目录和首次安装

Linux 正式数据库默认位于 `/var/lib/weekend-reader/weekend.sqlite`。在 Mac 上通过同一正式入口演练时，默认位于 `~/.weekend-reader/weekend.sqlite`。自定义 `DB_PATH` 时请使用发布目录之外的绝对路径，并把它保存在服务管理器的持久配置中。所有发布版本和回退版本都使用同一配置。

**首次安装**　在 Linux 上为运行后台的系统账号准备数据目录。例如服务账号和用户组均为 `weekend-reader` 时，由系统管理员执行 `sudo install -d -m 0700 -o weekend-reader -g weekend-reader /var/lib/weekend-reader`。若使用 systemd，也可由服务单元的 `StateDirectory=weekend-reader` 和 `StateDirectoryMode=0700` 管理该目录。以下命令从新版 `server/` 目录以服务账号执行。确认该机器是全新安装后运行一次：

```sh
npm run db:init
```

**从已有服务升级**　先从旧服务配置确认数据库实际位置。早期版本默认使用旧发布目录的 `server/data/weekend.sqlite`。如果原来配置的是相对路径，要按旧进程的工作目录定位。在切换发布目录前停止旧服务写入并备份旧库及同目录日志。若旧库已经位于独立数据目录，可直接把该文件的绝对路径设为服务的 `DB_PATH`。若旧库需要搬迁，在新版 `server/` 目录执行下例，将参数替换为旧库的实际绝对路径：

```sh
npm run db:migrate -- /旧发布目录/server/data/weekend.sqlite
```

迁移工具读取包含已提交 WAL 记录的 SQLite 快照，校验数据库完整性和外键后才发布到正式路径，并保留原库。目标数据库或其日志已存在时，命令会终止。迁移后先核对线上账号和反馈，再归档旧发布目录。运行中直接复制单个 `.sqlite` 文件可能遗漏尚在 WAL 中的数据。[SQLite 快照说明](https://www.sqlite.org/lang_vacuum.html)

### 数据备份与隔离恢复演练

在源码的 `server/` 中运行 `npm run db:drill`，需本机已安装 Node.js 和 Python 3。演练在系统临时目录建立独立数据库，注册测试读者并上传一本 TXT、写下一章书稿。工具在服务运行时创建一致性快照，随后删除临时源库，从快照恢复到第三个目录。演练通过原账号登录并续写，重启后校验正文，使用运营后台下载并解析 EPUB，再比对原书文件的 SHA-256 和完整字节。全程仅绑定本机回环地址，结束时清理临时目录。

日常备份可以使用 `npm run db:backup -- /源库绝对路径 /备份目录/新文件名.sqlite`。目标必须是新文件。工具会校验源库和副本的完整性及外键，输出文件权限为 0600。将快照保存在加密的独立备份存储中，并核对传输前后的 SHA-256。演练实际备份时，将副本恢复到隔离环境的新路径，使用预先留在正式库中的演练账号和有已知校验值的样书核验上述流程。发布前的同机快照可用于版本回退。独立存储的备份覆盖整台服务器不可用的情况。

**日常启动与发布**　准备好数据库后运行 `npm start`。启动日志会显示实际数据库路径。服务只打开现有的周末读书数据库。如果文件缺失、为空或类型不匹配，先核对数据盘挂载和服务的 `DB_PATH`。每次发布或回退都只替换代码并重启服务。回退到使用旧默认路径的程序时，也要显式传入相同的 `DB_PATH`。涉及表结构的升级须另行核对旧程序与新表结构的兼容性。

默认监听 `127.0.0.1:8787`，可通过 `HOST` 和 `PORT` 调整。生产环境使用 `ADMIN_PASSWORD` 指定至少 12 位的管理密码。未设置时，服务为本次运行生成随机密码并打印在服务终端。

按项目域名规划，可在可信 HTTPS 反向代理上令 `api.aisunna.cn` 只转发 `/api/*`，由 `admin.aisunna.cn` 提供 `/admin` 和 `/admin/*`，保留原始 Host。生产服务无需启用 `LOCAL_ANDROID`。在 Android 工程根目录执行：

```sh
./gradlew :app:assembleOnlineTest
```

此命令生成使用 HTTPS API 的测试包。对外发布时使用项目发布签名。联网账号的云书稿可在新设备登录后恢复。旧离线账号可在「写作 → 作品备份」手动导出并迁移。

## 接口与验证

| 接口 | 用途 |
| --- | --- |
| POST /api/register、/api/login、/api/recover | 注册、登录、重设密码 |
| GET /api/session、POST /api/logout | 校验或结束当前会话 |
| GET /api/editions | 登录后获取当前展示的选读，返回 items 列表。bookId 为内置短篇编号或空字符串 |
| POST /api/engagement | 上报限定操作及发生时间。选读详情与跳转可附带数字编号 edition |
| GET /admin/editions | 按页码 page、关键词 q、状态 state 查询选读，每页 12 条 |
| POST /admin/editions | 保存草稿、发布、排期或下线，携带 id、revision。新建时两者均为 0，并附唯一请求标识 token。仅 book 类型可设置 bookId 为 sample-mountain、sample-ferry、sample-clock，传空字符串可解除关联 |
| GET 或 POST /admin/analytics | 按 start 和 end 日期查询、对比或导出汇总。导出需填写用途 |
| POST /api/ai/text、POST /api/ai/image | 写作、章节自检与配图 |
| GET /api/ai/voices | 获取当前服务允许的音色 ID 和名称，需读者登录 |
| POST /api/ai/speech | 提交 `voice` 和 `text`，每段最多 300 个 UTF-16 单元，返回 `audio`（Base64 编码的 MP3） |
| GET 或 POST /api/profile | 读取自己的公开资料，或单独修改展示名称、头像。登录账户名固定 |
| GET /api/profiles/{id}/avatar?v={avatarVersion} | 使用读者会话获取当前版本的公开 JPEG 头像 |
| POST /api/account/delete | 校验当前账号和密码，注销账号并清理其数据 |
| GET /api/drafts | 列出当前账号的可编辑书稿及版本 |
| GET 或 POST /api/drafts/{id} | 恢复书稿或按上次确认的版本保存修改 |
| GET /api/drafts/{id}?chapter={chapterId} | 列出自己的章节历史，指定 version 可读取当时的正文 |
| GET /api/library?page=1 | 分页列出当前账号可取回的归档藏书 |
| POST /api/reading-state | 同步当前账号的阅读位置、书签以及书签删除记录 |
| GET /api/social/search、/api/social/friends，POST /api/social/requests | 按完整账号搜索、查看好友和申请、发起申请 |
| POST /api/social/requests/{id}/accept 或 decline | 接受、拒绝好友申请 |
| GET 或 POST /api/social/chats/{userId}/messages | 分页读取对话，发送文本和资源 |
| POST /api/resources、GET /api/resources/{id}/download | 上传与鉴权下载书籍或文件 |
| GET /admin/books、/admin/books/{id}/download | 按账号和来源查询归档书籍、下载阅读副本 |
| POST /api/usage | 接收经过白名单验证的客户端动作，字段为 event、action、at |
| POST /api/flows | 接收账号的书稿保存结果与好友入架回执，仅接受该类型规定的字段 |
| POST /api/metrics、/api/feedback | 接收导入导出结果与用户主动提交的反馈 |
| POST /admin/login、GET /admin/session、POST /admin/logout | 管理员登录、检查会话、退出当前浏览器会话 |
| GET /admin/operations?days=7 或 30 | 汇总、每日趋势、功能计数、用户和反馈 |
| GET /admin/operations/users/{id}?days=7 或 30 | 单个账号的功能计数和最近活动 |
| POST /admin/users/{id}、/admin/feedback/{id} | 启停用户，保存反馈状态与处理说明 |
| GET /admin/data | 兼容已存在的管理客户端 |

管理员在登录页输入账号密码，后续管理请求通过会话 Cookie 验证身份。脚本调用管理接口时先向 `/admin/login` 提交 JSON 字段 `username`、`password`，随后的请求携带登录响应签发的 Cookie，结束时向 `/admin/logout` 提交空 JSON 对象。App 上报继续使用账号 Bearer 会话。客户端事件按账号和事件编号去重。运行 `npm test` 可验证真实 HTTP、SQLite 旧库迁移、权限、账号隔离和统计口径。Android 功能触发与离线处理测试位于工程的 `tests/`。

### v1.0.9 运营与分发

在运营后台右上角的「账号安全」绑定基于时间的身份验证器，并单独保存一次性恢复码。「系统管理 → 操作日志」可创建负责人、客服、内容运营、分析和运维账号。客服从关联工单进入排障，负责人从用户书库按工单申请 15 分钟的摘录与下载权限。

「AI 与听书」可设置费率、填写供应商日账单、调整分组额度及服务开关。历史成本需要实际计量和当期费率。「运行与存储」展示本机快照、隔离演练时间和磁盘余量。本机保留最近三份自动快照，异地备份状态为未配置。

线上测试渠道使用原包名和签名。安装地址为 [周末读书 Android 线上版](https://api.aisunna.cn/api/app/download)，版本元数据入口为 [线上版本](https://api.aisunna.cn/api/app/version)。v1.0.8 用户通过安装地址覆盖升级，v1.0.9 可在 APP 内检查后续版本。
