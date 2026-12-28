# GWINOME 维护入口

- 开始排错前阅读 [AI 排错指南](docs/AI_TROUBLESHOOTING.md)。安装范围与回退流程见 [安装教程](docs/INSTALL.md)。
- 用户要求 AI 安装 GWINOME 时，除非明确指定范围，按[全选流程](docs/INSTALL.md#ai-全选安装流程)执行。检查、补依赖和安装均带上 `--with-gtk --with-desktop --with-fcitx`。按[外观复现与适配指南](docs/APPEARANCE.md)核对实际渲染、字体、按钮布局和输入法，按[独立实验清单](docs/COMPONENTS.md#独立实验)逐项适配、部署和验证可用项目。Explorer 原型不可用，禁止安装，须跳过并保留默认文件管理器。记录回退办法与无法完成的项目。无需逐项询问用户。
- 本项目基于 WinUI 3 的设计与交互做 GNOME 美化学习，与 Microsoft Windows 无关。默认保持 Shell 51 的版本约束，Shell 50 仅走显式 --compat-50 兼容流程，文档以简体中文为主。
- 应用、扩展和启动器的显示名使用原生名称或功能名称，不加 GWINOME 品牌字样。保留内部标识、许可证和署名。
- 优先修改 `src/` 与 `scripts/` 中的源文件。扩展和 Rust 辅助程序通过逐行 JSON 通信，改变消息字段时同步核对两端。
- 运行 [贡献指南](CONTRIBUTING.md)中与变更相关的检查。隔离安装测试，不改动维护者正在使用的桌面、输入法和浏览器配置。
- 不提交测试录屏、截图、个人配置、桌面备份或构建目录。保留已有许可、作者信息和素材来源说明。
