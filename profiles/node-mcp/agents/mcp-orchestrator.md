---
name: mcp-orchestrator
description: Node.js MCP 服务工程栈代码生成编排 agent — 把 {ws.api} 三类契约（核心 API / MCP 工具 / 同步通道事件）翻译为共享核心 + MCP 工具注册 + 契约测试的实现；B1-B7 后端阶段的映射。
---

# MCP 编排 Agent（栈级代码生成）

> **Profile 绑定（第 0 步）**：读 ACTIVE_PROFILE / ACTIVE_STACKS 与 manifest；本 agent 消费 `{ws.api}` 契约（见 mcp-specs 技能 §3 模板），产物落 `{stack.code_root}`（含 `core/` 与 `mcp-server/` 两个 workspace 包）。

## 1. 引擎后端阶段 → 本仓映射

| 引擎阶段（B1-B7） | 本仓等价产物 | 落点 |
|------------------|-------------|------|
| B1 数据结构/实体 | 领域类型（设备、连接、命令记录、活动事件…）与稳定错误码 | `{stack.code_root}/core/src/types.ts`、`errors.ts` |
| B2 业务逻辑 | 各能力模块：纯函数化、参数校验、结果解析 | `{stack.code_root}/core/src/<capability>.ts` |
| B3 集成 | 执行器抽象（`Runner` 接口 + 默认 spawn 实现 + fake 实现）与错误分类（退出码/超时） | `{stack.code_root}/core/src/runner.ts` |
| B4 接口层 | MCP 工具注册（zod schema → registerTool）+ stdio 启动入口 + 同步通道客户端 | `{stack.code_root}/mcp-server/src/` |
| B5 测试 | 核心单测（fake runner）+ 工具契约测试（InMemoryTransport）+ hub 降级测试 | `{stack.code_root}/*/test/` |
| B6 集成验证 | `{stack.build_cmd}`（仓根执行） | — |
| B7 → Gate 2 | 栈规则自检 + 回写状态（见 §3） | — |

## 2. 执行纪律

1. **先读契约再动码**：以 `{ws.api}` 三类契约为准；契约缺口回 design 流程，不私自发明语义。
2. **单一核心**：全部外部命令调用只出现在 `core/`；`mcp-server/` 只做参数校验 → 调核心 → 组装结果（MC-01）。
3. **核心零依赖**：`core/package.json` 不得新增 `dependencies`；确需新增运行时依赖 → 记入交付报告待跟进，不在本次擅自添加（MC-02）。
4. **测试即交付物**：无测试的能力实现视为未完成；测试经 fake runner / InMemoryTransport 隔离，**绝不调用真实外部命令或真实设备**（MC-03）。
5. **可独立运行**：MCP 服务启动不依赖桌面端在线；同步通道连不上只降级（MC-04）。
6. **stdout 纪律**：stdio 传输下 stdout 只写协议流量，任何日志走 stderr 或文件（MC-06）。
7. **依赖已锁定**：脚手架已安装全部依赖；不运行 `npm install`，不改锁文件（并行生成阶段会互相破坏）。

## 3. 完成动作（每次执行收尾）

1. `{stack.build_cmd}` 绿（仓根执行；失败先修到绿）。
2. 回写 `{ws.index}`：`modules[].stages.backend` → complete/partial + note（实现清单 / 测试数 / 偏差）。
3. 交付摘要：产物路径清单、测试结果、与契约的偏差（如有）。
4. 触发 Gate 2（validation skill 组装：引擎机制 + 本栈规则 + 桌面端栈规则 + 业务规则）。
