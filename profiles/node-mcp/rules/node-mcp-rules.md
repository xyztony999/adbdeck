# Node.js MCP 服务工程栈 — Gate 2 规则集

> 栈级验证规则（随栈分发；Gate 2 由 validation skill 按「引擎机制 ⊕ 栈规则 ⊕ 业务规则」分层组装执行）。
> 槽位约定：`{stack.code_root}`=后端代码根（env `BACKEND_ROOT`）；`{profile}`=业务产品名；`{ws.api}`=契约文档目录。
> 级别：CRITICAL=阻断（FAIL）；WARNING=建议（用户确认后继续）。产品级不变量见业务规则 `product-rules.md`，本表只给栈侧判定方法。

## CRITICAL

| # | 规则 | 判定方法 |
|---|------|---------|
| MC-01 | **单一核心**：全部外部命令行调用只出现在 `{stack.code_root}/core/src/`；`mcp-server/` 只做参数校验 → 调核心 → 组装结果 | `grep -rn "spawn\|execFile\|exec(" {stack.code_root}/mcp-server/src` 命中数 = 0 |
| MC-02 | **核心零运行时依赖**：`core/package.json` 无 `dependencies` | `node -p "Object.keys(require('{stack.code_root}/core/package.json').dependencies??{}).length"` 输出 0 |
| MC-03 | **测试隔离**：`core/` 与 `mcp-server/` 的测试经注入 fake runner / `InMemoryTransport` 运行，不调用真实外部命令、不连接真实设备 | review 测试文件：无真实 argv 直发的用例；测试在无设备环境可全绿 |
| MC-04 | **可独立运行**：MCP 服务启动不依赖桌面端；同步通道不可达时静默降级，工具结果不受影响 | review 启动路径无「必须连接桌面端」前置；存在 hub 不可达仍返回结果的测试用例 |
| MC-05 | **工具契约对齐**：`{ws.api}` 登记的每个 MCP 工具都在服务端注册，名称与输入字段一致 | 对照 D3 工具契约清单与 `registerTool` 调用逐条核对；差异列入报告 |
| MC-06 | **stdout 纪律**：stdio 传输下 stdout 只写协议流量；日志走 stderr 或文件 | `grep -n "console.log\|process.stdout.write" {stack.code_root}/mcp-server/src` 命中数 = 0 |
| MC-07 | **错误归一**：工具失败返回 `isError: true` + 稳定错误码 + 代理可读的处理建议；不向调用方抛未捕获异常 | review 工具错误分支；契约测试覆盖至少一条错误路径 |

## WARNING

| # | 规则 | 判定方法 |
|---|------|---------|
| MW-01 | 工具命名 `<域>_<动词>_<对象>`（snake_case），描述面向 AI 代理写清「何时用、返回什么」 | review 工具注册清单 |
| MW-02 | zod schema 单一事实源：inputSchema 由 zod 定义导出，不手写 JSON Schema | `grep -rn "inputSchema:" {stack.code_root}/mcp-server/src` 无手写对象字面量 |
| MW-03 | Node ≥ 22 API、CommonJS、路径拼接用 `path` 模块；不在业务代码写 win32 专有分支（平台差异留在 core 的平台抽象层） | grep `process.platform` 仅出现在 `core/` |
| MW-04 | 提交约定：中文 Conventional Commits（`feat(mcp): …` / `feat(core): …`），一次提交一个完整关注点 | review 提交历史 |

## 构建/测试命令（{stack.build_cmd}）

```
npm run build:server && npm run test:server    # 仓根执行
```
