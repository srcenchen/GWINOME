# GWINOME

**基于 WinUI 3 设计语言的 GNOME 桌面美化学习项目。** 在 Linux 上，用居中的任务栏、开始菜单、窗口贴靠和分层动效，探索如何让不同桌面控件在操作时有一致的反馈。

> 本项目与 Microsoft Windows 无关，由开发者独立维护，未经 Microsoft 授权、赞助或背书。WinUI 3 是界面设计与交互的参考。程序使用 GNOME Shell、GJS、Rust 和 GTK 4 实现，不需要 Windows 或 WinUI 3 运行时。

[推荐用 AI 安装](#推荐用-ai-安装) · [安装与卸载](docs/INSTALL.md) · [复现参考桌面](docs/APPEARANCE.md) · [动效设计](docs/fluent-motion.md) · [AI 排错指南](docs/AI_TROUBLESHOOTING.md) · [参与贡献](CONTRIBUTING.md) · [第三方声明](THIRD_PARTY_NOTICES.md)

## 推荐用 AI 安装

目标是复现参考桌面的外观和交互。**安装分两部分。** `./install.sh --all` 安装任务栏、截图、图标、光标、GTK 样式、桌面图标和拼音输入法。设置首页、Qt 标题栏、应用动效等需要 AI 按目标机版本另行构建、部署和验证。字体、壁纸和显示缩放也会影响最终效果，见[参考值与验收表](docs/APPEARANCE.md)。

在目标桌面账号中打开能操作终端的 AI 助手，复制下面的提示词。通过 SSH 安装时，写明目标账号和主机，并让助手先识别正在使用的图形会话。

```text
请为目标桌面账号全选安装 https://github.com/srcenchen/GWINOME，按参考桌面复现外观与交互。
先读 AGENTS.md、docs/INSTALL.md 的 AI 全选流程和 docs/APPEARANCE.md。
使用最新 origin/main，记录提交号。已有源码先查分支、未提交改动和安装清单，不覆盖旧工作区。
核对目标账号、Wayland 会话及软件版本。检查、补依赖、安装均用 --with-gtk --with-desktop --with-fcitx，Shell 50 加 --compat-50。
保留原配置和回退办法。请自行处理依赖和冲突，不要为绕过错误减少组件或关闭版本检查。
按 docs/COMPONENTS.md 逐项适配可用的独立组件，尤其是设置主页、Qt 5/6 标题栏、应用和浏览器入口。
禁止安装 Explorer 原型，保留默认文件管理器。应用显示名不加项目名前缀。不要替我注销。
先验证安装文件，再在新登录会话按验收表实测点击、悬停、截图、窗口按钮和拼音定位。
交付时列出已实测、待重新登录、受阻和有差异的项目，附证据、备份位置和回退方法。
```

保存工作并自行注销。重新登录后，使用[继续验证提示词](docs/INSTALL.md#重新登录后让-ai-验证)。**请以新会话中的实际效果为准。** 旧会话可能继续运行缓存的代码，即使文件已经更新、扩展显示 `ACTIVE`。

## 支持哪些系统

GWINOME 默认要求 **GNOME Shell 51.x 和 Wayland**。Shell 50 的实验性兼容流程见[安装教程](docs/INSTALL.md#核对桌面版本)。先运行 `gnome-shell --version` 查看桌面版本。发行版决定用哪个包管理器，能否加载扩展取决于 Shell 版本。KDE Plasma、Cinnamon、COSMIC 等其他桌面不能直接加载本扩展。

| 发行版 | 依赖安装 | 验证情况 |
| --- | --- | --- |
| CachyOS | `pacman` | **已实测** · Shell 51.2，隔离 Wayland 会话 |
| Arch Linux、EndeavourOS、Manjaro | `pacman` | 理论兼容 |
| Debian、Ubuntu 及其衍生版 | `apt-get` | 51 理论兼容，Ubuntu 26.04.1 的 Shell 50.1 已部分验证 |
| Fedora Workstation | `dnf` | 理论兼容 |
| openSUSE Tumbleweed | `zypper` | 理论兼容 |

实测覆盖构建、安装、扩展启停、任务栏设置和卸载。Ubuntu 50.1 的范围见安装教程，其他发行版只验证了识别与安装命令的生成，欢迎反馈实机结果。原子化系统或其他发行版请先[手动准备依赖](docs/INSTALL.md#手动准备依赖)。

## 手动安装（备选）

在 GNOME 桌面中用普通用户运行。首次安装需要 Bash、Python 3.10+ 和网络。脚本先检查环境，缺包时会显示对应命令，只有包管理器会请求 `sudo` 权限。**请勿运行 `sudo ./install.sh`。** 下例是 Shell 51 的基础安装。完整复现请按[AI 全选安装流程](docs/INSTALL.md#ai-全选安装流程)执行。

```bash
git clone https://github.com/srcenchen/GWINOME.git
cd GWINOME
./install.sh
```

可先运行 `./install.sh --check` 只检查环境，或用 `./install.sh --print-deps` 预览完整包列表。需要分别安装系统依赖和构建项目时，依次运行 `./install.sh --deps-only` 和 `./install.sh --skip-deps`。各发行版的手动命令和离线流程见[安装教程](docs/INSTALL.md)。

保存工作，注销并重新登录。如果正在使用 Dash to Panel，先停用它。然后打开终端启用本项目。

```bash
gnome-extensions enable taskbar-start@local
gnome-extensions info taskbar-start@local
```

看到屏幕底部的任务栏后，按 **Super** 打开开始菜单。右键任务栏空白处，选择「任务栏设置」即可调整对齐、自动隐藏、时钟和多屏显示。Super 通常是键盘上的 Win 键。

## 可以试试

| 操作 | 效果 |
| --- | --- |
| 按 Super，输入应用名 | 搜索本机应用和文件，管理固定项目与文件夹 |
| 悬停在已打开的应用上 | 查看窗口缩略图，选择同一应用的不同窗口 |
| 按 Super + Z | 为当前窗口选择贴靠布局 |
| 点击右下角的网络或音量图标 | 展开快捷设置，切换设备或调整音量 |
| 按 Super + Shift + S 或 Ctrl + Alt + A | 框选截图，按 T 添加或编辑文字，也可使用画笔、箭头和马赛克。[查看标注快捷键](docs/snip-tools.md) |
| 按 Ctrl + Shift + Esc | 打开任务管理器，查看进程和性能 |

快捷键可能被其他扩展或现有系统设置占用。项目有部分功能依赖 GNOME Shell 内部接口，其他主版本暂未适配。

## 安装范围

**AI 全选需逐项处理下表。** 手动运行 `./install.sh` 时，首次安装只包含基础组件，可自行追加参数。

| 组件 | AI 安装时的处理方式 |
| --- | --- |
| 基础组件 | 安装任务栏扩展、Rust 辅助程序和「运行」「任务栏设置」「任务管理器」「截图工具」四个应用入口 |
| 图标、光标和外观 | `./install.sh --all` 和三项全选均包含 Win11、Mac-Static、adw-gtk3 和右侧窗口按钮，亦可单选 `--with-themes` |
| GTK 3/4 样式 | 使用 `--with-gtk` 安装窗口按钮、输入框和控件样式 |
| 桌面图标 | 使用 `--with-desktop` 安装 DING、右键菜单和新建文件功能 |
| 输入法 | 使用 `--with-fcitx` 安装 Kimpanel、候选框定位和表情模块，合并拼音、翻页和皮肤预设 |
| [独立实验](docs/COMPONENTS.md#独立实验) | 由 AI 单独处理设置首页、计算器、应用内动效等项目。Explorer 原型不可用，禁止安装 |

独立实验需要匹配的上游源码或应用版本，实际可用范围因机器而异。AI 会记录未能安装的项目和原因。安装脚本会保护已有同名文件，不会替换系统应用、修改默认文件管理器、重写浏览器配置或安装 Windows 字体和壁纸。

## 停用和卸载

只想切回 GNOME 时，执行第一条命令即可停用任务栏。移除脚本安装的文件时，再执行第二条。AI 全选安装后，请先按[卸载步骤](docs/INSTALL.md#卸载)停用 DING 和 Kimpanel，并让助手按安装记录撤销单独部署的实验组件。

```bash
gnome-extensions disable taskbar-start@local
./install.sh --uninstall
```

## 许可

本项目原创代码默认采用 **[GNU GPL 第 3 版](LICENSE)（GPL-3.0-only）**。分发受该许可约束的修改版时，须继续按 GPLv3 授权整个受覆盖作品，提供相应源码，不得闭源再分发。允许商业使用，私人修改无需公开。

独立组件、第三方素材与商标保留各自的权利和许可。设置首页实验包含 8 枚来自 Microsoft 支持页面的 PNG 图标。项目 GPL 许可不覆盖它们，公开再分发授权尚未确认。详见[第三方声明](THIRD_PARTY_NOTICES.md)。
