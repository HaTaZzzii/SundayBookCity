# 周末读书 1.1 设计与内容

## 产品取舍

参考[微信读书](https://apps.apple.com/cn/app/id952059546)的笔记和听读体验、[Apple 图书](https://support.apple.com/zh-cn/guide/iphone/iph6013e96f4/27/ios/27)的每日目标、[Bookology](https://apps.apple.com/cn/app/id6747273681)的书单与阅读日历。针对已有的个人书库与作者工作台，优先补齐「选书、阅读、记录、再创作」这一路径，让本地功能断网可用。保留读者导入的原封面。运营只能在选读中编排纯文本内容，客户端自行决定可跳转的目的地。

## 翻页之帆

<img src="../brand/mark.svg" alt="周末读书新版图标" width="152">

对照[微信读书](https://apps.apple.com/cn/app/id952059546)和 [Google Play 图书](https://play.google.com/store/apps/details?id=com.google.android.apps.books)在商店列表里的缩略图，采用[Apple 图标设计指南](https://developer.apple.com/design/human-interface-guidelines/app-icons/)强调的简洁轮廓。试排后选择一张向右翻起的薄荷绿书页，远看像海帆。白色书脊中央留出蓝色间隙，左上角的日光让图标在单色模式下仍有辨识点。图形由原创矢量路径绘制，未采用其他产品的图形素材。

- [图标母版](../brand/mark.svg)采用 100 × 100 坐标，主色从 #416BFF 过渡到 #2030C0，配合 #61EDCF、#FFD181 和白色。圆角版用于官网，方形版交给头像和后台容器裁切。
- [Android 前景](../app/src/main/res/drawable/launcher_logo.xml)使用相同路径。按 [Android 自适应图标规范](https://developer.android.com/develop/ui/compose/system/icon_design_adaptive)将主要轮廓放入 108 dp 图层中心的 66 dp 安全区，单色图标共用前景透明度。加载动画使用同一组路径，遵循系统减少动态效果偏好。
- 修改图形时需同步启动图标、AI 加载图案、APP 与后台的方形 PNG 和网站圆角 PNG。运行 `node --test tests/brand.test.cjs` 检查路径和引用。用户上传的头像与书封保持原样。

## 布局与风格

用深靛墨 #14213D、钴蓝 #365BEB、薄荷 #56E0BD、冷白 #F5F7FC、正文白 #FFFFFF 和灰蓝 #576783。系统无衬线承载导航和正文工具，书名优先用宋体。标题 26–28，分区 18–20，正文 15–17，说明 12–14。使用 4 像素间距单位和 16–24 像素边距。图书保留纸本质感，运营侧用同一蓝色区分当前任务，密集信息左对齐。

    书架               搜索   导入        选读                  日期
    ┌ 书名             海上弯月 ┐         故事封面  短篇与试读
    │ 进度    继续阅读    听书  │         选读内容与行动入口
    └───────────────────────────┘         阅读挑战与写作灵感
    目标与日志     摘录    书单    云端
    藏书  筛选      排序   视图  管理
    封面       封面        封面
    书架     选读    写作    好友     我的

通用玻璃面板会削弱封面层次，改用单幅海湾插图承载续读入口，航行意象贯穿启动页、选读与官网。其余位置留给文字、封面和真实数据。阅读器使用独立纸张主题，阅读手势优先，长任务保留取消和错误恢复路径。

## 插画来源

由内置 imagegen 生成，发布用 JPEG 在 [客户端](../app/src/main/assets/moonsea.jpg) 和 [官网](../website/assets/moonsea.jpg)。生成提示词如下。

> Wide panoramic 2.15:1 illustration for a Chinese literary reading app. Full-bleed artwork only, NO text, typography, interface, borders, books, mockups or logos. Silkscreen travel poster with fine tactile grain. Poetic magical realism of the sea just after sunset. Richly saturated ultramarine, deep indigo, periwinkle and luminous mint turquoise, with peach light. The entire left 45% is a quiet gently textured deep dark indigo sky at top and shadowed deep indigo cliff in foreground fading into sea at bottom, clean dark negative space to support separate white type later. Keep the right half stunning: crescent moon and pinprick stars over ribbons of lavender clouds, layered blue headlands receding into mist, a SMALL white sailboat with a warm coral triangular sail floating on sparkling jade water in the lower-right near x=76% y=74%, a few seabirds, shimmering serpentine path of moonlight on water, delicate silhouette of a crooked pine tree framing extreme right edge. Sophisticated flat gouache cut paper shapes, crisp, expressive, beautifully balanced serene depth. Horizon just below center. No people. Important: keep left half DARK, all main detail on right.
