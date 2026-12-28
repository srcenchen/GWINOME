# Qt Wayland 标题栏适配

这是全选流程中的独立适配项。装饰插件使用 Qt Wayland 私有接口，按目标机安装的 Qt 主版本分别构建。系统升级 Qt 后重新验证。使用自绘边框、X11 或沙盒自带 Qt 的程序可能自行决定窗口外观。

## 构建和验证

安装与运行库版本匹配的 Qt Base、Qt Wayland 开发包、私有头文件、qmake 和 C++17 编译器。在仓库根目录构建目标机需要的版本。只装有一个主版本时执行相应的一条命令。

```bash
bash src/experiments/qt/build.sh 6
QMAKE=qmake-qt5 bash src/experiments/qt/build.sh 5
```

通过 `QMAKE` 指定发行版实际提供的可执行文件。输出目录为 `work/qt-preview/wayland-decoration-client/`，Qt 6 生成 `libsonoma.so`，Qt 5 生成 `libsonoma5.so`。两个插件都注册为 sonoma，Qt 按自身版本筛选。构建脚本检查缺少的依赖和未定义符号。

先用目标机上的普通 Qt Widgets 测试窗口逐个验证。将最后一行的程序路径替换为本机对应版本的测试程序，避免复用已运行的实例。

```bash
QT_QPA_PLATFORM=wayland QT_QPA_PLATFORMTHEME=gtk3 \
QT_PLUGIN_PATH="$PWD/work/qt-preview${QT_PLUGIN_PATH:+:$QT_PLUGIN_PATH}" \
QT_WAYLAND_DECORATION=sonoma /path/to/qt-widget-test
```

查看测试进程 `/proc/进程号/maps`，确认加载了对应版本的 libsonoma 和平台主题 libqgtk3。插件扫描日志只表示发现了文件。检查主窗口右上角最小化、最大化、关闭，标题栏高度 32 个逻辑像素。实测拖动、双击还原、分数缩放及输入候选框。gtk3 平台主题负责字体、颜色和图标等设置，应用仍可使用 Fusion 控件样式。

## 登录会话与回退

先备份同名文件并检查已有的 QT_PLUGIN_PATH 和 QT_QPA_PLATFORMTHEME。仅将验证通过的插件复制到 `~/.local/lib/desktop-controls/wayland-decoration-client/`。在支持 environment.d 的桌面写入 `~/.config/environment.d/91-window-buttons.conf`，保留已有插件目录。不要强制所有应用使用 Wayland 或覆盖输入法环境变量。

```ini
QT_QPA_PLATFORMTHEME=gtk3
QT_PLUGIN_PATH=${HOME}/.local/lib/desktop-controls${QT_PLUGIN_PATH:+:${QT_PLUGIN_PATH}}
QT_WAYLAND_DECORATION=sonoma
```

保存工作后注销并重新登录。检查 `systemctl --user show-environment` 中上述三个变量，再从桌面启动新程序核验。若系统不导入 environment.d，按发行版的会话环境机制适配。回退时恢复备份，移走本次新增的配置及插件，重新登录。不要删除用户的其他插件或目录。
