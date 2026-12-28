# GWINOME 维护入口

- 开始排错前阅读 [AI 排错指南](docs/AI_TROUBLESHOOTING.md)。安装范围与回退流程见 [安装教程](docs/INSTALL.md)。
- 本项目基于 WinUI 3 的设计与交互做 GNOME 美化学习，与 Microsoft Windows 无关。保持 Shell 51 的版本约束，文档以简体中文为主。
- 优先修改 `src/` 与 `scripts/` 中的源文件。扩展和 Rust 辅助程序通过逐行 JSON 通信，改变消息字段时同步核对两端。
- 运行 [贡献指南](CONTRIBUTING.md)中与变更相关的检查。隔离安装测试，不改动维护者正在使用的桌面、输入法和浏览器配置。
- 不提交测试录屏、截图、个人配置、桌面备份或构建目录。保留已有许可、作者信息和素材来源说明。
