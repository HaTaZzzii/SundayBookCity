# 周末读书（Android）

Android Studio 工程。包名为 `cn.aisunna.weekend`，最低系统为 Android 8.0（API 26）。阅读与写作界面随 APK 打包，本地 WebView 负责排版，Java 负责图书解析、应用私有存储与系统文件选择。建议设备使用已更新的 Android System WebView。

## 安装体验

安装测试 APK 后，打开「周末读书」并注册本机账号。请记下注册时一次展示的恢复码。书架提供《山窗来信》作为试读样书。

- **阅读**　在书架右上角点「＋」选择 TXT 或文字类 EPUB，核对书名、作者和目录后确认导入。在正文左滑读下一屏，右滑回上一屏，也可以用页面按钮。阅读器保留目录跳转、书签、正文搜索、字号、行距和底色设置。
- **写作**　从「写作」新建作品时可选择书衣颜色或从手机选取封面图片。已创建的作品可在作品目录点「编辑封面」更换。章节输入时自动保存，读者预览支持滑动翻页。移除的作品或章节可在回收站恢复。
- **编辑章节**　点章节名即可编辑标题和正文。右下角「排版」可调字号、行距、墨色、两字首行缩进和段落行号。按回车另起一段，长段自动折行沿用同一编号。偏好保存在当前设备的当前账号下，行号和自动缩进只在编辑时显示。
- **个人页**　在「我的」查看当前账号的藏书和作品数量，进入账号信息、本机存储、回收站、意见反馈或退出登录。
- **导出**　在作品目录或预览里选择导出 TXT，并在 Android 文件选择器中指定文件夹。更换设备前，可在「我的 → 本机存储 → 作品备份」导出 JSON，在新设备上恢复为独立副本。备份范围是创作台内的作品。
- **格式范围**　支持 UTF-8、GB18030 和 UTF-16 的 TXT（上限 16 MiB），以及无加密的文字类 EPUB（上限 48 MiB）。EPUB 按书脊顺序提取正文，并识别 EPUB 2 的 NCX 目录和 EPUB 3 的导航目录。作品封面接受 16 MiB 以内的可解码图片，在本机裁为竖版。作品 JSON 备份包含自定义封面，单次上限 32 MiB。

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
