# 复现参考桌面

先按[AI 全选安装流程](INSTALL.md#ai-全选安装流程)准备环境、备份和部署。本文给出要复现的具体效果。目标是相同输入、相同版本和显示条件下的外观与交互一致。**如果字体、壁纸、应用版本或缩放不同，分别列出差异，不宣称像素级一致。**

## 参考值

登录后从本次构建目录运行 `./install.sh --verify-appearance`。它检查安装清单内的主题、GTK 文件、部分扩展及输入法组件，并打印 GNOME 偏好。命令成功仍可能显示字体替代、快捷键或背景模式差异。它不能证明新会话加载了相同代码，也不会验证独立应用。

| 区域 | 目标效果 | 适配时注意 |
| --- | --- | --- |
| 图标与光标 | Win11 图标，Mac-Static 光标，大小 24 | 在 GTK 3/4 核对 folder、user-home、folder-documents 的实际图标。检查等待指针、点击热点和跨屏大小。 |
| 窗口 | adw-gtk3，浅色，蓝色强调色，按钮在右上角，布局 `:minimize,maximize,close` | GTK 3/4 的 gtk.css 和 lights 都要安装。检查 settings.ini 中旧的 gtk-decoration-layout、应用级 GTK_THEME 和自绘边框。Qt 另行适配。 |
| 任务栏 | 居中，常显，开始布局 1，铃铛常显，日历折叠 | `align-left=false`、`auto-hide=false`、`start-layout=1`、`always-show-bell=true`、`calendar-folded=true`。已有用户值优先于 schema 默认值。 |
| 材质 | `backdrop-source=scene`，任务栏模糊壁纸，开始菜单和控制中心模糊下方窗口 | `desktop` 仅取壁纸，`solid` 使用纯色。两者可用于定位问题。保留用户主动选择的高对比度、减少动态效果和纯色，记录因此产生的差异。 |
| 字体 | 界面 Microsoft YaHei 10，文档 Microsoft YaHei 12，等宽 Maple Mono 11，文字缩放 1.0，灰度抗锯齿，slight 微调 | 用 `fc-match` 核对实际命中的字体。可用已安装的 Noto Sans CJK SC 替代缺少的中文字体，记录替代和换行差异。保留无障碍字号。 |
| 壁纸与显示 | 参考机使用 Bloom 浅色壁纸，明暗背景使用同一张图，填充方式 zoom。4K 屏 150%，1080p 屏 100% | 同时检查 picture-uri 和 picture-uri-dark。按本机原生分辨率与各屏缩放校准，不照搬 monitors.xml。在分数缩放下同时比较逻辑尺寸和物理像素。 |

脚本不复制固定应用、账号数据、历史记录、输入法词库、浏览器资料、壁纸和字体。相同的字体与壁纸使用用户提供或有权使用的素材，先备份原值。缺少素材时继续其他工作。主题维护者重新打包见 [pack-themes.py](../scripts/pack-themes.py)，审核来源和授权后同步更新 [themes.py](../scripts/themes.py) 的摘要。

### 手动对齐脚本保留的偏好

先运行 `fc-match -f '%{family}\n' 'Microsoft YaHei'` 和 `fc-match -f '%{family}\n' 'Maple Mono'`。如果返回其他字体，先处理替代问题。只有目标机已有相应字体、用户要求对齐且原值已备份时，才应用下面的设置。没有这些字体就用实际可用的字体名并记录差异。

```bash
gsettings set org.gnome.desktop.interface font-name 'Microsoft YaHei 10'
gsettings set org.gnome.desktop.interface document-font-name 'Microsoft YaHei 12'
gsettings set org.gnome.desktop.interface monospace-font-name 'Maple Mono 11'
```

如果任务栏或快捷键沿用旧值，先确认是否为用户自定义，再用任务栏设置或扩展本地 schema 逐键调整。快捷键冲突时先查占用方。不要整组重置，也不要用原机的 dconf 覆盖目标账号。

## 逐项验收

在**新登录的目标会话**中执行。先检查扩展路径、运行程序和有效设置。默认全选时应看到三个项目扩展处于 `ACTIVE`。如果使用自定义路径，按目标会话的 XDG 变量调整。

```bash
for uuid in ding@gwinome.local kimpanel@gwinome.local taskbar-start@local; do
    gnome-extensions info "$uuid"
done
ext="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/taskbar-start@local"
for key in align-left auto-hide start-layout always-show-bell calendar-folded backdrop-source winbar-snip; do
    printf '%s ' "$key"
    gsettings --schemadir "$ext/schemas" get org.gnome.shell.extensions.winbar "$key"
done
pgrep -u "$(id -u)" -x winbar
gdbus call --session --dest org.gnome.Shell --object-path /local/winbar/Snips --method org.gtk.Actions.List
```

看到 `capture` 仅证明截图入口已注册。用无隐私的空白文档和测试窗口，逐项操作。远程无法操作真实输入设备时，记录隔离测试结果和剩余实机步骤。

| 项目 | 操作和通过条件 |
| --- | --- |
| 开始菜单 | 用鼠标单击开始按钮，再用 Super 打开。两种方式都能进入搜索、启动应用并用 Esc 关闭。不能只测键盘。 |
| 控制中心 | 分别点击网络、蓝牙等卡片旁的小箭头，进入子页并返回。单项列表只占内容高度，多项可以滚动。使用隔离样例模拟单网络，不要断开当前 SSH 网络。 |
| 三处模糊 | 用带黑白分界的背景检查任务栏，再在开始菜单和控制中心下方移动或换色测试窗口。分界应变成渐变，弹层应跟随窗口变化，前景文字保持清晰。连续扫过多枚图标后移开，高亮和方块应消失。关闭并重开面板，不能保留旧窗口内容。 |
| 截图 | 分别用 Ctrl+Alt+A、Super+Shift+S 和应用列表的「截图工具」打开选区。每次用 Esc 取消后再试下一种。框选后按 T，输入长拼音，检查无白底、无截断。提交后重复编辑、拖动、撤销和导出，检查图标清晰且按钮无阴影。 |
| 圆角和标题栏 | 在目标机实际安装的 GTK 3、GTK 4、Qt 5、Qt 6 上分别新开普通窗口，核对四角、右上角按钮、拖动和缩放。最大化及贴靠后还原，检查圆角恢复。独立记录自绘、沙盒和 X11 窗口差异。 |
| 设置与应用 | 分别从开始菜单和任务栏设置进入，确认新主页、个性化、鼠标面板和返回。检查桌面右键、新建文件和任务管理器。应用列表中同一入口只出现一次，应用名无项目前缀。 |
| 输入法 | 在 GTK 文本框、开始搜索和截图文字框逐字输入下文样本，候选框在同一段预编辑期间固定，上屏后下一次能重新定位。 |
| 托盘与浏览器 | 将支持恢复的应用最小化或用其他窗口遮挡，左键点击托盘图标应恢复到前台，右键仍有菜单。用空白页检查标题栏、缩放和工具栏下缘，核对默认浏览器入口与下载进度。 |

在具备开发依赖的隔离环境运行 `bash tests/snip.sh`，检查黑白渐变、移除窗口后的画面、前景隔离、快捷键及截图标注。`bash tests/pinyin.sh` 测试拼音输入。Shell 51 还可用 `bash tests/browserSeam.sh` 检查浏览器接缝。测试未覆盖的显示器、显卡、沙盒和真实应用须单列。

## 输入法验收

- 全选安装 Fcitx 5 拼音、Kimpanel、winexpress、pinyinanchor 和 Fluent 明暗备用皮肤。新用户创建美式键盘和拼音组。已有组及词库保留，AI 核对 `fcitx5-remote -n` 和当前组，需拼音时确认组里已有 pinyin，再用 `fcitx5-remote -s pinyin` 切换。检查登录后只有一个输入法守护进程负责目标窗口。
- 预编辑开启，每页 7 个横排候选，候选字体 Microsoft YaHei 12。Ctrl+空格或左右 Shift 切换，减号及 Page Up 向前翻页，等号及 Page Down 向后翻页，Shift+Tab、上箭头和 Tab、下箭头选择前后候选。详细键位见 [keys.conf](../src/native/fcitx5/keys.conf) 和 [逐键预设](../scripts/input_profile.py)。
- 保留预编辑光标在文字末端。模块在拼音或 Rime 的客户端预编辑开始时记住输入点，按输入法事件更新，无逐帧轮询。上屏、取消、切换输入法和失焦后释放坐标。不同输入法的预编辑模式可能不同，必须分别实测。
- 检查 `~/.config/environment.d/99-gwinome-fcitx5.conf` 和自启动项的 FCITX_ADDON_DIRS，确保同时包含系统插件和用户目录。若发行版没有自动启动 Fcitx，在该发行版支持的输入法设置中选择 Fcitx 5。用 `grep -E 'lib(pinyinanchor|winexpress)\.so' /proc/$(pgrep -u "$USER" -x fcitx5)/maps` 核对实际加载。请勿记录用户键入的内容。
- 在空白 GTK 窗口、开始搜索和截图文字框输入虚构样本 `zhongwenshurufa`。显示候选后逐字核对左上角坐标，上屏后换行、移窗、切屏、重新输入，检查候选框能重新定位。用 `bash tests/pinyin.sh` 验证隔离会话中的真实拼音和截图输入。

## 独立组件由 AI 逐项适配

对照[组件清单](COMPONENTS.md#独立实验)核实目标机的软件版本、包来源、开发文件和入口。每项都要从构建走到真实启动。上游接口不同就对照该版本源码移植、补测试，保留版本检查。缺少构建条件时保留原版并记录缺项。应用列表、快捷方式、扩展和各语言的 Name 字段沿用原名或功能名，不加项目名前缀。保留应用 ID、图标、文件关联、许可与作者信息。

### 设置主页

1. 单独检查 `/usr/bin/gnome-control-center --version`。Shell 50.1 的实测机器使用控制中心 50.3，二者的版本号不能互相推算。按[设置构建说明](../src/experiments/settings-home/SOURCES.md)准备匹配的上游归档，合并主页和导航补丁，验证后部署到用户目录。
2. 同时检查用户包装入口、`org.gnome.Settings.desktop` 的 Exec 与 DBusActivatable、`org.gnome.Settings.service` 的 Exec，以及是否有旧版设置进程。只从构建目录启动一次会漏掉系统入口。
3. 从开始菜单打开设置，核对主页和个性化。再从任务栏打开设置并测试鼠标、键盘、背景等深链接及返回。保留发行版面板和系统程序作为回退。

### GTK 和 Qt 窗口

先在目标图形会话的终端运行以下只读检查，分别查看 GTK 3 和 GTK 4 实际读取的主题、光标、图标与按钮顺序。若应用已启动，重新开一个新进程再比对。

```bash
for version in 3 4; do
    gjs -c '
        imports.gi.versions.Gtk = ARGV[0] + ".0";
        const {Gtk} = imports.gi;
        if (ARGV[0] === "3") Gtk.init(null); else Gtk.init();
        const s = Gtk.Settings.get_default();
        print(ARGV[0], s.gtk_theme_name, s.gtk_icon_theme_name,
              s.gtk_cursor_theme_name, s.gtk_decoration_layout, s.gtk_font_name);
    ' "$version"
done
```

- Qt 5 与 Qt 6 按各自运行库及私有头文件分别构建。执行[Qt 标题栏适配](../src/experiments/qt/README.md)中的进程测试、用户部署、登录环境检查和回退步骤。确认普通 Wayland 窗口加载该主版本的 libsonoma5 或 libsonoma 及 libqgtk3。只给输入法配置程序加包装脚本，其他 Qt 程序仍会沿用旧装饰。
- 检查 `QT_QPA_PLATFORMTHEME=gtk3`、`QT_WAYLAND_DECORATION=sonoma` 和 `QT_PLUGIN_PATH` 中的持久目录。不要引用已清理的临时构建目录，保留其他插件目录与输入法变量。Qt 自绘窗口、X11 和沙盒逐项验收。
- 按[计算器说明](../src/experiments/calculator/README.md)核验 CalcManager 源码。对 GTK 3、GTK 4、文本编辑器、终端和 Qt 输入法设置窗口分别测试标签页、滚动、页面过渡、键盘焦点、高分屏和减少动态效果。优先按应用部署，不能向全部应用注入未经验证的模块。

### 浏览器和状态区

- 识别系统包、Snap 或 Flatpak，核对已安装的启动器、固定项及用户实际使用的配置。明确获准修改现有 Firefox 外观时，从对应包的 profiles.ini 核实目标配置。不要凭目录名或第一个匹配项选配置。
- 备份原 chrome 目录或链接及相关偏好，使用[仓库样式](../src/assets/styles/userChrome.css)适配目标配置。共享链接只替换本地链接，保留共享目标。核对 `toolkit.legacyUserProfileCustomizations.stylesheets`，沿用原启动器，撤下本次创建的重复预览入口。保留书签、密码、扩展和会话数据。
- 在隔离资料里验证下载进度、窗口边缘和托盘恢复，再按目标 AppIndicator 版本移植图标与点击处理。浏览器样式、下载进度和托盘是三个独立检查项。无法接入某项时保留其他可用功能。

**Explorer 原型不可用，禁止安装。** 不创建入口、不注册关联、不替换系统文件管理器。

## 交付和回退

用相同的测试文件、窗口大小、字体、壁纸和缩放比较标题栏、文字基线、控件距离、阴影、透明度与边缘。测试图片仅使用隔离环境和虚构数据。不要收集真实聊天、通知、网络名或键入内容。

交付记录放在目标账号的私有目录。先写明源码目录和提交号、发行版、Shell 与应用版本、缩放和登录状态。每个组件填写一行，列出实际证据和剩余问题。

| 组件 | 验证状态 | 实际操作和观察结果 | 与参考机的差异和待办 | 入口、备份和撤销方法 |
| --- | --- | --- | --- | --- |
| 示例：控制中心 | 仅隔离通过 | 单网络卡片下方留白，移开鼠标后高亮消失 | 新登录会话待复测 | 记录扩展路径、原背景值和恢复步骤 |

区分实机通过、仅隔离通过、已部署待登录、受阻、未安装。用户主动保留的偏好、替代字体和临时降级也要写清楚。回退时先撤销独立应用的启动器、服务文件、插件与环境片段，恢复原入口。再按[卸载步骤](INSTALL.md#卸载)回退清单组件。保留用户之后的修改，不提交部署记录或备份。
