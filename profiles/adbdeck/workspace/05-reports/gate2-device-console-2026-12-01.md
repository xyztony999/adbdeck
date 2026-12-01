# Gate 2 验证报告 — 代码→交付门控

**模块**：device-console（domain: core）
**扫描路径**：`D:/Project/adbdeck/packages`（core/ + mcp-server/）、`D:/Project/adbdeck/apps/desktop`（src/main、src/preload、src/shared、src/renderer/src、test）
**扫描时间**：2026-12-01 21:24（UTC+8）—— **第 2 次执行**（修复第 1 轮后的全量重跑；第 1 次 21:13 判定 FAIL）
**检查员**：交付检查员（只查不改；本次仅重写本报告与更新 `INDEX.md`）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**判定口径**（来自本次 ask）：CRITICAL 条目任一违反 → FAIL；仅 WARNING 条目有问题 → WARN；全过 → PASS
**确定性检查结果**（来自 ask，非本检查员复跑）：build=0、test=0、typecheck=0。本轮 ask 未提供覆盖率运行结果 → 覆盖率数值未验证

> **异栈说明**：validation skill 的 BE-01~34 / FE-001~141 清单按「Java 业务单据系统」设计，本激活栈不适用；等价检查以 `node-mcp-rules.md`（MC/MW）、`electron-vue3-rules.md`（EC/EW）、`product-rules.md`（P）的判定方法为准，引擎机制条目取 `engine-rules.md` 的 ER-04 与 GR-01~06。不适用清单见文末。

---

## 本轮改动与 CRITICAL 复核

**改动集**（`find … -newer <上一轮报告>`：以上一轮报告落盘时间 21:13 为界，源码/测试/配置中晚于它的文件仅 4 个）：

| 文件 | mtime | 改动 |
|------|-------|------|
| `apps/desktop/src/main/services/activity-bus.ts` | 21:19:10 | 新增装配函数 `connectActivityBroadcast(bus, broadcast)`（`:123-124`）= `bus.subscribe((event) => broadcast('ipc:event.activity', event))`；文件头注明职责边界（`:3`） |
| `apps/desktop/src/main/index.ts` | 21:19:22 | `:12` 导入 `connectActivityBroadcast`；`:60-63` 创建总线后**先于** HubServer（`:66`）与 CoreManager（`:81`）调用装配；`:172` 在 `before-quit` 退订 |
| `apps/desktop/test/activity-wiring.test.ts` | 21:19:53 | **新增**装配级测试 6 条（本机事件 / hub 截图帧 / hub 命令帧 / 退订 / 两来源顺序 / CoreManager→总线→广播） |
| `apps/desktop/test/core-manager.test.ts` | 21:20:01 | 注释改为职责边界说明（`:8-9`）；断言未变，在新边界下为正确断言 |

其余源码、文案（`locales/zh-CN.ts`）、视图、`shared/*`、契约文档、依赖清单、git 状态均未改动。

**C-01（EC-06 / P-05(b)）复核：已修复。** 链路「hub 事件 / 核心事件 → 主进程广播 → 渲染层 store」逐跳核实：

| 跳 | 证据 | 核实方式 |
|----|------|---------|
| ① hub 帧 → 总线 | `main/services/hub-server.ts:256-257` `decodeHubFrame` → `this.options.bus.publish(event)`（未改动） | 本轮 grep |
| ①′ 核心事件 → 总线 | `main/services/core-manager.ts:45` `core.events.on((event) => bus.publishLocal(event))`（未改动） | 本轮 grep |
| ② 总线 → `ipc:event.activity` | `main/services/activity-bus.ts:123-124` `bus.subscribe((event) => broadcast('ipc:event.activity', event))` | 本轮完整重读 |
| ③ 生产装配调用点 | `main/index.ts:63` `const disconnectActivity = connectActivityBroadcast(bus, broadcast)`，位于 HubServer / CoreManager 创建之前；`:172` 退出退订 | 本轮完整重读 |
| ④ 广播实现 | `main/index.ts:54-58` `win.webContents.send(channel, payload)`，类型为 `Broadcast`（载荷 `IpcEventMap['ipc:event.activity'] = ActivityBroadcast`，`shared/channels.ts:238`） | 本轮 grep |
| ⑤ preload 白名单 | `preload/index.ts:18-27` `on` 只放行 `EVENT_CHANNEL_SET`（含 `ipc:event.activity`，`shared/channels.ts:95`） | 本轮 grep |
| ⑥ 渲染层订阅 | `api/host.ts:14` `onActivity` → `subscribe('ipc:event.activity')`；`stores/activity.ts:91-94` `init()` | 上一轮完整阅读，文件未改动 |
- 本轮 `grep -rn "bus\.subscribe\|connectActivityBroadcast\|ipc:event\.activity" apps/desktop/src/main apps/desktop/src/preload apps/desktop/src/shared` → 命中 `index.ts:12,61,63`、`activity-bus.ts:1,3,119,120,123,124`、`channels.ts:95,238`（上一轮同一命令在 main 中只有 `channels.ts` 两处）。
- 装配级测试：`npx vitest run --project desktop apps/desktop/test/activity-wiring.test.ts apps/desktop/test/core-manager.test.ts` → **2 files / 10 tests passed**（activity-wiring 6、core-manager 4）。说明：这是**定向运行两个文件**，不是全量套件；全量结果以 ask 的 test=0 为准。
- `test/core-manager.test.ts:46-49`「核心发事件后广播只有 env / devices」与 `:86`「旧实例事件不产生 `ipc:event.activity`」在新边界下是正确断言（CoreManager 只发布到总线，广播属装配层），不再是「把缺失固化为预期」。
- 残余观察（非违规）：事件在渲染层 store `init()` 订阅之前到达时会被丢弃，无回放通道——与 IPC 契约 I-10「不设查询通道、会话内内存态」一致，属已知设计。

---

## 后端规则扫描（node-mcp：CRITICAL 7 项 + WARNING 4 项）

| 编号 | 检查项 | 结果 | 违规文件 / 证据（本轮执行） |
|------|--------|------|----------------|
| MC-01 | 单一核心：`mcp-server/src` 不出现 spawn/execFile/exec( | PASS | `grep -rn "spawn\|execFile\|exec(" packages/mcp-server/src` → 0 命中；全仓 `child_process` 导入仅 `packages/core/src/runner.ts:5-6` 与测试 `packages/mcp-server/test/integration.test.ts:1` |
| MC-02 | 核心零运行时依赖 | PASS | `node -p "Object.keys(require('…/core/package.json').dependencies??{}).length"` → `0`；`dependencies` 键集 `core: []` |
| MC-03 | 测试隔离（fake runner / InMemoryTransport，不碰真实 adb 与设备） | PASS | `mcp-server/test/helpers.ts:1,7,12`（FakeRunner + InMemoryTransport，文件头声明不触碰真实 adb）；核心与桌面测试均经 fake 与 `mkdtempSync(tmpdir())`；新增 `test/activity-wiring.test.ts` 用真实 ActivityBus + 收集型 broadcast + fake 核心，不起窗口不连设备（`:9-10`）。说明：`core/test/runner.test.ts:9` 以 `process.execPath`（node 自身）验证 SpawnRunner，`integration.test.ts:23-26` 以 node 子进程启动 dist 且清空 PATH/ANDROID_*——真实进程但非 adb、无设备 |
| MC-04 | MCP 可独立运行；同步通道不可达静默降级 | PASS | `mcp-server/src/stdio.ts:30` 创建核心无桌面端前置；`tools-contract.test.ts:394`「MC-04：桌面端离线（无发现文件）时工具照常返回」；`test/hub.test.ts:153-220` 降级用例（上一轮阅读，文件未改动） |
| MC-05 | 工具契约对齐：名称与输入字段一致 | PASS | 契约 §4.4.3 22 ↔ §5.1 22 ↔ `TOOL_DEFINITIONS` 22，双向差集 `[]`、无重名；22 个工具字段集合与 annotations 一致（本轮重跑 `gate2-check2.mjs`，dist 21:21:39 晚于全部源文件）。细微差异见 W-08 |
| MC-06 | stdout 纪律 | PASS | `grep -rn "console.log\|process.stdout.write" packages/mcp-server/src` → 0 命中 |
| MC-07 | 错误归一：isError + 稳定错误码 + 建议；不抛未捕获异常 | PASS | `tools/index.ts:54` `return errorResult(err)`、`:93` `errorResult(validationError(parsed.error))`；`tools-contract.test.ts:381`「工具内部未预期异常 → SYS_INTERNAL_ERROR，不向调用方抛未捕获异常」 |
| MW-01 | 工具命名 `<域>_<动词>_<对象>`；描述写清何时用、返回什么 | PASS | 22 个工具均为三段 snake_case（`tools/device.ts`、`screen.ts`、`input.ts`、`apps.ts`、`files.ts`、`shell.ts`、`logcat.ts`，未改动） |
| MW-02 | zod schema 单一事实源 | PASS | `grep -rn "inputSchema:" packages/mcp-server/src` 唯一命中 `tools/index.ts:69` `inputSchema: def.schema` |
| MW-03 | `process.platform` 仅出现在 `core/` | **WARN（未处理）** | 核心之外命中 2 处：`apps/desktop/src/main/index.ts:113`（`process.platform as Platform`）、`:179`（`if (process.platform !== 'darwin') app.quit()`）。mcp-server/src 0 命中。见 W-01 |
| MW-04 | 提交约定 | 未验证 | `git -C D:/Project/adbdeck log` → `fatal: your current branch 'main' does not have any commits yet`；`git status --porcelain` 全部为 `??`（未跟踪） |

## 前端规则扫描（electron-vue3：CRITICAL 6 项 + WARNING 6 项）

| 编号 | 检查项 | 结果 | 违规文件 / 证据（本轮执行） |
|------|--------|------|----------------|
| EC-01 | 安全基线 | PASS | `main/index.ts:32-34` `contextIsolation: true / nodeIntegration: false / sandbox: true`；`preload/index.ts:34` `contextBridge.exposeInMainWorld('adbdeck', bridge)`；`grep -rn "require(\|process\.\|node:" apps/desktop/src/renderer/src` → 0 命中 |
| EC-02 | IPC 契约统一，两端签名与契约一致 | PASS | `main/index.ts:133` 逐条 `ipcMain.handle`；`main/ipc/index.ts:35,41,46,48` 启动期断言（重复注册 / 未实现 / 契约外通道）+ 统一 `failWith(toIpcError(e))`；47 请求 + 8 广播与契约一致（见「前后端接口对齐」） |
| EC-03 | 主进程不直接 spawn | PASS | `grep -rn "spawn\|execFile\|exec(" apps/desktop/src/main` → 0 命中 |
| EC-04 | 本地通道安全 | PASS | `hub-server.ts:16` `HUB_HOST = '127.0.0.1'`；`:40` `randomBytes(32).toString('base64url')`；`:47` `timingSafeEqual`；`:224-227` 来源+token 失败 → close 4001；`:234` 5 s 无 hello → 4002；`:220,:243` 帧非法 → 4003；`:200` 发现文件 `mode: 0o600`。用例 `test/hub-server.test.ts:43`「错误 token / 缺少 token 被拒绝（4001）」、`:109`「status() 不含 token」 |
| EC-05 | 测试隔离 | PASS | 桌面测试不起窗口、不连设备、写临时目录（`ipc-handlers.test.ts`、`hub-server.test.ts`、`config-store.test.ts`、`mcp-registrar.test.ts`、新增 `activity-wiring.test.ts` 均如此） |
| EC-06 | 活动流水可见：hub 事件 → 主进程广播 → 渲染层 store | **PASS（本轮修复）** | 链路已接通：`activity-bus.ts:123-124` + `main/index.ts:63,172`；装配级测试 `test/activity-wiring.test.ts` 6/6 通过（本轮定向运行）。见「本轮改动与 CRITICAL 复核」 |
| EW-01 | 暗色主题优先 | **WARN（轻，未处理）** | `App.vue:11` `theme.darkAlgorithm`；`var(--)` 60 处；13 处硬编码色值绕过变量。见 W-05 |
| EW-02 | 组件规范 | PASS | `apps/desktop/package.json` dependencies 仅 `@adbdeck/core`、`@ant-design/icons-vue`、`ant-design-vue`、`pinia`、`vue`、`vue-router`、`ws`；第二套 UI 库 0 命中 |
| EW-03 | 文案自然 | **WARN（未处理）** | emoji / 感叹号堆叠 0 命中、空洞夸赞 0 命中；场景错配与兜底系统腔见 W-02、W-06 |
| EW-04 | 产物纪律 | PASS | `.gitignore` 含 `dist/ out/ release/ coverage/`；`git status` 无产物文件；build=0（ask） |
| EW-05 | 视图结构 | PASS | 组件/store 中 `window.adbdeck` 仅出现在 `api/bridge.ts:1` 注释；`gate2-check2.mjs` 扫描渲染层直写桥文件 → `[]` |
| EW-06 | 提交约定 | 未验证 | 同 MW-04 |

## 业务规则扫描（product-rules：P-01~P-10，全部 CRITICAL）

| 编号 | 不变量 | 结果 | 证据（本轮执行） |
|------|--------|------|----------------|
| P-01 | 单一核心 | PASS | MC-01 / EC-03 grep 0 命中；`child_process` 仅 `core/src/runner.ts` |
| P-02 | MCP 可独立运行 | PASS | MC-04 证据 |
| P-03 | 只持久化用户配置 | PASS | `config-store.ts:13-15` 仅 settings.json / profiles.json / pairings.json（+ hub.json）；主进程与渲染层 `localStorage\|sessionStorage\|indexedDB` → 0 命中 |
| P-04 | 配置写入先备份 | PASS | `mcp-registrar.ts:228` 写前校验 → `:238` 备份 `copyFile` → `:245` 原子写 → `:247,:255` 失败回滚；用例 `test/mcp-registrar.test.ts:90,193,218,249` |
| P-05 | 截图与命令双投递 | **PASS（本轮修复）** | (a) `mcp-server/src/tools/screen.ts:40-56` image 块 + `hub.push`；(b) hub 帧 → `hub-server.ts:256-257` → `activity-bus.ts:124` → `main/index.ts:63` 广播 → 渲染层；装配级测试 (b)「hub 截图帧…png 为 Uint8Array」、(b′)「hub 命令帧…经 ipc:event.activity 到达」 |
| P-06 | 测试不碰真机 | PASS | MC-03 / EC-05 |
| P-07 | 平台差异留在核心 | PASS（实质；口径需裁决） | 路径/换行/可执行名/配置目录全部在 `core/src/platform.ts`；MCP 层与渲染层 `process.platform` 0 命中；桌面主进程 2 处（`index.ts:113` 取值、`:179` darwin 窗口生命周期）均非 ADR-008 所述「路径、进程、换行处理…win32 专有分支」，且核心为零依赖纯 Node 包无法承载 Electron 生命周期。字面 grep 不满足计入 MW-03（W-01）。若按「P-07 判定方法 = MW-03 grep」严格口径应视为违规，两种口径证据均已列出 |
| P-08 | v1 范围不蔓延 | PASS | 范围关键词在 `packages/core/src`、`packages/mcp-server/src`、`apps/desktop/src` 代码行 0 命中 |
| P-09 | 本地通道安全 | PASS | 同 EC-04 |
| P-10 | 依赖纪律 | PASS | `dependencies` 键集：core `[]`、mcp-server `["@adbdeck/core","@modelcontextprotocol/sdk","ws","zod"]`、desktop 同上列 7 项——与脚手架锁定集一致（`architecture-choices/index.md` L31-32），本轮无新增 |

## 引擎机制（ER-04 / GR-01~GR-06）

| 编号 | 条目 | 结果 | 说明 |
|------|------|------|------|
| ER-04 | 文案自然性 | **WARN（未处理）** | ① emoji/感叹号堆叠：`locales`、`views`、`components`、`constants` 0 命中 ② 空洞夸赞 0 命中 ③ 系统腔候选未变：W-02、W-03、W-06 |
| GR-01 | 提交前执行激活层规则扫描 | PASS（本次执行） | 全量重扫：23 项 CRITICAL + 10 项 WARNING；确定性 grep 全部重跑，4 个改动文件完整重读，未改动文件以 mtime 核实后沿用本会话内的完整阅读并以 grep 重新取证 |
| GR-02 | 编译通过 | PASS | build=0（ask） |
| GR-03 | 新增/修改接口补 E2E（本栈等价） | PASS | MCP：`tools-contract.test.ts` 26 条经 InMemoryTransport；`integration.test.ts` 3 条 stdio 子进程链路。IPC：`ipc-handlers.test.ts` 24 条。本轮新增装配级 `activity-wiring.test.ts` 6 条，补上了上一轮指出的组合装配缺口（W-11）。残余小缺口见 W-12 |
| GR-04 | 测试代码编译通过 | PASS | typecheck=0、test=0（ask） |
| GR-05 | 前后端契约逐一对齐 | PASS | 见下节；`ipc:event.activity` 本轮起在生产中实际发出 |
| GR-06 | 对齐检查须在前端完成前执行并记录 | **WARN（未处理）** | `INDEX.md` frontend.note 仍只有通道级记录；字段级对齐结论由本报告补记（W-07） |

## 测试覆盖率

| 层级 | 覆盖率 | 达标 | 说明 |
|------|--------|------|------|
| `@adbdeck/core` / `@adbdeck/mcp-server` / `apps/desktop` | 未提供 | 未验证 | 本轮 ask 未运行/未提供覆盖率；按指令未复跑全量覆盖率套件 |

**W-04 复诊**（单文件定向诊断，非全量）：`npx vitest run --project desktop-ui --coverage --coverage.reporter=text-summary --coverage.include='apps/desktop/src/renderer/src/stores/activity.ts' apps/desktop/src/renderer/src/stores/index.spec.ts` → 7 用例 6 过 1 败，「环形上限 2 000 条 / 200 张…」`× 5028ms`，`Error: Test timed out in 5000ms`。相关文件（`stores/activity.ts`、`stores/index.spec.ts`）本轮未改动，超时依旧；无覆盖率时该文件通过（ask：test=0）。`vitest.config.ts` 未配置 `coverage.thresholds`。

## 前后端接口对齐

**A. MCP 工具**（契约 §4.4.3 / §5.1 ↔ `packages/mcp-server/dist/index.js` 的 `TOOL_DEFINITIONS`，dist 21:21:39、晚于全部源文件；脚本 `gate2-check2.mjs` 本轮重跑）：

| 检查 | 结果 |
|------|------|
| 工具名 | 契约 §4.4.3 22 ↔ §5.1 22 ↔ 代码 22；双向差集 `[]`，无重名 |
| 输入字段集合 | 22/22 一致 |
| 必填/可选 | 一致（契约 `app_list_installed`、`file_list_dir` 的 `serial` 为简写、未标「必填」——契约 L929、L969；代码按其余 20 个工具的同一惯例置为必填） |
| annotations | 22/22 一致 |

**B. IPC 通道**（契约 §5.1 / §4.4.2 / §4.4.3 ↔ `shared/channels.ts` ↔ 主进程 `entry()` ↔ 渲染层 `api/`；契约文档与 `shared/*` mtime 19:11–20:18，本轮未改动）：

| 检查 | 结果 |
|------|------|
| 请求通道数 | 契约 47 / `REQUEST_CHANNELS` 47 / `IpcRequestMap` 47 / `IpcResponseMap` 47 / 主进程 `entry()` 47 / 渲染层 `invoke()` 47 |
| 广播通道数 | 契约 8 / `EVENT_CHANNELS` 8 / `IpcEventMap` 8 / 渲染层 `subscribe()` 8 |
| 差集 | 契约↔channels.ts、channels.ts↔handler、channels.ts↔渲染层 invoke/subscribe：双向全部 `[]`；无重复注册 |
| 请求载荷 / 响应 / 广播载荷 | 47 / 47 / 8 条一致。脚本对契约行内写法（嵌套对象、`a / b:` 组、`{ a; b }`）的少量假阳性本轮用 grep 重新取证：`ipc:devices.disconnect` 契约 L442 `{ host?, port?, all? }` ↔ `channels.ts:142`；`ipc:dialog.openFile` 契约 L725 ↔ `channels.ts:176`；`ipc:profiles.connect` 契约 L521 ↔ `channels.ts:203`；`ipc:mcp.register` 契约 L701 ↔ `McpRegisterResultItem` 6 字段 |
| 两端签名保证方式 | 渲染层 `api/client.ts` 与主进程 `ipc/types.ts` 均以 `shared/channels.ts` 的类型表泛型约束（typecheck=0） |

**C. 核心能力契约**：28 个能力签名与 `core/src/types.ts` `Core` 接口逐条一致（本轮核心与 MCP 源码未改动，沿用上一轮逐条核对）。

---

## 总结

**判定**：WARN

- 通过：CRITICAL 23 项中 23 项 PASS（MC 7/7、EC 6/6、P 10/10）；WARNING 10 项中 6 项 PASS（MW-01/02、EW-02/04/05）、2 项 WARN（MW-03、EW-03；EW-01 实质通过另有轻项）、2 项无法验证（MW-04、EW-06）；引擎机制 ER-04 WARN、GR-01~05 PASS、GR-06 WARN
- **CRITICAL 违规：0 项**（上一轮 C-01 已修复并经装配级测试与逐跳核实）
- WARN：12 条建议（W-01 ~ W-12；其中 W-11 已由修复解决，W-12 为本轮新增的残余小缺口）
- 覆盖率：本轮未提供、未验证；W-04 超时复诊依旧
- 状态索引：`INDEX.md` gates.gate2 → `pass`（gates 枚举为 todo/pending/pass/fail，无 warn 值；沿用 Gate 1 的映射惯例：WARN 按「继续并记录」映射为 pass 并在 note 注明）

### 建议项（WARN，12 条）

| # | 关联 | 状态 | 问题描述 | 证据位置 | 建议 |
|---|------|------|---------|---------|------|
| W-01 | MW-03 / P-07 | 未处理 | `process.platform` 在核心之外 2 处：取值（绕过核心 `platformName()`，`as Platform` 强转在非三平台时不健全）与 darwin 窗口生命周期分支（Electron 样板，非 win32/posix 路径/进程/换行差异） | `apps/desktop/src/main/index.ts:113,179`；`core/src/platform.ts:10-12` | L113 改用 `@adbdeck/core` 的 `platformName()`；L179 在 ADR-008 或栈规则中明确豁免 Electron 生命周期分支 |
| W-02 | ER-04 / EW-03 | 未处理 | `CFG_WRITE_FAILED` 统一显示「已切换，但未能保存设置」，但该码唯一抛出点被档案保存/删除、配对记录保存、设置更新共用，这些场景下文案不实 | `locales/zh-CN.ts:550`；`config-store.ts:225`；`ProfilesCard.vue:64,78,88`、`AddWirelessDialog.vue:116,155`、`PairingsCard.vue:21` | 改为中性「未能保存：…」，或由调用方按场景传入前缀 |
| W-03 | ER-04 | 未处理 | `ADB_ENV_NOT_FOUND` 建议「让开发者在客户端设置 adb 路径后重试」对 MCP 进程无效：MCP 服务不读客户端设置 | `core/src/errors.ts:98`；`mcp-server/src/stdio.ts:30`（未传 adbPath）；`grep settings\|adbPath packages/mcp-server/src` → 0 命中 | MCP 启动时读同一配置目录的 settings.adbPath，或按来源区分建议文案 |
| W-04 | 覆盖率 / 测试健壮性 | 未处理 | 覆盖率下 1 条超时（本轮复诊 5028 ms，`Test timed out in 5000ms`）。根因 O(n²)：`rememberId` 的 `seen.includes` 线性扫描 + 在 Vue 响应式数组上重复 `unshift`，被覆盖率插桩放大 | `stores/activity.ts:37-42,80-84`；`stores/index.spec.ts:64-78` | `seen` 改 `Set`；事件列表用 `shallowRef`/`markRaw`；或给该用例显式 timeout |
| W-05 | EW-01 | 未处理 | 13 处硬编码色值绕过 CSS 变量（`#0d0d0d` ×9、`#b37feb` ×2、`#1a1a1a`、`#1677ff`） | `ConsoleView.vue:227,239`、`ActivityView.vue:250`、`McpView.vue:247`、`LogsView.vue:150,165`、`ImageViewer.vue:36`、`ScreenshotCanvas.vue:151,171`、`DeviceSidebar.vue:247`、`TerminalOutput.vue:72`、`ScreenshotWall.vue:40` | 抽为 `styles/theme.css` 变量 |
| W-06 | ER-04（轻） | 未处理 | 兜底文案系统腔：「参数不合法」「操作失败：…（码）」「日志过滤参数不合法」；核心「未连接（幂等成功）」把术语写进用户可见 message | `locales/zh-CN.ts:546,578,582,584`；`core/src/devices.ts:510` | 兜底改为面向结果与下一步的句子；去掉「（幂等成功）」 |
| W-07 | GR-06 | 未处理 | 前端完成记录只有通道级对齐结论，无字段级两端对齐记录 | `INDEX.md` frontend.note | 后续在阶段 note 中显式写「GR-05 对齐：47/47 + 8/8」 |
| W-08 | MC-05 / GR-05（细微） | 未处理 | ① `ipc:apps.list` 的 `force` 核心无对应参数也无缓存，透传后被忽略 ② `app_start_package.component` 代码多 `.min(1)` ③ `TcpipResult.transport:'tcp'` 沿契约字面保留（Gate1 W-11） | `ipc/apps.ts:18-20`；`adb-core.ts:61`；`schemas.ts:100`；`core/src/types.ts:344` | 契约侧删除 `force` 或核心实现复用；schema 去掉 `.min(1)` 或契约补注 |
| W-09 | P-07 观察（v1 Windows 不受影响） | 未处理 | 配置目录两处各自解析（核心 `configDir()` vs Electron `appData`），darwin 下不一致；`node-resolver.ts` 重复了核心 `findOnPath` 的能力 | `core/src/platform.ts:29-40,66-68`；`main/mcp-paths.ts:32`；`node-resolver.ts:6` | 桌面端改调核心 `configDir()`；注册器改用 `findOnPath('node')` |
| W-10 | MW-04 / EW-06 | 未处理 | 仓内 `main` 分支尚无任何提交，全部工作未提交，提交约定不可验证 | `git log` → `fatal: … does not have any commits yet` | 进入交付前按 `feat(core)/feat(mcp)/feat(desktop)` 分主题提交 |
| W-11 | GR-03 | **已处理** | 上一轮指出无测试覆盖「总线 → ipc:event.activity」的组合装配 | 本轮新增 `apps/desktop/test/activity-wiring.test.ts`（6 条，本轮运行通过） | — |
| W-12 | GR-03（本轮新增，轻） | 新增 | 装配级测试用真实 `connectActivityBroadcast` + 收集型 broadcast，但**没有任何测试断言 `main/index.ts` 确实调用了它**：若有人删掉 `index.ts:63`，全部测试仍绿（wiring 测试测的是函数本身，core-manager 测试明确不统计活动广播，渲染层测试用假桥）——正是导致上一轮 C-01 的那类缺口。另 `activity-bus.ts:119-120` 文档注释重复一行 | `main/index.ts:63`；`test/scaffold.test.ts:10`（既有对 `index.ts` 的源码正则守卫模式，仅覆盖 EC-01） | 在 `scaffold.test.ts` 增加一条正则守卫：`index.ts` 含 `connectActivityBroadcast(`；顺手删重复注释行 |

**WARN 确认记录**：本次为无人值守流水线（D0 报告「WARN 策略 = 继续并记录」）。无 CRITICAL 违规，按此策略记为 **WARN → 继续交付**；W-01 ~ W-10、W-12 待项目负责人复核，可经 /fix 逐项处理（均为局部改动，不影响契约对齐与安全基线结论）。

---

## 不适用条目清单（异栈替换，不计失败）

| validation 条目 | 处置 | 原因 / 等价物 |
|----------------|------|--------------|
| BE-01~34（Java 后端清单） | N/A | 本栈无 Java / Spring / HTTP Controller；等价物 = MC-01~07 + MW-01~04 |
| FE-001~141（Java 业务系统前端清单） | N/A | 本栈无 HTTP Action / 字典端点 / 业务单据表单；等价物 = EC-01~06 + EW-01~06 |
| AL-001~005 | 等价 ✅ | AL-001/002 → GR-05 A/B；AL-003 → 载荷/响应 47 条一致；AL-004 → `core/test/enums.test.ts` + `shared/codes.ts` `satisfies`；AL-005 → 73 个错误码在 `core/src/errors.ts:5-92` 登记一次、渲染层 `errorText` 按码映射 |
| 覆盖率阈值 80% / 60% / 60% | 未验证 | 本栈未配置 `coverage.thresholds`；本轮未提供覆盖率数值 |

## 证据与执行记录

**读取的规则与规约**（本会话内，未改动）：`engine-rules.md`、`skills/validation/SKILL.md`、两份栈 rules、`product-rules.md`、`engine/01-pipeline-definition.md`、`knowledge/design-decisions/index.md`（ADR-001~013）、`knowledge/architecture-choices/index.md`。

**读取的产物**：`INDEX.md`（本轮重读，md5 `f5bebb35…` 与上一轮写回一致）；契约 `device-console-mcp.md`、`device-console-ipc.md`（mtime 19:11/19:12，未改动，沿用本会话内的完整阅读）。

**本轮完整重读的代码**：`apps/desktop/src/main/index.ts`、`main/services/activity-bus.ts`、`test/activity-wiring.test.ts`、`test/core-manager.test.ts`。其余源码以上一轮报告时间为界经 `find -newer` 核实未改动（命中仅上述 4 个），沿用本会话内上一轮的完整阅读，并对每条规则项用 grep 重新取证（见各表）。**未逐行阅读**（两轮同）：`config-adapters.ts`、`toml-edit.ts`、`toml-subset.ts`；渲染层 10 个 views / 16 个组件。

**本轮执行的命令**（均只读；脚本位于检查员工作区 `C:/Users/zhang/.zcode/workspace/draft-67a096bb-3aa9-438a-927d-67260d8bb878/`）：
1. `find packages apps/desktop/src apps/desktop/test … -newer <上一轮报告>` —— 改动集 4 个文件
2. `git log` / `git status --porcelain` —— 无提交；全部未跟踪；无产物文件
3. 栈规则原文 grep：MC-01、MC-02、MC-06、MW-02、MW-03、EC-01、EC-03；`grep -rn "bus\.subscribe\|connectActivityBroadcast\|ipc:event\.activity"` —— 结果见各表
4. `node gate2-check2.mjs D:/Project/adbdeck` —— 契约 ↔ `dist/index.js` / `shared/channels.ts` / 主进程 `entry()` / 渲染层 invoke+subscribe 比对，结果与上一轮逐字一致
5. `npx vitest run --project desktop apps/desktop/test/activity-wiring.test.ts apps/desktop/test/core-manager.test.ts` —— **定向两文件，非全量**：2 files / 10 tests passed
6. `npx vitest run --project desktop-ui --coverage … apps/desktop/src/renderer/src/stores/index.spec.ts` —— **单文件定向诊断，非全量**：6 过 1 超时（`Test timed out in 5000ms`，5028 ms）
7. 其余定向 grep（EC-02/EC-04/P-03/P-04/MC-03/04/07/EW-01/02/05/ER-04/P-08/P-10/W-02/W-03/W-08/W-09/W-12 取证）与 `node -p` 依赖键集

**未执行 / 无法验证的项**：
- 未复跑 build / test / typecheck / 全量覆盖率（以 ask 结果为准：build=0、test=0、typecheck=0）；覆盖率数值本轮未提供、未验证
- 未连接真机、未运行 adb、未启动 Electron 窗口（`main/index.ts:63` 的生产调用以完整重读为据，无运行时点验）
- MW-04 / EW-06：仓内无提交
- P-07 的口径取舍（实质 vs MW-03 字面 grep）需项目负责人裁决

## 总结（模板计数）

- 通过：CRITICAL 23 / 23；WARNING 6 / 10（另 2 WARN、2 未验证）；GR 5 / 6
- CRITICAL 违规：0 项
- WARN：12 项建议（W-01 ~ W-12；W-11 已处理）
- 状态索引：`INDEX.md` gates.gate2 → `pass`（WARN 映射）；stages.validation → `complete`；pipeline → `complete`
