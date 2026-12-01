# architecture-choices — 架构与技术选型

## 结构分层

| 分区 | 位置 | 说明 |
|------|------|------|
| 共享核心 | `packages/core/src/`（`@adbdeck/core`） | UI 无关：执行器抽象、设备/连接/截图/触控/应用/文件/日志各能力模块、错误码、活动事件；**零运行时依赖**，唯一事实源（ADR-001） |
| MCP 服务 | `packages/mcp-server/src/`（`@adbdeck/mcp-server`，bin `adbdeck-mcp`） | 工具注册（zod schema）+ stdio 入口 + 本地同步通道客户端；只做参数校验 → 调核心 → 组装结果 |
| 桌面客户端 | `apps/desktop/src/`（`adbdeck-desktop`） | `main/`（IPC、同步通道服务端、事件总线、设置持久化）+ `preload/`（contextBridge 桥）+ `renderer/`（Vue3 + AntD 视图） |
| 技术栈 profile | `profiles/node-mcp/`（后端栈）、`profiles/electron-vue3/`（桌面端栈） | 栈规范包：编排 agent / Gate 2 规则 / 规约技能 |
| 业务 profile | `profiles/adbdeck/` | 知识库 + 工作区（设计产物、报告）+ 产品不变量 |
| 引擎 | ai-project-engine 插件（插件模式） | 引擎根 = 插件 payload（含 engine-manifest.json）；本仓不持有引擎核心，挂载产物落 `.claude/` |

## 进程与通信拓扑

```
开发者 ──▶ 桌面客户端（Electron 主进程 + 渲染层）──┐
                                                  ├──▶ 共享核心 @adbdeck/core ──▶ adb ──▶ 设备
AI 代理 ──stdio──▶ MCP 服务（adbdeck-mcp）────────┘
                       │
                       └──ws://127.0.0.1（loopback + token，尽力而为）──▶ 客户端「活动流水」
```

## 技术栈版本表

| 组件 | 版本约束 | 说明 |
|------|---------|------|
| Node | ≥ 22（开发机 22.22） | 开发与 MCP 服务运行时 |
| TypeScript | 5.9（`strict`） | 三包统一；渲染层经 vue-tsc |
| Electron | 45（electron-vite 5 / Vite 7） | 主进程 CommonJS；NSIS x64 打包经 electron-builder 26 |
| Vue / UI | Vue 3.5 / ant-design-vue 4.2 / Pinia 3 / Vue Router 4 | 暗色主题优先 |
| MCP | `@modelcontextprotocol/sdk` 1.x + zod 4 | stdio 传输 |
| 测试 | vitest 4（server / desktop / desktop-ui 三项目）+ happy-dom | 全部离线：fake 执行器、InMemoryTransport |
| 依赖纪律 | 共享核心零运行时依赖；其余依赖已在脚手架锁定（ADR-013） | 新增须 ADR |
