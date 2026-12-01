---
name: mcp-specs
description: Node.js MCP 服务工程栈规格 — D3 契约设计规约（共享核心 API / MCP 工具 / 本地同步通道事件三类契约）与后端栈技术事实；设计或改 MCP 工具、核心能力函数、同步通道前加载。
---

# Node.js MCP 服务工程栈规格（D3 规约入口）

> **Profile 绑定（第 0 步）**：读 `.claude/settings.json` 的 ACTIVE_PROFILE / ACTIVE_STACKS 与对应 manifest；`{stack.code_root}` ← env `BACKEND_ROOT`（相对仓根）；`{slots.*}` ← 业务 manifest slots；`{kb.*}` ← 业务知识分节；`{ws.*}` ← 业务工作区槽位；`{engine.*}` ← 引擎根/手册/工具。

## 1. 栈事实表

| 项 | 值 | 说明 |
|----|----|------|
| 运行时 | Node ≥ 22，CommonJS（`"type"` 缺省） | 主进程/服务端统一 CJS，避免 ESM/CJS 互操作问题 |
| 语言 | TypeScript 5.9，`strict` | `tsc -p tsconfig.build.json` 产出 `dist/` |
| MCP 实现 | `@modelcontextprotocol/sdk` 1.x，stdio 传输 | `McpServer` 从 `@modelcontextprotocol/sdk/server/mcp.js` 导入（`server/index.js` 只有底层 `Server`）；契约测试用 `@modelcontextprotocol/sdk/inmemory.js` 的 `InMemoryTransport`；zod 4 定义 inputSchema（单一事实源，自动转 JSON Schema） |
| 测试 | vitest 4（`server` 项目，node 环境） | 核心单测经注入 fake 执行器；MCP 工具契约测试经 SDK `InMemoryTransport` |
| 仓库形态 | npm workspaces：`{stack.code_root}/core`（共享核心，零运行时依赖）+ `{stack.code_root}/mcp-server`（MCP 服务，bin） | 核心被 MCP 服务与桌面端共用（单一核心） |
| 构建命令 | `{stack.build_cmd}`（仓根执行） | `npm run build:server && npm run test:server` |

## 2. 结构规约

| 分区 | 职责与约束 |
|------|-----------|
| `{stack.code_root}/core/src/` | **唯一能力核心**：外部命令行工具的进程封装、结果解析、错误分类、平台抽象；纯函数化、UI 无关、不依赖任何运行时包 |
| `{stack.code_root}/core/src/runner.ts` | 执行器抽象（`Runner` 接口）：`spawn` 可注入；测试注入 fake 实现，**测试永不触碰真实外部命令** |
| `{stack.code_root}/core/test/` | 核心单测：每个能力模块至少覆盖成功路径 + 一条错误路径 |
| `{stack.code_root}/mcp-server/src/tools/` | MCP 工具注册：每个工具一个文件或按对象分组；只做「参数校验 → 调核心 → 组装结果」，不含业务逻辑 |
| `{stack.code_root}/mcp-server/src/bin/` | stdio 启动入口：**stdout 只写协议流量**，日志一律 stderr |
| `{stack.code_root}/mcp-server/src/hub/` | 本地同步通道客户端：向桌面端（在线时）推送活动事件；离线静默降级 |
| `{stack.code_root}/mcp-server/test/` | 工具契约测试 + hub 降级测试 |

## 3. D3 产物：三类契约模板（{ws.api} 落盘格式）

本栈的「API 设计」= **三份契约**，登记在 `{ws.api}/<module>-mcp.md`，按下列模板逐条填写：

### 3.1 核心能力契约（core API）

```markdown
## core.<capability>(<params>) → Promise<Result>
- 用途：（一句话；引用 {kb.business-concepts} 对象）
- 参数：| 名称 | 类型 | 必填 | 说明 |
- 返回：Result 结构表（字段 | 类型 | 说明）
- 错误：稳定错误码（{BIZ}_{OBJECT}_{ERROR}）→ 触发条件
- 副作用：调用的外部命令（argv 全量）、超时（ms）、是否产生活动事件
- 平台注意：win32 / posix 差异（如有）
```

### 3.2 MCP 工具契约

```markdown
## tool.<name>
- 用途：（面向 AI 代理的一句话：何时该调用它）
- 输入 schema：| 字段 | 类型 | 必填 | 说明 |
- 输出：content 块构成（text / image）+ 结构化结果字段
- 错误：isError + 错误码与可读信息（代理能据此自纠）
- 副作用：对应 core 能力；是否向桌面端推送活动事件
```

### 3.3 本地同步通道事件契约

```markdown
## hub.event.<type>
- 触发：core 能力 / MCP 工具调用 / 桌面端操作
- 方向：MCP 服务 → 桌面端（WebSocket，loopback + token）
- 载荷：| 字段 | 类型 | 说明 |
- 降级：桌面端离线时的行为（必须静默，不影响工具返回）
```

## 4. 契约暴露点（跨栈对齐）

- 核心函数签名是 MCP 服务与桌面端的**唯一契约**：签名变更 → 桌面端 IPC 层需同步评估（见桌面端工程栈规格）
- 新增 MCP 工具 → 同步通道事件类型与桌面端「操作流水」展示需同步评估
- 枚举（状态/类型字段）一律引用 `{conv.enum_pool}`，不在代码或文档内联定义

## 5. 验证

Gate 2 按本栈规则集（`{stack.validation.rules}`）执行；构建验证命令：`{stack.build_cmd}`。
