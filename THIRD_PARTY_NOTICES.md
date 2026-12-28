# 第三方声明与许可范围

GWINOME 是基于 WinUI 3 设计语言的独立学习项目，与 Microsoft Windows 无关。Microsoft、Windows、WinUI 等名称及相关商标归各自权利人所有，文中仅用于说明设计参考和来源。本项目未获 Microsoft 赞助、认证或背书。

## 项目代码

没有单独声明的原创代码和文档使用 [GNU GPL 第 3 版](LICENSE)（SPDX 标识 `GPL-3.0-only`）。分发修改版需注明变更与日期、保留版权和许可声明，并依 GPLv3 第 5、6 条履行授权和相应源码提供义务。独立分发的其他组件按其自身许可处理。完整条款以[许可证原文](LICENSE)为准。

## 设置首页的 8 枚图标

[设置首页的图标目录](src/experiments/settings-home/icons/)中以下 PNG 来自 [Microsoft 支持页面](https://support.microsoft.com/en-us/windows/experience/exploring-windows-settings)。权利归 Microsoft 所有，**不属于本项目 GPL 授权范围**。项目保留原始文件及其加载逻辑，目前没有确认这些文件可公开再分发的授权材料。使用或再分发这些图标前请核实相应权利。默认安装和三个选装项均不部署该实验组件。

- `home.png`、`network-internet.png`、`personalization.png`、`apps.png`
- `accounts.png`、`time-language.png`、`accessibility.png`、`security-privacy.png`

参见[设置首页的来源记录](src/experiments/settings-home/SOURCES.md)。下表中 Fluent 图标和表情的 MIT 许可分别适用各自素材。

## 上游项目与素材

| 组件 | 来源及本地变更 | 适用声明 |
| --- | --- | --- |
| 桌面图标 | [Desktop Icons NG](https://gitlab.com/rastersoft/desktop-icons-ng) 107，适配右键菜单、新建文件与桌面交互 | [DING 许可](src/extensions/ding/COPYING)，GPL-3.0-only。保留文件头和译者信息 |
| 候选面板 | [Kimpanel](https://github.com/wengxt/gnome-shell-extension-kimpanel) 94，改动定位、候选样式和开始菜单输入 | 独立扩展，沿用上游 [GPL 第 2 版](src/extensions/kimpanel/COPYING) |
| 指示器 | [AppIndicator](https://github.com/ubuntu/gnome-shell-extension-appindicator) 的 [indicatorStatusIcon.js](src/extensions/indicator/indicatorStatusIcon.js) 适配，未包含整套扩展 | [GPL 第 2 版](src/extensions/indicator/COPYING)或更新版本，按源文件声明 |
| 任务栏图形 | [Microsoft Fluent System Icons](https://github.com/microsoft/fluentui-system-icons) 的相关图形 | [MIT](src/extensions/taskbar/Fluent-System-Icons-LICENSE) |
| 表情与符号 | [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji)，通过 [Iconify 数据包 1.2.6](https://www.npmjs.com/package/@iconify-json/fluent-emoji-flat/v/1.2.6) 获取，结合 IBus 字典和 ICU 转写生成索引与运行资源 | [MIT](src/assets/emoji/LICENSE-fluent) 和 [Unicode License v3](src/assets/emoji/LICENSE-unicode) |
| 文件管理器图标 | [ExplorerQt](https://github.com/Grekto-dev/ExplorerQt) 的独立重绘图标，版本 `ea4b61c38d75e6b8a1c08430092f3587d967f56f` | [作者](src/experiments/explorer/icons/AUTHORS)、[许可](src/experiments/explorer/icons/LICENSE)、[来源记录](src/experiments/explorer/icons/provenance.json)，按[上游说明](src/experiments/explorer/icons/README.md)为 GPL-2.0-or-later |
| 计算器引擎 | 独立实验使用 [Microsoft Calculator](https://github.com/microsoft/calculator/tree/e6b8a4e94b5a3e8c29d82372366b72fbf4bfdb5c) 的 CalcManager，构建时另备源码 | [引擎 MIT 许可](src/experiments/calculator/LICENSE)和[第三方声明](src/experiments/calculator/NOTICE.txt)，本地前端与适配器按 GPL-2.0-or-later |

DING 与 Kimpanel 的翻译目录包含从相应版本的消息目录还原的 PO 文件。安装时通过 gettext 重新编译。上述扩展沿用原 UUID，修改版由本项目维护。有关桌面菜单、候选定位和状态图标的本地修改整理于 2026-12-28。

## 独立模块和设计参考

- 任务管理器、文件管理器、浏览器进度模块、计算器前端、设置适配和 GTK 3 模块保留现有 GPL-2.0-or-later 声明。部分 GTK 4、标签页、Qt 适配文件按文件头使用 GPL-3.0-or-later。具体以对应的 Cargo 清单、SPDX 标识和上游条款为准。
- [动效说明](docs/fluent-motion.md)记录了 WinUI 3 和 FluentDE 的布局、时间与曲线参考。仓库包含移植的布局逻辑和动效参数，未附带 FluentDE 完整工程。发布前请确认相关移植代码的授权来源。
- GNOME Shell、Mutter、GTK、Qt、Fcitx 和 Rust 依赖各自遵循上游许可。外部应用的补丁以指定上游版本为基础，分发组合构建产物时请同时检查依赖和对应源码。仓库不附带 Windows 系统字体、壁纸或个人使用授权的光标包。
