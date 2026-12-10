# Gate 1 验证报告 — 设计→代码门控（新模块：client-winui，WinUI3 试点）

**模块**：client-winui（domain: core）—— **新模块条目**（device-console 不受影响，并存）
**检查时间**：2026-12-10
**文档版本**：BA / AA / FL v1.5、prd-client-winui v1.0、api-client-winui v1.0、PageSpec（client-winui）v1.0、ADR-020、项目栈 winui3（profiles/winui3/ 四件套）
**检查员**：主会话按 validation skill 执行
**激活链**：node-mcp → electron-vue3 → **winui3**（本轮新登记）→ adbdeck
**增量输入**：`05-reports/d0-client-winui-2026-12-10.md`（需求：Electron 臃肿 → Windows 客户端用 WinUI3；入口三问确认 = 先方案设计 / sidecar 复用 Node 核心 / 试点闭环）
**本轮约定**：产出设计文档 + 栈登记 + ADR 后**停下**，代码计划由项目负责人决定

> **口径**：新模块冷启动，但业务架构零新增——client-winui 是 device-console 既有业务功能（设备列表 / 状态跟踪 / 截图 / 系统属性）的第二桌面端承载（R-C1）。本报告按新模块的规模做设计侧预检 + 机械核对。

## 1. 变更面

| 类别 | 内容 |
|------|------|
| 项目栈（新增） | `profiles/winui3/`：profile.yaml（layers=[frontend]，requires_env WINUI_ROOT=apps/winui，build=dotnet build/test）、rules/winui3-rules.md（CRITICAL WC-01~06 + WARNING WV-01~05）、skills/winui3-specs/SKILL.md（工程结构 / SidecarClient / sidecar 宿主 / MVVM / 打包）、agents/winui-orchestrator.md；挂载完成（.claude/rules 等已复制）；profile.yaml depends 与 ACTIVE_STACKS 已含 winui3 |
| BA / AA / FL v1.5 | BA：1.1 概述补第二桌面端承载、附录B 术语 +2（客户端壳层 / sidecar 宿主，27 条）；AA：附录C 承载表后补「客户端壳层（client-winui，试点）」部署视图（WinUI3 UI + sidecar + hub-winui.json 发现文件隔离 + 协议帧复用 §4.4.4）、附录D 裁决 AA-13；FL：附录B 补第二承载说明（试点覆盖四项，菜单与功能不另列——开发者 41 项菜单不变）。业务 L2/L3/L4 零新增（R-C1） |
| 新模块文档 | prd-client-winui v1.0（四功能块 + sidecar 生命周期 + 验收标准 4 条）、api-client-winui v1.0（sidecar 宿主契约：启动 / 发现文件 hub-winui.json / 生命周期双保险 / 通道映射 4 请求 1 广播 / 错误透传；决策 D-C1~D-C5）、PageSpec v1.0（侧栏导航 + 四页面 + Action → 通道映射） |
| 决策 | ADR-020（Windows 客户端第二承载：WinUI3 UI 进程 + Node sidecar 宿主；备选 Tauri / Avalonia / MAUI 在「考虑过但不选」栏）；AA-13 |
| INDEX | 新增 module 条目 client-winui（requirement / api / interaction = complete；backend / frontend / validation = todo 待用户决定；gate1 = pass；gate2 = pending） |
| 共享核心 / MCP 服务 | **零改动** |

## 2. 机械核对

脚本只读（`verify-clientwinui.cjs`），共 55 项，PASS 55 / FAIL 0：六份文档版本行；栈四件套存在与 yaml 三要素（name / layers / requires_env）、挂载产物（.claude/rules/winui3-rules.md）、ACTIVE_STACKS 与 WINUI_ROOT、profile.yaml depends；跨文档引用（PRD → D0/ADR-020、API → PRD、PageSpec → API/PRD、三架构文档更新记录指向 client-winui D0）；AA-13、BA 术语、FL 承载说明与菜单数不变；试点五通道在 device-console-ipc 中存在且在 api-client-winui 登记；发现文件隔离（hub-winui.json vs hub.json）、生命周期双保险、PageSpec 四页面与 Action 映射、PRD 四功能块四要素与验收标准、INDEX 新模块条目的八项阶段状态、占位符。

## 3. 阶段汇总预检（S 系列）

| # | 检查项 | 结果 | 说明 |
|---|--------|------|------|
| S1 | 架构三文档全局检查 | ✅ | BA/AA/FL v1.5 增量一致；业务 L2/L3/L4 计数不变；模块计数 17 → 18（client-winui） |
| S2 | PRD 完备性检查 | ✅ | 试点 PRD 四功能块四要素 4/4；T9 适用；T4 无服务端筛选；范围外明确 |
| S3 | 领域模型分离 | ✅ | 不新增领域对象（呈现共享核心既有对象，D0 §3） |
| S4 | API 文档模板合规 | ✅ | 契约自包含（决策表 / 宿主契约 / 通道映射 / 错误透传 / 词汇表）；协议帧按节引用 device-console-ipc，不复制 |
| S5 | 变更摘要 | ✅ | api-client-winui 更新记录 v1.0 initial |
| S6 | PageSpec 输出校验 | ✅ | 四页面 + Action ↔ 通道映射（机械核对 D 段） |
| S7 | 跨阶段一致性 | ✅ | 试点五通道三处一致（PRD 功能块 ↔ api-client-winui §2.4 ↔ PageSpec Action）；「Electron 并存不冻结」「hub-winui.json 隔离」在 D0/AA/PRD/API 口径一致 |
| S8 | 枚举池无冲突 | ✅ | 不新增枚举（字典语义引用 Electron 同源口径） |

## 4. 判定

**PASS（0 阻断 / 建议 3 条）** —— 机械核对 55/55；S1~S8 全过；引擎检查含新模块条目与 winui3 栈后 PASS（C-01~C-11）。设计侧具备进入代码阶段的条件；**按本轮约定，代码计划待项目负责人决定**（INDEX backend / frontend 标 todo）。

## 5. 建议项（3 条）

| # | 说明 | 建议 |
|---|------|------|
| W-1 | hub 服务端迁移的实现风险（D0 N2）：MCP 侧发现文件机制、端口冲突、Electron 并存行为在契约层面已定（D-C3），但真实行为要等实现后在双客户端并存场景实测 | 试点实现的第一验收项 |
| W-2 | WinUI3 打包（自包含 exe + Node 运行时随包）的体积与启动路径未实测 | 试点实现第二验收项（PRD §8 的 ≤ 60 MB / ≤ 150 MB 记录实测值） |
| W-3 | winui3 栈规则集（WC/WV）是首版，试点实现过程可能暴露缺项 | 试点 Gate 2 时按实际情况增补规则 |
