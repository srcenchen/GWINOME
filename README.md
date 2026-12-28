# GWINOME

**基于 WinUI 3 设计语言的 GNOME 桌面美化学习项目。** 在 Linux 上，用居中的任务栏、开始菜单、窗口贴靠和分层动效，探索如何让不同桌面控件在操作时有一致的反馈。

> 本项目与 Microsoft Windows 无关，由开发者独立维护，未经 Microsoft 授权、赞助或背书。WinUI 3 是界面设计与交互的参考。程序使用 GNOME Shell、GJS、Rust 和 GTK 4 实现，不需要 Windows 或 WinUI 3 运行时。

[推荐用 AI 安装](#推荐用-ai-安装) · [安装与卸载](docs/INSTALL.md) · [动效设计](docs/fluent-motion.md) · [AI 排错指南](docs/AI_TROUBLESHOOTING.md) · [参与贡献](CONTRIBUTING.md) · [第三方声明](THIRD_PARTY_NOTICES.md)

## 推荐用 AI 安装

在准备使用 GWINOME 的 Linux 桌面上，打开能操作本机终端的 AI 助手（如 Codex），复制下面这段话。助手可以根据你的发行版检查依赖，识别已有主题和扩展冲突，再调用仓库的安装脚本。

```text
请帮我在当前桌面账号安装 GWINOME 的默认组件。
仓库地址是 https://github.com/srcenchen/GWINOME
请先阅读 docs/INSTALL.md，检查发行版、GNOME Shell 51.x 和 Wayland 会话。
运行 ./install.sh --check，说明缺少的依赖和可能冲突的扩展。
环境兼容时用普通用户运行 ./install.sh。需要 sudo 时让我在本机终端确认。
不要覆盖已有配置、强制停用扩展或替我注销。安装后告诉我如何启用、验证和卸载。
```

需要桌面图标或输入法集成时，在提示词末尾写明所需的[选装组件](#安装范围)。安装完成后，保存工作并自行注销，重新登录后[继续启用和验证](docs/INSTALL.md#启用与验证)。

## 支持哪些系统

GWINOME 需要 **GNOME Shell 51.x 和 Wayland**。先运行 `gnome-shell --version` 查看桌面版本。发行版决定用哪个包管理器，能否加载扩展取决于 Shell 版本。KDE Plasma、Cinnamon、COSMIC 等其他桌面不能直接加载本扩展。

| 发行版 | 依赖安装 | 验证情况 |
| --- | --- | --- |
| CachyOS | `pacman` | **已实测** · Shell 51.2，隔离 Wayland 会话 |
| Arch Linux、EndeavourOS、Manjaro | `pacman` | 理论兼容 |
| Debian、Ubuntu 及其衍生版 | `apt-get` | 理论兼容，需已提供 GNOME 51 的版本 |
| Fedora Workstation | `dnf` | 理论兼容 |
| openSUSE Tumbleweed | `zypper` | 理论兼容 |

实测覆盖构建、安装、扩展启停、任务栏设置和卸载。其余发行版只验证了识别与安装命令的生成，欢迎反馈实机结果。原子化系统或其他发行版请先[手动准备依赖](docs/INSTALL.md#手动准备依赖)。

## 手动安装（备选）

在 GNOME 桌面中用普通用户运行。首次安装需要 Bash、Python 3.10+ 和网络。脚本先检查环境，缺包时会显示对应命令，只有包管理器会请求 `sudo` 权限。**请勿运行 `sudo ./install.sh`。**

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
| 按 Super + Shift + S | 框选截图，移动选区，用画笔、箭头或马赛克标记，按 Esc 取消 |
| 按 Ctrl + Shift + Esc | 打开任务管理器，查看进程和性能 |

快捷键可能被其他扩展或现有系统设置占用。项目有部分功能依赖 GNOME Shell 内部接口，其他主版本暂未适配。

## 安装范围

默认安装任务栏扩展、Rust 辅助程序，以及「运行」「任务栏设置」「任务管理器」「截图工具」四个应用入口。不会替换系统应用、修改默认文件管理器、重写浏览器配置，或安装 Windows 字体和壁纸。

需要更完整的外观时，可以在安装命令后组合以下选项。已有同名文件受保护，冲突时脚本会列出路径并停止。

| 选项 | 额外组件 |
| --- | --- |
| `--with-gtk` | GTK 3 和 GTK 4 的窗口按钮、输入框与控件样式 |
| `--with-desktop` | 基于 DING 的桌面图标、右键菜单与新建文件功能 |
| `--with-fcitx` | Kimpanel 候选面板和 Fcitx 5 表情输入模块 |

设置首页、计算器、文件管理器和部分应用内动效属于独立实验，未纳入默认安装。详见[源码导览](docs/COMPONENTS.md)。

## 停用和卸载

只想切回 GNOME 时，执行第一条命令即可停用任务栏。彻底移除脚本安装的文件时，再执行第二条。如果安装了可选扩展，请先按[卸载步骤](docs/INSTALL.md#卸载)将它们停用。

```bash
gnome-extensions disable taskbar-start@local
./install.sh --uninstall
```

## 许可

本项目原创代码默认采用 **[GNU GPL 第 3 版](LICENSE)（GPL-3.0-only）**。分发受该许可约束的修改版时，须继续按 GPLv3 授权整个受覆盖作品，提供相应源码，不得闭源再分发。允许商业使用，私人修改无需公开。

独立组件、第三方素材与商标保留各自的权利和许可。设置首页实验包含 8 枚来自 Microsoft 支持页面的 PNG 图标。项目 GPL 许可不覆盖它们，公开再分发授权尚未确认。详见[第三方声明](THIRD_PARTY_NOTICES.md)。
