# Agent Token

Agent Token 是一款本地优先的 Codex Token 用量与额度桌面仪表盘。它常驻于桌面顶部，将剩余额度、近期用量、任务进度和全年活跃度集中在一个轻量窗口中。

![Agent Token 主界面](artifacts/token-main-5h-quota.png)

## 主要功能

- **5 小时与 7 天额度**：分窗口显示剩余比例、重置倒计和近 5 小时 Token 用量。
- **实时任务进度**：显示最近的 Codex 任务与执行状态，点击可回到对应任务。
- **全年用量日历**：以 GitHub Contribution Graph 的周列 × 星期行方式展示过去 365 天 Token 活跃度。
- **灵动岛模式**：在屏幕顶部展示双额度和最新任务。
- **主界面与小窗模式**：在完整数据驾驶舱与紧凑桌面卡片之间切换。
- **浅色/深色主题**：iOS 风格的磨砂玻璃背景，支持手动日夜间切换。
- **菜单栏常驻**：通过顶部菜单栏图标打开或隐藏主界面。
- **开机自启**：可在设置中开启或关闭登录时自动启动。
- **本地数据**：用量解析和聚合均在本机完成，不上传对话正文。

![Agent Token 灵动岛](artifacts/token-dynamic-island-dual-quota.png)

## 数据说明

Agent Token 会读取用户目录下的 Codex 本地数据，并尝试通过 Codex app-server 获取实时额度。额度窗口以 Codex 实际返回为准；如果当前账户未返回 5 小时剩余额度，界面会保留近 5 小时已用 Token，并明确标记额度数据待更新。

Windows 安装包已内置 SQLite 官方 x64 命令行工具，无需另行安装 `sqlite3`。

## 安装

从项目的 GitHub Releases 下载对应平台安装包：

- macOS Apple Silicon：[Agent.Token-0.1.0-mac-arm64.dmg](https://github.com/cloudYi0809/Agent-Token/releases/download/v0.1.0/Agent.Token-0.1.0-mac-arm64.dmg)
- Windows 10/11 x64：[Agent.Token-0.1.0-windows-x64-setup.exe](https://github.com/cloudYi0809/Agent-Token/releases/download/v0.1.0/Agent.Token-0.1.0-windows-x64-setup.exe)

> 当前本地构建为未签名开发版。macOS 首次打开时可在“系统设置 → 隐私与安全性”中允许运行；Windows 可能显示 SmartScreen 提示。

## 本地开发

环境要求：Node.js 18+、npm，以及已安装并使用过的 Codex。

```bash
npm install
npm run dev
```

## 打包

```bash
# macOS Apple Silicon DMG
npm run dist:mac

# Windows x64 NSIS 安装包
npm run dist:win

# 依次构建两个平台
npm run dist:all
```

构建产物输出到 `release/`。

## 目录结构

```text
src/main       Electron 主进程、菜单栏和本地数据读取
src/core       Token 聚合、存储与成本计算
src/renderer   主界面、小窗和灵动岛 UI
build          打包图标与构建资源
release        本地打包产物（不提交到 Git）
```

## 隐私

- 应用只在本机读取和聚合 Token 使用记录。
- 不会上传 Codex 对话正文。
- 手动导出的 CSV/JSON 由用户自行选择保存位置。

## License

[MIT](LICENSE)
