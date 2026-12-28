# 安装 GWINOME

GWINOME 是基于 WinUI 3 设计语言的 GNOME 桌面美化学习项目，与 Microsoft Windows 无关。以下步骤在 Linux 桌面上操作。

## 推荐用 AI 安装

在目标桌面账号下打开能访问本机终端的 AI 助手，复制 [README 中的安装提示词](../README.md#推荐用-ai-安装)。**所有组件默认全选**，无需自己拼接参数或逐个确认。已有源码时可以直接让助手在仓库目录里操作。

### AI 全选安装流程

按顺序完成下面五步。**脚本全选只覆盖[脚本组件](#选装组件)。** 要复现参考桌面，还要安装匹配本机的独立组件，并在新会话中验证。用户指定分支、提交或安装范围时以其要求为准。仅升级已有安装见[文件位置与升级](#文件位置与升级)。

#### 1. 找准目标账号和图形会话

在目标机用桌面账号运行。记录发行版、Shell 和控制中心各自的版本、显示器缩放、已启用的扩展和原有输入法。以下示例使用 Bash。

```bash
id -un
grep -E '^(ID|VERSION_ID)=' /etc/os-release
gnome-shell --version
/usr/bin/gnome-control-center --version
loginctl list-sessions
```

SSH 终端的 `XDG_SESSION_TYPE` 可能是 `tty` 或空值。用 `loginctl show-session 会话号 -p Name -p Type -p Class -p Active -p Remote` 找到目标用户本地正在使用的 Wayland 会话。确认账号一致后，在使用 systemd 用户总线的系统上可按下面的方法连接。自定义 XDG 路径须与桌面一致。

```bash
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
test -S "$XDG_RUNTIME_DIR/bus" && export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
gnome-extensions list --enabled
systemctl --user show-environment | grep -E '^(WAYLAND_DISPLAY|XDG_(CONFIG|DATA|STATE)_HOME)='
```

用 `xdg-user-dir DESKTOP` 核对桌面目录是否存在。按目标语言和 XDG 配置处理，不能假定目录一定叫 Desktop。若用户已禁用桌面目录，不要擅自把主目录作为桌面。

连接不上或存在多个图形会话时，先核实目标。不要硬编码 UID、显示器编号或 `wayland-0`，不要把 SSH 终端设成 Wayland 就当桌面已就绪。无图形会话时可先构建和隔离测试，暂缓依赖真实会话的操作。

#### 2. 确认要安装的代码，备份旧状态

首次安装按[获取源码](#手动获取源码并安装)克隆仓库，先不要运行基础安装。已有 Git 工作区时，在源码根目录核对以下内容。

```bash
git remote get-url origin
git status --short --branch
git fetch origin main
git log -1 --oneline HEAD
git log -1 --oneline origin/main
git worktree list
```

- 默认使用官方仓库最新的 `origin/main`。工作区干净且位于未分叉的 `main` 时可执行 `git merge --ff-only origin/main`。存在本地改动、旧适配补丁或其他开发分支时，选一个未占用的目录，例如 `git worktree add --detach ../GWINOME-install origin/main`，进入新目录再构建。保留旧目录，核对仍需移植的修改，不用强制重置或覆盖旧源码。
- 记录实际构建目录和 `git rev-parse HEAD`。若目标是复现尚未合并的参考机版本，要取得对应提交或完整源码。归档安装记录来源和摘要。不能仅凭目录名、扩展版本号或另一个分支的提交时间判断版本。
- 按[路径表](#文件位置与升级)检查旧清单、软链接和同名文件。把会修改的原件、链接、入口、相关偏好原值和启用状态备份到仓库外的用户私有目录。记录原本不存在的项目。禁止清空 GTK、浏览器、输入法或扩展目录。未解决的冲突要列出，不能改清单摘要或偷偷省掉选项。

#### 3. 安装全部脚本组件

在同一个 Bash 终端内复用参数。以下命令仅在检测到 Shell 50 时追加兼容参数。其他不支持的主版本由安装脚本拦截，见[版本范围](#核对桌面版本)。

```bash
opts=(--with-gtk --with-desktop --with-fcitx)
if [[ $(LC_ALL=C gnome-shell --version) =~ [[:space:]]50(\.|$) ]]; then
    opts+=(--compat-50)
fi
./install.sh --check "${opts[@]}"
```

`--check` 不会安装依赖，也不会验证所有目标路径是否冲突。仅缺依赖时，先执行下面两条命令，复查通过后再安装。需要提权时由用户在目标机的包管理器提示中确认。整个安装脚本、构建和卸载均用普通用户运行。

```bash
./install.sh --deps-only "${opts[@]}"
./install.sh --check "${opts[@]}"
```

```bash
./install.sh --skip-deps "${opts[@]}"
./install.sh --verify-appearance
```

依赖已齐可跳过补包。离线时将 `--skip-deps` 换成 `--offline`，提前缓存两个 Rust 工程的依赖。`--verify-appearance` 不带组件参数。逐行查看输出中的参考值差异，不能只看退出码。若遇到错误，按[排错指南](AI_TROUBLESHOOTING.md)解决后保留原参数重试。

#### 4. 核对部署文件并完成独立适配

在**刚刚构建的目录**里对照安装文件。下例抽查容易被旧副本覆盖的 JS 和本次编译的辅助程序。`cmp` 成功时没有输出。安装副本的 metadata 和编译后的 schema 可因兼容模式及全选预设与源码不同。

```bash
(
    set -eu
    ext="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/taskbar-start@local"
    for file in extension.js ui/material.js windows/windowCorners.js radio/source.js capture/snip.js; do
        cmp "src/extensions/taskbar/$file" "$ext/$file"
    done
    cmp "${CARGO_TARGET_DIR:-$PWD/target}/release/winbar" "$ext/winbar"
    test -s "$ext/schemas/gschemas.compiled"
)
```

按[独立实验清单](COMPONENTS.md#独立实验)逐项实施[适配步骤](APPEARANCE.md#独立组件由-ai-逐项适配)。优先核对设置主页、Qt 5/6 标题栏、应用及浏览器入口。先在隔离环境验证，再部署到用户目录并检查实际启动路径。保留系统原版、应用 ID 和默认文件管理器。**Explorer 原型不可用，禁止安装。** 不使用已移除的 Dolphin 集成或旧部署脚本。

每个独立组件记录版本、入口、依赖、目标文件、备份和撤销办法。无法匹配时说明具体阻碍，继续其他项目。不要把编译目录、临时路径、私有工具链的 PATH 或 LD_LIBRARY_PATH 写到全局登录环境。

#### 5. 重新登录并验收

先说明哪些文件已写入、哪些只做了隔离测试。保存工作后由用户自行注销并重新登录。**锁屏、重新打开终端、单独重启 winbar 或反复开关扩展均无法保证刷新已缓存的 JS 模块。** 不要强杀 Shell、强制注销或重启电脑。暂时不能注销时，明确标记待验证项和临时降级设置，留下恢复步骤。

在新会话中[启用并验证](#启用与验证)，逐项执行[参考桌面验收表](APPEARANCE.md#逐项验收)，填写[交付记录](APPEARANCE.md#交付和回退)。SSH 连接若跨越注销，重新核对图形会话与总线。

### 重新登录后让 AI 验证

重新登录后，把下面这段话发给助手。

```text
我已重新登录，请继续上次的 GWINOME 全选安装验收。
先核对目标会话、上次构建目录、提交号、安装清单和独立组件记录，确认实际加载的是新版。
按 docs/INSTALL.md 启用本次安装的扩展，执行 ./install.sh --verify-appearance 并解释差异。
逐行执行 docs/APPEARANCE.md 的验收表。实测开始按钮、控制中心小箭头、单个网络、三处模糊和悬停残影。
分别测试两个截图快捷键与应用入口，检查拼音候选、GTK 和 Qt 标题栏、设置主页和现有浏览器入口。
如果出现问题，请自行排查、针对目标版本适配并复测。不要把降级、预览窗口或只有 ACTIVE 当作通过。
列出实机通过、仅隔离验证、待验证、受阻和与参考机有差异的项目，附证据及回退办法。
```

## 核对桌面版本

在准备使用主题的账号中打开终端，先核对以下两项。

```bash
gnome-shell --version
echo "$XDG_SESSION_TYPE"
```

默认要求 **GNOME Shell 51.x** 和 **wayland**。Shell 50 可用 `./install.sh --check --all --compat-50` 和 `./install.sh --all --compat-50`，升级也要带兼容参数。该开关仅对 50 放宽检查，并在安装副本中生成相应版本声明。49 及更早版本尚未适配。不要混用不同发行版的软件源、关闭版本检查或硬改 `metadata.json`。脚本不负责安装整套桌面或切换会话。

| 发行版 | 包管理器 | 验证范围 |
| --- | --- | --- |
| CachyOS | pacman | **已实测**，GNOME Shell 51.2 隔离 Wayland 会话。已验证默认与全选安装、重复安装、主扩展启停、DING 与 Kimpanel 加载、设置窗口、冲突保护和卸载 |
| Arch Linux、Manjaro、EndeavourOS | pacman | 理论兼容 |
| Ubuntu 26.04.1，Shell 50.1，Wayland | apt-get | 部分验证。已执行用户级升级，隔离会话测过点击开始、控制中心单网络布局、三处模糊、窗口圆角、GTK 3/4 与 Qt 5/6 标题栏、截图快捷键和标注、设置主页 50.3。尚未完成登录后全流程与卸载验证 |
| Debian、Ubuntu，包括使用 GNOME 51 的衍生版 | apt-get | 理论兼容 |
| Fedora Workstation | dnf | 理论兼容 |
| openSUSE Tumbleweed | zypper | 理论兼容 |

“理论兼容”指已配置包名并用模拟环境测试识别和命令生成，尚未在该发行版上实际安装和运行。CachyOS 实测使用已有依赖，未执行干净系统上的包管理器交易。网络、蓝牙、录屏和输入法仍受本机服务及硬件影响。

## 手动获取源码并安装

有 Git 时可直接克隆。也可下载并解压完整源码，在包含 `install.sh`、`src/`、`LICENSE` 的目录中执行最后一行。解压丢失执行位时用 `bash install.sh`。

```bash
git clone https://github.com/srcenchen/GWINOME.git
cd GWINOME
./install.sh
```

运行脚本需要 Bash 和 Python 3.10+。缺少 Python 或 Git 时，只执行本机对应的一行。

```bash
sudo pacman -S --needed python git    # Arch 系
sudo apt-get install python3 git      # Debian / Ubuntu
sudo dnf install python3 git          # Fedora Workstation
sudo zypper install python3 git       # openSUSE Tumbleweed
```

脚本读取 `os-release` 中的 `ID` 和 `ID_LIKE`，先核对目标文件和 Shell 主版本，再检查命令、开发库与 GJS 类型库。缺少依赖时会打印安装命令，只对这一步使用 `sudo`，保留包管理器的确认提示。请核对软件包和变更后再确认。安装后重新检查，仍不满足就停止。整个脚本、编译和卸载均以普通用户运行。

| 命令 | 用途 |
| --- | --- |
| `./install.sh --print-deps` | 只显示当前系统和所选组件的完整包命令，包含已经满足的依赖 |
| `./install.sh --check` | 只检查依赖、版本、资源与 schema。缺依赖时返回非零，并尽可能列出补包命令 |
| `./install.sh --deps-only` | 仅补齐和复查系统依赖，不编译或写入桌面目录 |
| `./install.sh --skip-deps` | 保留依赖检查，禁止调用包管理器。Cargo 仍可联网 |
| `./install.sh --offline` | 禁用系统包安装，Cargo 仅使用本地缓存。需事先备好系统包和两个 Rust 工程的依赖 |

脚本按各自的 `Cargo.lock` 构建两个 Rust 工程，默认使用仓库根目录下的 `target/`，可设置 `CARGO_TARGET_DIR`。首次构建通常会访问 Cargo 软件源。构建通过后，安装程序从临时目录部署到当前用户的 XDG 目录，最后写入安装清单。

### 选装组件

推荐使用 `./install.sh --all` 一键安装全部脚本组件。下面的三项一起指定等同于全选，也会安装主题。手动安装时可单选或以后追加。

```bash
./install.sh --print-deps --with-gtk --with-desktop --with-fcitx
./install.sh --with-gtk --with-desktop --with-fcitx
```

- `--with-themes` 包含 GTK 样式、Win11 图标、Mac-Static 光标、adw-gtk3、浅色外观、蓝色强调色与右侧窗口按钮。首次应用时备份原值，重复安装保留后续修改。
- `--with-gtk` 会给 GTK 3/4 添加 `gtk.css` 和 `lights/`。现有样式文件或同名目录会阻止安装。保留已有主题时，省略此选项即可。应用自绘标题栏、沙盒和部分 libadwaita 窗口可能不采用这些样式。
- `--with-desktop` 安装基于 DING 107 修改的独立扩展，使用独立 UUID。停用原有同类扩展，避免桌面图标重复。
- `--with-fcitx` 安装 Kimpanel 94 适配版、表情和候选框定位模块、Fluent 备用皮肤，逐键合并[拼音参数与切换快捷键](APPEARANCE.md#输入法验收)。保留已有组、词库和无关设置。

## 手动准备依赖

自动安装顺利时可跳至[启用与验证](#启用与验证)。以下命令以已安装 GNOME Shell 51 和 `gnome-extensions` 为前提。每组第一条是基础包，后两条按需选用。`--with-gtk` 直接使用仓库里的样式，无额外编译依赖。

需要 Rust 1.88+、Cargo、C 编译器、pkg-config、GTK 4.12+、GdkPixbuf、GLib 开发文件、SVG 加载器和 GJS。若 `rustc --version` 和 `cargo --version` 已由 rustup 提供，手动执行命令时去掉 `rust` 或 `rustc cargo`。已有工具链过旧时先更新当前工具链，脚本不会切换 rustup 默认版本。

### Arch Linux、CachyOS、EndeavourOS 和 Manjaro

```bash
sudo pacman -S --needed gcc pkgconf rust glib2 gtk4 gdk-pixbuf2 glycin gjs gtk3 \
    gnome-bluetooth-3.0 libnm accountsservice graphene at-spi2-core
# --with-desktop
sudo pacman -S --needed gettext nautilus gnome-desktop-4 libadwaita
# --with-fcitx
sudo pacman -S --needed gettext fcitx5 fcitx5-chinese-addons
```

### Debian 和 Ubuntu

先查看 `apt-cache policy gnome-shell`。软件源索引过旧时可先执行 `sudo apt-get update`。不同发行分支的包版本可能差异很大，参阅 [Debian 的 Shell 依赖](https://packages.debian.org/sid/gnome-shell)、[Ubuntu 的 Shell 依赖](https://packages.ubuntu.com/tenacious/gnome-shell) 和 [Fcitx 模块开发包](https://packages.debian.org/en/sid/fcitx5-modules-dev)。

```bash
sudo apt-get install build-essential pkg-config rustc cargo libglib2.0-bin libglib2.0-dev \
    libgtk-4-dev libgdk-pixbuf-2.0-dev glycin-loaders gjs libgtk-3-bin \
    gir1.2-glib-2.0 gir1.2-gdkpixbuf-2.0 gir1.2-gnomebluetooth-3.0 gir1.2-nm-1.0 \
    gir1.2-accountsservice-1.0 gir1.2-graphene-1.0 gir1.2-atk-1.0
# --with-desktop
sudo apt-get install gettext nautilus gir1.2-gtk-4.0 gir1.2-adw-1 gir1.2-gnomedesktop-4.0
# --with-fcitx
sudo apt-get install gettext g++ fcitx5 fcitx5-pinyin libfcitx5core-dev fcitx5-modules-dev
```

### Fedora Workstation

适用于常规 DNF 系统。包名可对照 Fedora 的 [GNOME Desktop 4](https://packages.fedoraproject.org/pkgs/gnome-desktop3/gnome-desktop4/) 与 [Fcitx 5 开发包](https://packages.fedoraproject.org/pkgs/fcitx5/fcitx5-devel/)。

```bash
sudo dnf install gcc pkgconf-pkg-config rust cargo glib2 glib2-devel gtk4-devel \
    gdk-pixbuf2-devel glycin-loaders gjs gtk3 gnome-bluetooth-libs \
    NetworkManager-libnm accountsservice-libs graphene atk
# --with-desktop
sudo dnf install gettext nautilus gtk4 gnome-desktop4 libadwaita
# --with-fcitx
sudo dnf install gettext gcc-c++ fcitx5 fcitx5-chinese-addons fcitx5-devel
```

### openSUSE Tumbleweed

类型库通常以 `typelib-1_0-` 开头，可核对 [GTK 4 类型库](https://rpmfind.net/linux/RPM/opensuse/tumbleweed/x86_64/typelib-1_0-Gtk-4_0-4.24.1-1.1.x86_64.html) 和 [GNOME Desktop 4 类型库](https://rpmfind.net/linux/RPM/opensuse/tumbleweed/x86_64/typelib-1_0-GnomeDesktop-4_0-51.0-1.1.x86_64.html)。

```bash
sudo zypper install gcc pkgconf-pkg-config rust cargo glib2-tools glib2-devel gtk4-devel \
    gdk-pixbuf-devel glycin-loaders gnome-extensions gjs gtk3-tools \
    typelib-1_0-Gio-2_0 typelib-1_0-GLibUnix-2_0 typelib-1_0-GdkPixbuf-2_0 \
    typelib-1_0-GnomeBluetooth-3_0 typelib-1_0-NM-1_0 typelib-1_0-AccountsService-1_0 \
    typelib-1_0-Graphene-1_0 typelib-1_0-Atk-1_0
# --with-desktop
sudo zypper install gettext-tools nautilus typelib-1_0-Gtk-4_0 typelib-1_0-Adw-1 typelib-1_0-GnomeDesktop-4_0
# --with-fcitx
sudo zypper install gettext-tools gcc-c++ fcitx5 fcitx5-chinese-addons fcitx5-devel
```

### 其他系统和手动安装后的检查

Fedora Silverblue 等 OSTree 系统、NixOS、Gentoo 和无法识别的发行版不自动安装系统包。请按本机方式准备上述依赖，确保宿主 GNOME 会话能加载类型库。只在容器里安装运行库无法补齐宿主 Shell 的依赖。NixOS 等非标准目录布局还可能需要调整外部程序路径，这些系统暂未验证。

桌面图标需要 Nautilus、gettext、GTK 4、Adwaita 和 GNOME Desktop 4 类型库。输入法选项需要 gettext、G++（C++20）、Fcitx 5.1+ 和 `Fcitx5Module` 开发文件。即使没有选装桌面图标，部分“打开文件位置”操作也会用到 Nautilus。网络、账户及录屏等操作分别需要本机正常运行相应服务。

手动补齐后运行下面两条命令，两次使用相同的选装参数。若提示缺包，先按脚本输出检查当前发行版的软件源、包名和版本。

```bash
./install.sh --check
./install.sh --skip-deps
```

## 启用与验证

先用 `gnome-extensions list --enabled` 记录已有扩展。核对面板、Dock、开始菜单、模糊、快捷键与输入法冲突，只停用确实重复接管的项目，记录原状态和恢复办法。保存工作，**注销并重新登录**。锁屏无法让 Shell 重新发现扩展。已使用上游 ding@rastersoft.com 或 kimpanel@kde.org 时先停用它们，避免两份扩展接管相同界面。旧安装仅在清单匹配时迁移。只执行安装完成时列出的启用命令。两项可选扩展在主扩展之前启用。

```bash
# 只在安装了 --with-desktop 时执行
gnome-extensions enable ding@gwinome.local
# 只在安装了 --with-fcitx 时执行
gnome-extensions enable kimpanel@gwinome.local
# 所有安装都执行
gnome-extensions enable taskbar-start@local
gnome-extensions info taskbar-start@local
```

全选后运行 `./install.sh --verify-appearance`，再按[参考桌面验收](APPEARANCE.md)检查。

1. 核对扩展处于 `ACTIVE` 状态，底部出现任务栏。若系统禁用了用户扩展，在 GNOME「扩展」应用中检查总开关。
2. 按 Super 搜索一个已安装的应用，再按 Esc。右键任务栏打开设置，切换显示秒数并恢复。
3. 用 Super + Shift + S 或 Ctrl + Alt + A 打开截图工具，按 Esc 取消。打开任务管理器确认进程列表可显示。
4. 如安装了可选组件，重新打开 GTK 应用检查窗口按钮，查看桌面右键菜单，并在空白文本框测试候选面板。更多诊断步骤见 [AI 排错指南](AI_TROUBLESHOOTING.md)。

## 文件位置与升级

下表使用 XDG 默认目录。自定义 `XDG_DATA_HOME`、`XDG_CONFIG_HOME` 或 `XDG_STATE_HOME` 时，对应目录随之变化。

| 路径 | 内容 |
| --- | --- |
| `~/.local/share/gnome-shell/extensions/taskbar-start@local/` | 扩展、五个辅助程序、资源包和本地 schema |
| `~/.local/share/applications/local.winbar.*.desktop` | 四个应用入口 |
| `~/.local/share/icons/hicolor/scalable/apps/local.winbar.TaskManager.svg` | 任务管理器图标 |
| `~/.local/state/win11Theme/install.json` | 安装路径、选装项和文件摘要。沿用旧项目的目录名，升级和卸载时需要 |
| `~/.config/gtk-{3,4}.0/` | 选装 GTK 样式 |
| `~/.local/share/gnome-shell/extensions/` | 选装的 `ding@gwinome.local`、`kimpanel@gwinome.local` |
| `~/.local/share/icons/{Win11,Mac-Static}/` 和 `~/.local/share/themes/adw-gtk3/` | 主题资源和许可 |
| `~/.local/lib/fcitx5/` 和 `~/.local/share/fcitx5/{addon,themes}/` | winexpress、pinyinanchor 及备用皮肤 |
| `~/.config/fcitx5/` 和 `~/.config/environment.d/99-gwinome-fcitx5.conf` | 逐键配置和用户模块路径 |

仅升级时先按[全选流程前两步](#ai-全选安装流程)确认源码、安装账号和清单，备份旧安装。脚本会沿用已有组件。Shell 51 用 `./install.sh --check` 和 `./install.sh`，Shell 50 用 `./install.sh --check --compat-50` 和 `./install.sh --compat-50`。要从基础安装扩展到完整桌面，使用全选参数并补做独立适配。要减少选装项，先按原范围卸载，再按所需组合安装。

更新后保存工作、注销并重新登录，检查扩展路径和实际交互。重新验证上次改过的用户入口、插件和补丁，尤其是升级过 Qt 或控制中心的机器。安装清单里的 version 是清单格式号，不能据此推断源码提交。

遇到“已存在”或“安装后被修改”时，请先确认文件来源。保留原文件可改用独立账号，或略过相关可选组件。确需替换时，先将提示中的具体文件或目录移到项目外安全位置，保存好备份后再重试。不要直接删除整个 GTK 配置或扩展目录。旧版手工部署有独立的备份与恢复机制，本脚本不会接管它。

## 卸载

AI 全选安装还包含单独部署的实验组件。先让助手根据安装记录关闭相关应用、撤销用户目录中的独立部署并恢复原配置。`./install.sh --uninstall` 只处理脚本清单里的文件。

先关闭本项目的独立窗口，停用主扩展。仅当可选扩展由本脚本安装时，才执行对应的停用命令。

```bash
gnome-extensions disable taskbar-start@local
# 按实际安装情况选择
gnome-extensions disable kimpanel@gwinome.local
gnome-extensions disable ding@gwinome.local
./install.sh --uninstall
```

注销再登录，按需重新启用先前停用的面板扩展。若此前手动移走过冲突文件，可在确认目标位置为空后放回。卸载不要求 Rust 工具链。脚本仅回退仍与安装值一致的外观、GTK 布局和输入法键，保留用户后续改动、截图和历史。不会整体重置 dconf 或卸载系统软件包。
