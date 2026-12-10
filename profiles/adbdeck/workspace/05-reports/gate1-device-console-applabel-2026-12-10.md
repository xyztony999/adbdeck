# Gate 1 验证报告 — 设计→代码门控（增量：应用显示名按需）

**模块**：device-console（domain: core）—— 增量，不新建模块条目
**检查时间**：2026-12-10
**文档版本**：BA / AA / FL v1.4、PRD v1.5、`device-console-mcp.md` v1.8、`device-console-ipc.md` v1.5、PageSpec v1.8、ADR-019（领域模型不动）
**检查员**：主会话按 validation skill 执行（只查不改设计结论）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**增量输入**：`05-reports/d0-device-console-applabel-2026-12-10.md`（需求：应用列表的应用名与包名相同是 v1 设计（D2-9）；用户选择按需单个——点按行内入口后由核心拉取 base.apk 解析显示名；MCP 不新增工具）
**WARN 策略**（来自入口计划确认）：WARN 继续并记录

> **增量口径**：本报告只对本次变更涉及的内容做全量复核；未变更章节沿用 `gate1-device-console-2026-12-01.md`、`gate1-device-console-wireless-2026-12-09.md`、`gate1-device-console-sysprops-2026-12-10.md` 的结论。

## 0. 变更面

| 文档 | 变更 |
|------|------|
| BA / AA / FL v1.4 | L4 2.2.2.1「应用列表查看」业务说明补按需显示名；C-05 / C-05-01 功能说明补 `core.apps.label`（拉取 + 纯 JS 解析）；两端视图 C-05-01 新增「应用显示名」菜单行（开发者 40 → 41 项菜单，L2/L3/L4 数量不变 3/12/32）；AA-12；附录B 术语 +1（应用显示名，25 条）；附录C 模块承载表 C-05 行同步 |
| PRD v1.5 | 4.2.4 的处理 / 输出 / 异常路径 / 规则补 `core.apps.label`；5.2 映射 +1 行；D2-17（按需单个、会话缓存、不持久化；D2-9 的 name 取包名不变）；功能块四要素保持 |
| MCP 契约 v1.8 | 1.3 D-14；4.4.1 #15a（`core.apps.label`，无对应工具——桌面端专用）；4.4.2 新增 `core.apps.label` 块（返回内联 `AppLabel = { package; name }`，非领域对象）；3.4.2 错误码 +4（APP_LABEL_*，73 → 77）；3.4.3 常量 +2（APK 拉取上限 300 MB、解析超时 30 s）；6.1 v1.8 行；附录B.2 API-16 |
| IPC 契约 v1.5 | 4.4.2 新增 `ipc:apps.label`（serial + pkg → `{ package, name }`）；请求通道 48 → 49（3.x 资源表、5.1 清单、操作权限矩阵同步）；无新广播；6.1 v1.5 行；附录B.2 IPC-16 |
| PageSpec v1.8 | 4.4 区块 A 应用名列改为「默认包名、点按经 apps.label 获取显示名」；操作表 +1 行「获取显示名」（含 APP_LABEL_NOT_FOUND / PARSE_FAILED / FAILED+TIMEOUT 三种错误文案）；输入行同步 IPC v1.5 / MCP v1.8 / PRD v1.5 / FL 41 项菜单 |
| 枚举池 | 不变（无新枚举）；领域模型 / 对象模型不变（`AppLabel` 是能力返回的内联结构，与 `ConnectResult` 同类） |
| 代码（设计期产物） | `packages/core/test/fixtures/fixture.apk`、`fixture-literal.apk`——真实 aapt2（SDK build-tools 36.0.0）生成的最小 APK：前者 label 为 @string 资源引用（默认配置 "ADBDeck Fixture" + zh-CN 配置 "ADBDeck 夹具（中文）"，package com.adbdeck.fixture / versionCode 7 / versionName 1.2.3），后者 label 为 manifest 字面量 |

## 1. 机械核对

脚本只读（`verify-applabel.cjs`），共 70 项，PASS 70 / FAIL 0：七份文档的版本与日期、相互引用（PageSpec ↔ IPC v1.5 / MCP v1.8 / PRD v1.5 / FL 41 项菜单）、计数（IPC 请求通道 49、错误码 77 无重复、4.4.1 清单 28 行含 9a / 15a、开发者菜单 41）、语义一致性（PRD 旧规则句已替换、`apps.list` 不返回显示名、`AppLabel` 内联非领域对象、领域模型无 AppLabel、AA-12 与 ADR-019 一致）、界面交互（PageSpec 应用名列 / 操作表 / 错误文案、FL 两端菜单行与两棵树、BA 术语表）、占位符、夹具（aapt2 badging 复核两个夹具的 label 与包名版本）。

## 2. 检查项摘要

| 层 | 结果 | 说明 |
|----|------|------|
| G1-G5 | 5/5 | 领域对象不新增（G4：AppInfo 字段不变，AppLabel 为内联返回结构）；G5 关联沿用应用管理 |
| T1-T9 | 适用全过 | T4 不涉及（单点查询无筛选维度）；T7 映射（pm path → pull → 解析链）已写入 PRD 5.2；T9 四要素齐全（33 个功能块含增强后的 4.2.4） |
| CH3-013~016 | ✅ | 无新枚举引用；错误码 77 个无重复（脚本核对）；常量 +2 已登记 |
| CH4-033/035/043/045 | ✅ | 能力 #15a 标注「无对应工具」（28 个能力 ↔ 23 个工具，映射表显式）；请求 / 返回结构逐字段 |
| CH4-049~065 | ✅ | 无枚举字段；`AppLabel` 不内联枚举值 |
| GL-001a/004/021 | ✅ | 7 份文档头版本与日期一致、更新记录最新条目不晚于文档头日期；领域对象总览不变；无新枚举引用 |
| CT-001~004 | ✅ | PageSpec 操作表新增 apps.label ↔ IPC 新通道 `ipc:apps.label`（请求 `{ serial, pkg }` ↔ `serial: string；pkg: string`）；无契约外 Action；通道 49 双侧一致 |
| S1-S8 | ✅ | 计数（菜单 41、通道 49、错误码 77）在各文档一致；两棵树与第二部分逐项一致；跨阶段「MCP 无工具、会话缓存不持久化」口径一致 |
| IPC 6.3 版本号规则 | ✅ | `interface_added` → 次版本（IPC v1.4 → v1.5；MCP v1.7 → v1.8） |

## 3. 判定

**PASS（0 阻断 / 0 建议）** —— 机械核对 70/70；错误码、通道数、菜单数在七份文档一致；契约对齐无缺口；夹具为真实 aapt2 产物且测试不依赖 SDK（P-06）。具备进入代码阶段的条件：工作流执行后端（核心 ZIP/AXML/ARSC 解析 + `core.apps.label` + 夹具测试）‖ 前端（通道 / store / 应用页）→ Gate 2。

**待复核（不阻塞）**：D0 R-N3 的「默认配置解析」口径（aapt2 badging 取首个 label；实现的取法待真机与夹具用例固定）；夹具只覆盖 label 的两条解析链，资源混淆 / 加密的失败路径只有单测造数。
