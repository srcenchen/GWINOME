# 弹窗重绘与首次交互

任务栏借助局部裁剪和按需加载减少弹窗首次显示时的重绘。

## 绘制策略

- [背景层](../src/extensions/taskbar/ui/material.js)保留原本的场景坐标与采样，只用普通 Clutter 容器承接裁剪。对照 GNOME 51.2 的 [StWidget 绘制范围](https://github.com/GNOME/gnome-shell/blob/51.2/src/st/st-widget.c) 和 [ClutterActor 绘制范围](https://github.com/GNOME/mutter/blob/51.2/clutter/clutter/clutter-actor.c)，前者会把分配的矩形计入重绘，后者能直接采用显式裁剪。插入前先清空裁剪，避免定位前声明整屏损伤。
- [开始菜单](../src/extensions/taskbar/extension.js)使用纯布局外层，避免临时焦点和子节点顺序变更让整个网格重新匹配 CSS。退出时调用 Shell 的 [set_hidden_from_pick](https://github.com/GNOME/gnome-shell/blob/51.2/src/shell-util.c) 排除整个分支，反向打开恢复点击。保留键盘焦点和现有动画。
- [搜索与推荐](../src/extensions/taskbar/start/find.js)首屏只计算可容纳的项目和额外一项，用额外一项判断是否显示“更多”。只有纯应用列表复用相同的控件。应用目录按版本更新，最近文件读取移出点击回调，关闭或开始输入会取消等待的读取。没有新增历史文件缓存。
- [日历](../src/extensions/taskbar/panels/center.js)仅在日期、选中项和已绘制月份都相同时跳过 42 格重填。跨天、翻月和键盘选日仍由原有逻辑处理。
- [样式准备](../src/extensions/taskbar/ui/prepareStyle.js)参照 [PanelMenu](https://github.com/GNOME/gnome-shell/blob/51.2/js/ui/panelMenu.js)、[StWidget](https://github.com/GNOME/gnome-shell/blob/51.2/src/st/st-widget.c) 与 [StThemeContext](https://github.com/GNOME/gnome-shell/blob/51.2/src/st/st-theme-context.c)。仅在未显示的菜单上临时计算常用状态，单次回调内恢复属性，无需打开窗口或抓取焦点。三个菜单共用一个低优先级队列，每次取一小批节点，约 1 毫秒后在节点间让出主线程。单个原生调用可能超时。菜单打开、销毁或准备完毕就停止对应任务，队列为空时不运行。刚登录或切换显示器后有短暂的后台工作，马上打开时可能仍需现场解析样式。
