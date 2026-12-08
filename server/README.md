# 周末读书运营后台

后台包含运营概览、功能使用、用户管理、反馈处理、导入导出异常。概览、功能和用户详情可切换近 7 天或近 30 天。反馈处理覆盖全部工单。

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

## 运营数据的含义

- **活跃用户**指时段内至少有一次可归属操作的去重账号。**功能使用率**是使用该功能的去重人数除以同时段活跃人数。前后台重绘不会增加一次功能使用。
- **每日趋势**按北京时间自然日展示。新客户端的功能使用按操作发生时间计算。登录、注册、反馈、导入导出结果采用服务端记录时间。注册和反馈可从历史数据库还原；新版接入前未采集的操作无法补造。
- **8 组功能**覆盖账号与应用打开、书架、导入、阅读、创作、导出、备份与存储、反馈。进入「功能使用」可逐项查看计数、人数和趋势。编辑章节按一次编辑会话内首次成功保存计；每次按键不会重复计数。
- **导入导出异常**按任务结果计算。按任务类型筛选后可查看最近 100 条失败记录的时间、原因与关联账号，并打开用户详情。取消选择文件不算失败。旧版本缺少用户标识的历史任务仍计入总次数和失败次数，单独标记为归属未知。
- **用户详情**显示周期内的功能使用及最近 100 条活动。运营人员可以启停用户、查看用户主动提交的反馈和记录处理结果。停用账号会撤销在线会话；断网设备在下次联网验证时获知状态。
- 使用统计记录预定义动作、时间和错误类别。短时断网时按账号排队，重新联网后去重补报。使用统计最多保留最近 2,000 条待报事件，最长 31 天。
- **用户书库**　管理员可按账号、来源、书名或作者查书，查看正文摘录并下载原件。联网账号的作品自动保存，可编辑数据保存在 SQLite 的 `cloud_drafts`。管理员可以下载含章节和自定义封面的 EPUB，用户可以在新设备登录后继续编辑。导入的书在开启书库同步后上传。旧版仅存正文的导入书会先作为 TXT 归档，重新选择原件后更新。主动分享书架书或作品也会归档该书。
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

### 配置服务器的发布入口

从工程根目录在管理员 Mac 上执行 `bash server/deploy/authorize-publisher.sh`，给 `weekend-deploy` 配置专用公钥。仓库的 Actions Secret `WEEKEND_DEPLOY_KEY` 保存对应私钥。随后执行 `bash server/deploy/install-publisher.sh` 安装受限入口。脚本用发布密钥执行只读的 `status`，成功时显示当前线上版本。

实际发布时，接收器校验文件和摘要，在切换版本前将 SQLite 一致性快照保存到 `/var/backups/weekend-reader/`。切换后会重启后台并检查登录页和 API。若新版本启动失败，接收器切回原程序并重新检查。数据库恢复是单独的运维操作，涉及表结构的改动仍需确认与旧版的兼容性。

### 从 GitHub Actions 发布后台

日常推送到 `main` 会运行自动测试。准备上线时，打开仓库的 **Actions → 发布周末读书后台 → Run workflow**，选择 `main` 并确认运行。该工作流先测试本次选定的提交，通过后才上传同一提交中的后台程序。Android 安装包单独发布。

在「发布到生产服务器」的日志中，`发布成功` 后面的提交编号就是线上版本。重复运行同一提交时，服务器会检查当前版本的健康状态。若看到 `已恢复后台版本`，请按日志中的提交编号核对回退结果，修复导致失败的问题后再发布。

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
| POST /api/account/delete | 校验当前账号和密码，注销账号并清理其数据 |
| GET /api/drafts | 列出当前账号的可编辑书稿及版本 |
| GET 或 POST /api/drafts/{id} | 恢复书稿或按上次确认的版本保存修改 |
| GET /api/social/search、/api/social/friends，POST /api/social/requests | 按完整账号搜索、查看好友和申请、发起申请 |
| POST /api/social/requests/{id}/accept 或 decline | 接受、拒绝好友申请 |
| GET 或 POST /api/social/chats/{userId}/messages | 分页读取对话，发送文本和资源 |
| POST /api/resources、GET /api/resources/{id}/download | 上传与鉴权下载书籍或文件 |
| GET /admin/books、/admin/books/{id}/download | 按账号和来源查询归档书籍、下载阅读副本 |
| POST /api/usage | 接收经过白名单验证的客户端动作，字段为 event、action、at |
| POST /api/metrics、/api/feedback | 接收导入导出结果与用户主动提交的反馈 |
| POST /admin/login、GET /admin/session、POST /admin/logout | 管理员登录、检查会话、退出当前浏览器会话 |
| GET /admin/operations?days=7 或 30 | 汇总、每日趋势、功能计数、用户和反馈 |
| GET /admin/operations/users/{id}?days=7 或 30 | 单个账号的功能计数和最近活动 |
| POST /admin/users/{id}、/admin/feedback/{id} | 启停用户，保存反馈状态与处理说明 |
| GET /admin/data | 兼容已存在的管理客户端 |

管理员在登录页输入账号密码，后续管理请求通过会话 Cookie 验证身份。脚本调用管理接口时先向 `/admin/login` 提交 JSON 字段 `username`、`password`，随后的请求携带登录响应签发的 Cookie，结束时向 `/admin/logout` 提交空 JSON 对象。App 上报继续使用账号 Bearer 会话。客户端事件按账号和事件编号去重。运行 `npm test` 可验证真实 HTTP、SQLite 旧库迁移、权限、账号隔离和统计口径。Android 功能触发与离线处理测试位于工程的 `tests/`。
