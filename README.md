<p align="center">
  <img src="brand/lockup.svg" alt="adbdeck — ADB 可视化客户端 + MCP 服务" width="372" height="112" />
</p>

# adbdeck

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/xyztony999/adbdeck?style=flat-square" /></a>
  <a href="https://github.com/xyztony999/adbdeck/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/xyztony999/adbdeck?style=flat-square" /></a>
  <a href="https://github.com/xyztony999/adbdeck/network/members"><img alt="Forks" src="https://img.shields.io/github/forks/xyztony999/adbdeck?style=flat-square" /></a>
  <a href="https://github.com/xyztony999/adbdeck/commits"><img alt="Last commit" src="https://img.shields.io/github/last-commit/xyztony999/adbdeck?style=flat-square" /></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A522-3ddc84?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows-1677ff?style=flat-square" />
  <img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-b37feb?style=flat-square" />
</p>

**ADB 可视化客户端 + 配套 MCP 服务** —— 在桌面客户端里管理 Android 设备、截图、触控、装应用、传文件、跑 shell、看 logcat；ZCode / Cursor / Codex 等 AI 编码工具经 MCP 调用同一套 adb 能力，截图与命令流水同步显示在客户端内。

> 状态：v1 由 [ai-project-engine](https://github.com/xyztony999) 流水线生成（2026-12-01）。单元 / 契约测试 374 个通过（行覆盖 87.6%），构建与类型检查全绿；真机联调进行中，详见「已知状态」。

## 功能（v1）

| 功能域 | 桌面客户端 | MCP 工具 |
|--------|:---:|:---:|
| 设备管理：USB、Android 11+ 无线调试（配对码）、`adb tcpip` | ✓ | ✓ |
| 截图与触控：点按 / 滑动 / 输入文字 / 按键 | ✓ | ✓ |
| 应用与文件：安装 / 卸载 / 启停、push / pull、目录浏览 | ✓ | ✓ |
| 终端与日志：shell 可视化与历史、logcat 实时过滤 | ✓ | ✓ |
| 活动流水：客户端与 MCP 两来源的截图、命令统一展示 | ✓ | — |
| MCP 接入：一键注册到 ZCode / Cursor / Codex（写前备份）+ 配置片段导出 | ✓ | — |

不在 v1 范围：实时投屏（scrcpy 级镜像）、性能分析、APK 逆向分析。

## 架构

```
开发者 ──▶ 桌面客户端（Electron + Vue3）──┐
                                          ├──▶ 共享核心 @adbdeck/core ──▶ adb ──▶ 设备
AI 代理 ──stdio──▶ MCP 服务（adbdeck-mcp）┘
                     │
                     └──ws://127.0.0.1（loopback + token，尽力而为）──▶ 客户端「活动流水」
```

- **共享核心**是全部 adb 能力的唯一实现（纯 Node、零运行时依赖）；MCP 服务是独立进程，客户端没开也能用。
- **adb 是设备状态的事实源**：客户端只持久化用户配置（连接档案、adb 路径），不缓存设备状态。

| 目录 | 内容 |
|------|------|
| `packages/core` | `@adbdeck/core`：执行器抽象（可注入 fake）、设备 / 连接 / 配对 / tcpip / 截图 / 输入 / 应用 / 文件 / shell / logcat、稳定错误码 |
| `packages/mcp-server` | `@adbdeck/mcp-server`（bin `adbdeck-mcp`）：22 个 stdio 工具（zod schema 单一事实源）+ 本地同步通道客户端 |
| `apps/desktop` | Electron 45 + Vue 3.5 + Ant Design Vue 4（electron-vite）：10 个视图、IPC 契约层、loopback 通道服务端、MCP 注册器 |
| `profiles/` | ai-project-engine 的业务 / 技术栈 profile：知识库、设计文档（BA/AA/FL、PRD、契约、PageSpec）、门控报告 |

## 快速开始

环境：Windows 10 / 11（v1 唯一验证平台，代码留有三平台余地）、Node.js ≥ 22、[Android platform-tools](https://developer.android.com/tools/releases/platform-tools)（`adb` 在 PATH 或 `ANDROID_HOME` 下）。adb 路径的解析两端同口径：客户端「设置」里配置的路径优先，否则按 `ANDROID_HOME` / `ANDROID_SDK_ROOT` → PATH 自动探测；MCP 服务启动时读同一份客户端设置。

```bash
git clone https://github.com/xyztony999/adbdeck.git
cd adbdeck
npm install            # .npmrc 已设 legacy-peer-deps（npm 10.9 装 vitest 4 的 peer 环会崩）
npm run dev            # 启动桌面客户端（electron-vite dev，热更新）
```

安装后若 `node_modules/electron/dist/electron.exe` 不存在，执行 `node node_modules/electron/install.js` 补下二进制。

```bash
npm run build          # core → mcp-server → desktop 全量构建
npm test               # vitest：35 个文件 374 个用例，全部离线（不连设备）
npm run typecheck      # 全量类型检查
npm run dist:win       # Windows 安装包（NSIS x64）→ release/
```

## 接入 AI 编码工具

**方式一（推荐）**：启动客户端 → 「MCP 接入」页 → 选择工具 → 一键注册。注册器写入前会生成带时间戳的备份，只增改 `adbdeck-mcp` 这一条，保留你在配置里的其它内容；失败自动回滚。同一页也能复制配置片段手动粘贴。

**方式二（手动）**：先 `npm run build`，然后把下面这条加进工具的 MCP 配置（路径换成你的绝对路径）：

```json
"adbdeck-mcp": { "command": "node", "args": ["<仓库路径>/packages/mcp-server/dist/bin/mcp.js"] }
```

| 工具 | 配置文件 | 写入位置 |
|------|---------|---------|
| ZCode | `~/.zcode/cli/config.json` | `mcp.servers.adbdeck-mcp`（schema 严格，未知键会让整条服务被丢弃；不展开 `${...}`，用绝对路径） |
| Cursor | `~/.cursor/mcp.json` | `mcpServers.adbdeck-mcp` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.adbdeck-mcp]` |

### MCP 工具（22 个）

| 域 | 工具 |
|----|------|
| 设备 | `device_list_devices` `device_connect_wireless` `device_disconnect_wireless` `device_pair_wireless` `device_switch_tcpip` `device_switch_usb` `device_get_props` |
| 截图 / 输入 | `screen_take_screenshot`（返回 image 内容块）`input_send_tap` `input_send_swipe` `input_send_text` `input_send_key` |
| 应用 / 文件 | `app_list_installed` `app_install_apk` `app_uninstall_package` `app_start_package` `app_stop_package` `file_list_dir` `file_push_local` `file_pull_remote` |
| 终端 / 日志 | `shell_run_command` `logcat_read_lines` |

工具错误返回 `isError: true` + 稳定错误码（`{BIZ}_{OBJECT}_{ERROR}`）+ 给代理的自纠建议。

## 设计文档

设计产物在 `profiles/adbdeck/workspace/`：业务架构 / 应用架构 / 功能清单、PRD 与领域模型、核心 API / MCP 工具 / IPC 三类契约、PageSpec，以及 D0 澄清与两份门控报告。模块状态以其中的 `INDEX.md` 为准。

## 开发约定

- 全部 adb 调用只经 `@adbdeck/core`；MCP 服务与桌面端不得各自 spawn adb
- 自动化测试不碰真机：adb 调用经注入的 fake 执行器隔离
- 新增运行时依赖须先落 ADR；共享核心保持零运行时依赖
- 桌面端安全基线：`contextIsolation` / `sandbox` 开启，渲染层无 Node，IPC 统一 `{ok, data|error}`

## 已知状态

- 真机联调进行中：USB / 无线连接、截图触控、活动流水在真实设备上的表现待逐项验证
- 安装包打包（`npm run dist:win`）与打包态 MCP 路径待验证
- 设计阶段与门控记录的非阻塞建议见 `profiles/adbdeck/workspace/05-reports/`

## License

[MIT](LICENSE)
