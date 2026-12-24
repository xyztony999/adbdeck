# adbdeck

ADB 可视化客户端 + 配套 MCP 服务：在桌面客户端里管理 Android 设备（USB / 无线配对 / adb tcpip）、截图、触控、应用与文件、终端与 logcat；ZCode / Cursor / Codex 经 MCP 工具调用同一套 adb 能力，截图与命令流水同步显示在客户端内。

## 仓库结构

| 分区 | 位置 | 说明 |
|------|------|------|
| 共享核心 | `packages/core/` | `@adbdeck/core`：adb 进程封装与全部 adb 能力，纯 Node、零运行时依赖；MCP 服务与桌面端的唯一事实源 |
| MCP 服务 | `packages/mcp-server/` | `@adbdeck/mcp-server`（bin `adbdeck-mcp`）：stdio 传输的 MCP 工具集 + 与桌面端的本地同步通道 |
| 桌面端 | `apps/desktop/` | Electron + Vue3 + Ant Design Vue（electron-vite） |
| 技术栈 profile | `profiles/node-mcp/`、`profiles/electron-vue3/` | 栈规范包：编排 agent / Gate 2 规则 / 规约技能 |
| 业务 profile | `profiles/adbdeck/` | 知识库 + 工作区（设计产物、报告）+ 产品不变量 |

## 开发命令（仓库根执行）

```
pnpm install          # 安装全部 workspace 依赖（包管理器为 pnpm 12，版本由根 package.json 的 packageManager 钉住）
pnpm run dev          # 启动桌面端（electron-vite dev）
pnpm run build        # core → mcp-server → desktop 全量构建
pnpm run build:server # 后端栈构建门禁的前半段
pnpm run build:desktop# 前端栈构建门禁的前半段
pnpm test             # vitest 全量（server / desktop / desktop-ui 三个项目）
pnpm run typecheck    # 全量类型检查
pnpm run dist:win     # Windows 安装包（NSIS x64）
```

## 约定

- 依赖已在脚手架阶段锁定；新增运行时依赖须先落 ADR（见 `profiles/adbdeck/knowledge/design-decisions/`）
- 全部 adb 调用只经 `@adbdeck/core`；MCP 层与桌面端不得各自 spawn adb
- 自动化测试不依赖真实设备：adb 调用经注入的 fake 执行器隔离

## Profile 绑定

当前激活：**adbdeck**（business，depends: node-mcp, electron-vue3, winui3）

@profiles/adbdeck/CLAUDE.md

> 引擎各阶段执行前，按 skills 内「Profile 绑定」节完成槽位替换（manifest：profiles/adbdeck/profile.yaml）。
> 切换/摘除：/profile use <name> / /profile off
