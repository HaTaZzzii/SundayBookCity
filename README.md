# 周末读书（Android）

Android Studio 工程。包名为 `cn.aisunna.weekend`，最低系统为 Android 8.0（API 26）。阅读与写作界面随 APK 打包，本地 WebView 负责排版，Java 负责图书解析、应用私有存储与系统文件选择。建议设备使用已更新的 Android System WebView。

## 安装体验

安装测试 APK 后，打开「周末读书」并注册本机账号。请记下注册时一次展示的恢复码。书架提供《山窗来信》作为试读样书。

- **阅读**　在书架右上角选择导入 TXT 或文字类 EPUB。确认解析结果后即可离线阅读、按目录跳转、添加书签、搜索正文并调整字号、行距和底色。正文副本与阅读进度跟随当前设备上的账号。
- **写作**　从「写作」新建作品、添加章节，输入时自动保存。在作品目录中管理章节顺序，点读者预览可翻阅自己的书。移除的作品或章节可在回收站恢复。
- **导出**　在作品目录或预览里选择导出 TXT，并在 Android 文件选择器中指定文件夹。更换设备前，可在「我的 → 本机存储 → 作品备份」导出 JSON，在新设备上恢复为独立副本。备份范围是创作台内的作品。
- **格式范围**　支持 UTF-8、GB18030 和 UTF-16 的 TXT（上限 16 MiB），以及无加密的文字类 EPUB（上限 48 MiB）。EPUB 按 spine 顺序提取文字。作品 JSON 备份单次上限 32 MiB。

## 构建

在 Android Studio 打开本目录，使用其自带 JDK，安装 Android SDK Platform 36 及 Build Tools 35.0.0。命令行构建需要设置 `JAVA_HOME` 和 `ANDROID_HOME`（或用 Android Studio 生成的 local.properties 指定 SDK）。

```sh
./gradlew :app:assembleDebug
```

安装包位于 `app/build/outputs/apk/debug/app-debug.apk`。连接测试设备后运行 `./gradlew :app:installDebug` 即可安装。debug 包用于内部试用。正式分发需要使用项目持有者的发布签名。

## 运营联调版

在工程根目录运行 `./gradlew :app:assembleLocalOps`，生成的 APK 在 `app/build/outputs/apk/localOps/`。该构建可与离线版并存，配合 `server/启动本地后台.command` 和 Android USB 调试即可在一台电脑上从注册、阅读、创作走到运营后台查看数据。启动、登录和统计口径见[运营后台说明](server/README.md)。

## 账号服务与运营后台

公网测试包通过 `./gradlew :app:assembleOnlineTest` 构建，安装后显示为「周末读书·公网测试」。它连接 `https://api.aisunna.cn`，使用独立包名 `cn.aisunna.weekend.onlinetest`，可与离线版、USB 联调版并存。此构建采用本机调试签名，供安装测试。首次使用需注册线上账号。

默认构建使用本机账号，离线可注册、登录，并以恢复码找回密码。登录服务和运营后台位于 `server/`。服务使用 Node.js 与 SQLite，可管理在线账号状态、用户反馈并查看导入导出统计。在线构建通过 `-PweekendApiBase=https://你的服务域名` 连接部署的 HTTPS API。本机账号与在线账号单独保存，书籍和手稿保留在设备上。服务模式、启动命令与账号配置见 [后台运行说明](server/README.md)。

## 验证

```sh
./gradlew :app:lintDebug :app:assembleDebug
node --test tests/*.test.cjs
cd server
npm test
```
