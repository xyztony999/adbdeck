<p align="center">
  <img src="brand/lockup.svg" alt="adbdeck — ADB 可视化客户端 + MCP 服务" width="352" height="112" />
</p>

# adbdeck

<p align="center">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/xyztony999/adbdeck?style=flat-square" /></a>
  <a href="https://github.com/xyztony999/adbdeck/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/xyztony999/adbdeck/ci.yml?branch=main&style=flat-square&label=CI" /></a>
  <a href="https://github.com/xyztony999/adbdeck/releases"><img alt="Release" src="https://img.shields.io/github/v/release/xyztony999/adbdeck?style=flat-square" /></a>
  <a href="https://github.com/xyztony999/adbdeck/commits"><img alt="Last commit" src="https://img.shields.io/github/last-commit/xyztony999/adbdeck?style=flat-square" /></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A522-3ddc84?style=flat-square" />
  <img alt=".NET" src="https://img.shields.io/badge/.NET-8-1677ff?style=flat-square" />
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows-1677ff?style=flat-square" />
  <img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-b37feb?style=flat-square" />
</p>

**ADB 可视化客户端 + 配套 MCP 服务** —— 在桌面客户端里管理 Android 设备、截图、触控、装应用、传文件、跑 shell、看 logcat；ZCode / Cursor / Codex 等 AI 编码工具经 MCP 调用同一套 adb 能力，截图与命令流水同步显示在客户端内。

> **当前状态（v0.2.0，2026-12-11）**：桌面客户端为 **WinUI3**（`apps/winui`），发布包 39 MB（[Releases](https://github.com/xyztony999/adbdeck/releases) 可下载）。原 Electron 客户端经 41 项功能逐项等价对照后**退役**（冻结于 `apps/desktop`，[ADR-021](profiles/adbdeck/workspace/knowledge/design-decisions/index.md)）。配套开源数据集：[android-app-labels](https://github.com/xyztony999/android-app-labels)（包名 ↔ 本地化启动器标签，CC BY 4.0）。

## 功能

| 功能域 | 桌面客户端 | MCP 工具 |
|--------|:---:|:---:|
| 设备管理：USB、Android 11+ 无线调试（配对码 / 二维码）、`adb tcpip`、无线服务发现 | ✓ | ✓ |
| 截图与触控：点按 / 滑动 / 输入文字 / 按键 | ✓ | ✓ |
| 应用与文件：装卸 / 启停、显示名自动解析（本地持久缓存）、push / pull、目录浏览 | ✓ | ✓ |
| 终端与日志：shell 可视化与历史、logcat 实时过滤 | ✓ | ✓ |
| 活动流水：客户端与 MCP 两来源的截图、命令统一展示 + 截图墙 | ✓ | — |
| MCP 接入：一键注册到 ZCode / Cursor / Codex（写前备份）+ 配置片段导出 | ✓ | — |
| 系统属性：常见属性中文名 + 分组（13 组） | ✓ | ✓ |

## 架构

```
开发者 ──▶ WinUI3 客户端（apps/winui/WinClient）──ws──▶ sidecar（Node 宿主）──┐
                                                                           ├──▶ 共享核心 @adbdeck/core ──▶ adb ──▶ 设备
AI 代理 ──stdio──▶ MCP 服务（adbdeck-mcp）────────────────────────────────┘
                     │
                     └──ws://127.0.0.1（loopback + token，尽力而为）──▶ 客户端「活动流水」
```

- **共享核心**是全部 adb 能力的唯一实现（纯 Node、零运行时依赖）；MCP 服务是独立进程，客户端没开也能用。
- **WinUI3 客户端不碰 adb**：只做呈现与通道客户端，设备能力都在 sidecar 进程里的共享核心实现。
- **adb 是设备状态的事实源**：客户端只持久化用户配置（已配对设备、adb 路径、显示名缓存），不缓存设备状态。

| 目录 | 内容 |
|------|------|
| `packages/core` | `@adbdeck/core`：执行器抽象（可注入 fake）、设备 / 无线 / 配对 / 截图 / 输入 / 应用（含 APK 显示名区间读解析）/ 文件 / shell / logcat、属性标注、稳定错误码 |
| `packages/mcp-server` | `@adbdeck/mcp-server`（bin `adbdeck-mcp`）：23 个 stdio 工具（zod schema 单一事实源）+ 本地同步通道客户端 |
| `apps/winui` | **WinUI3 客户端**（Windows App SDK 1.6 / .NET 8）：全部页面 + 通道客户端，内含 Node **sidecar**（核心宿主：hub 服务端、配置存储、MCP 注册器、发现注册表） |
| `apps/desktop` | Electron 旧客户端——**已退役冻结**（不再改动，历史参照） |
| `profiles/` | ai-project-engine 的业务 / 技术栈 profile：知识库、设计文档（BA/AA/FL、PRD、契约、PageSpec）、门控报告、ADR |

## 运行发布版

从 [Releases](https://github.com/xyztony999/adbdeck/releases) 下载安装包 `adbdeck-setup-vX.Y.Z.exe`，双击安装（开始菜单 / 桌面快捷方式；**缺失的 .NET 8 桌面运行时与 Windows App SDK 1.6 运行时会自动下载安装**）。偏好便携使用可下 `adbdeck-winclient-vX.Y.Z.zip`，解压直接运行。

**运行时前置**（框架依赖发布，不打包运行时）：

| 组件 | 说明 |
|------|------|
| [.NET 8 桌面运行时](https://dotnet.microsoft.com/download/dotnet/8.0) | `shared/Microsoft.WindowsDesktop.App 8.x` |
| [Windows App SDK 1.6 运行时](https://learn.microsoft.com/windows/apps/windows-app-sdk/downloads) | `Microsoft.WindowsAppRuntime.1.6`（缺了启动会弹官方安装提示） |
| Node.js ≥ 22 | sidecar 进程（未随包；确保 `node` 在 PATH） |
| [Android platform-tools](https://developer.android.com/tools/releases/platform-tools) | `adb` 在 PATH 或 `ANDROID_HOME` 下 |

## 从源码构建

```bash
git clone https://github.com/xyztony999/adbdeck.git
cd adbdeck
pnpm install --frozen-lockfile   # node 依赖（包管理器为 pnpm 12，需 Node ≥ 22；版本由根 package.json 的 packageManager 钉住）
pnpm run build:server   # core → mcp-server（sidecar 运行与测试都要这份 dist）
pnpm test               # vitest：core + mcp-server 413 用例（离线，不连设备）
pnpm run typecheck      # 两包类型检查

dotnet build apps/winui/WinClient/WinClient.csproj -p:Platform=x64
dotnet test apps/winui/WinClient.Tests/WinClient.Tests.csproj -p:Platform=x64   # 202 用例
node --test --test-concurrency=1 apps/winui/sidecar/test/*.test.mjs             # 86 用例

dotnet publish apps/winui/WinClient -c Release -r win-x64 --self-contained false -o apps/winui/publish
```

CI（GitHub Actions，`ci.yml`）在每次 push / PR 上跑同一套门禁；打 `v*` 标签（`release.yml`）自动构建客户端并附到 Release。

> 环境要求：构建需 **.NET 8 SDK** 与 Windows；客户端单测不启动窗口、不连设备。CI 的 dotnet test 前会从 NuGet 缓存安装 Windows App SDK 1.6 运行时（框架依赖下测试宿主 bootstrap 需要）。

## 接入 AI 编码工具

**方式一（推荐）**：启动客户端 → 「MCP 接入」页 → 选择工具 → 一键注册。注册器写入前会生成带时间戳的备份，只增改 `adbdeck-mcp` 这一条，保留你在配置里的其它内容；失败自动回滚。同一页也能复制配置片段手动粘贴。

**方式二（手动）**：先 `pnpm run build:server`，然后把下面这条加进工具的 MCP 配置（路径换成你的绝对路径）：

```json
"adbdeck-mcp": { "command": "node", "args": ["<仓库路径>/packages/mcp-server/dist/bin/mcp.js"] }
```

| 工具 | 配置文件 | 写入位置 |
|------|---------|---------|
| ZCode | `~/.zcode/cli/config.json` | `mcp.servers.adbdeck-mcp`（schema 严格，未知键会让整条服务被丢弃；不展开 `${...}`，用绝对路径） |
| Cursor | `~/.cursor/mcp.json` | `mcpServers.adbdeck-mcp` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.adbdeck-mcp]` |

### MCP 工具（23 个）

| 域 | 工具 |
|----|------|
| 设备 | `device_list_devices` `device_connect_wireless` `device_disconnect_wireless` `device_pair_wireless` `device_discover_wireless` `device_switch_tcpip` `device_switch_usb` `device_get_props` |
| 截图 / 输入 | `screen_take_screenshot`（返回 image 内容块）`input_send_tap` `input_send_swipe` `input_send_text` `input_send_key` |
| 应用 / 文件 | `app_list_installed` `app_install_apk` `app_uninstall_package` `app_start_package` `app_stop_package` `file_list_dir` `file_push_local` `file_pull_remote` |
| 终端 / 日志 | `shell_run_command` `logcat_read_lines` |

工具错误返回 `isError: true` + 稳定错误码（`{BIZ}_{OBJECT}_{ERROR}`）+ 给代理的自纠建议。

## 设计文档

设计产物在 `profiles/adbdeck/workspace/`：业务架构 / 应用架构 / 功能清单、PRD 与领域模型、核心 API / MCP 工具 / IPC 三类契约、PageSpec，D0 澄清与门控报告，以及 [ADR（含 Electron 退役决策）](profiles/adbdeck/workspace/knowledge/design-decisions/index.md)。模块状态以其中的 [INDEX.md](profiles/adbdeck/workspace/INDEX.md) 为准。

## 开发约定

- 全部 adb 调用只经 `@adbdeck/core`；MCP 服务与客户端（sidecar）不得各自 spawn adb
- 自动化测试不碰真机：adb 调用经注入的 fake 执行器隔离；客户端单测不启动窗口
- 新增运行时依赖须先落 ADR；共享核心保持零运行时依赖
- 客户端改动走 WinUI3 栈规约（`profiles/winui3/`）；`apps/desktop` 与 `profiles/electron-vue3/` 已冻结，不再接受改动

## License

[MIT](LICENSE)
