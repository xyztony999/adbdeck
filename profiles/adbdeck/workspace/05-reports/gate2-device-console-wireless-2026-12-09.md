# Gate 2 验证报告 — 代码→交付门控（增量：无线接入重组 v1.2）

**模块**：device-console（domain: core）—— 增量，不新建模块条目
**扫描路径**：`packages/core`、`packages/mcp-server`、`apps/desktop`（src/main、src/shared、src/preload、src/renderer/src、test）
**扫描时间**：2026-12-09
**检查员**：主会话按 validation skill 执行（只查不改设计结论；本轮修正了代码阶段的 4 处问题并把契约缺口回写为 v1.3，均记入本报告）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**WARN 策略**（来自入口计划确认）：WARN 继续并记录
**代码阶段执行方式**：工作流模式（ZCode dynamic-workflows，run `dwfrun-d2360a5a-c4d5-46c9-870a-ede85181284d`，2 小时 55 分）：后端 ‖ 前端并行生成 → 各自换人复核 → 仓根全量门控

> **增量口径**：本报告只对本次变更涉及的内容做全量复核；未变更部分沿用 `gate2-device-console-2026-12-01.md`（v1.0，WARN：0 阻断 / 建议 12 条）的结论。validation skill 的 BE-01~34 / FE-001~141 清单为异栈清单，不适用；等价检查以 `node-mcp-rules.md`（MC/MW）、`electron-vue3-rules.md`（EC/EW）、`product-rules.md`（P）与 `engine-rules.md` 的 ER-04、GR-01~06 为准。

## 0. 变更面与确定性检查

| 项 | 结果 |
|----|------|
| 改动规模 | 已跟踪文件 73 个有改动（修改 67、删除 6），未跟踪文件 25 个（代码 22 个 + 报告 3 份）；后端 `packages/core`（新增 `dgram.ts`、`mdns.ts`、`wireless.ts` 与 4 个测试文件、1 个测试夹具）、`packages/mcp-server`；桌面端 `apps/desktop`（新增 `ipc/wireless.ts`、`ipc/paired-devices.ts`、`services/discovery-registry.ts`、`shared/wireless.ts`、5 个组件、1 个 store、2 个 api 文件、2 份 spec；移除档案 / 配对记录的 handler、组件、store、api） |
| 构建 | `npm run build`（仓根）退出码 0 |
| 类型检查 | `npm run typecheck`（仓根）退出码 0 |
| 测试 | `npm test`（仓根）退出码 0：41 个文件 / 561 条全部通过（server 23 文件 333 条；desktop + desktop-ui 18 文件 228 条）。改动前基线 375 条，其中 2 条失败——枚举镜像用例：设计阶段已更新枚举池而代码尚未同步，属预期 |
| 覆盖率 | `npm run test:coverage` 退出码 0，561 条在覆盖率下同样全部通过；全部文件语句 89.59% / 分支 81.40% / 函数 85.44% / 行 92.00% |

以上四项由主会话在工作流结束后独立复跑；工作流自身的门禁在第 1 轮即通过（561 条中的 557 条，另 4 条为主会话后续补充）；定稿前在最终树上复跑 `npm test`，仍为 41 个文件 / 561 条通过。

## 1. 代码阶段结果（工作流）

| 栈 | 交付 | 换人复核 |
|----|------|---------|
| 后端 | 枚举镜像同步（pairing_status 7 态，新增 pairing_method / mdns_service_type）；`core.wireless.discover`（mDNS 浏览，`dgram` 注入点与契约同形）；MCP 工具 `device_discover_wireless`；错误建议文案对照契约的镜像测试 | 核对 19 点，问题 4 条，全部修复：注入点曾比契约宽（多要 3 个事件重载与 `multicastInterfaces`）→ 收窄回契约的 7 个成员，node:dgram 的异步细节移入默认适配器；非法 UTF-8 的实例名会让同包合法记录的补查发不出去 → 解析器只产出可回编码的名字并逐名隔离补查；`CFG_PROFILE_NOT_FOUND` 建议文案未同步 v1.2；新增常量未标注契约归属 |
| 前端 | 请求通道 48 / 广播 8；8 个新 handler；`paired-devices.json` 存储；侧栏「已配对设备」区、表格卡片、编辑对话框、「配对新设备」四方式向导、二维码组件 | 核对 38 点，问题 8 条，修复 7 条：向导关闭后重开，旧流程返回时改写新会话的步骤与 IP；配置读-改-写并发丢更新；刷新端口合并时丢掉别名与较晚的时间；读取失败显示成「还没有已配对设备」等。未修的 1 条根因在契约本身（见 §4），已由主会话以契约 v1.3 回写解决 |

工作流结论里带 [unconfirmed] 标记的事项共 44 条（后端 22、前端 22），是两位编写者的自述，未经工作流内的第三方确认。主会话逐条对照最终代码后的去向：17 条属契约缺口或契约未规定的实现裁决，已回写为 v1.3（§4）；3 条由主会话修正（只读标注、QU 位、中文主机名）；3 条已被换人复核的修复取代（注入点超集 2 条、「刷新端口」行状态 1 条），不再是偏差；9 条为说明性内容或与契约一致；7 条是产品层取舍，需要项目负责人认可（W-8）；1 条为已知重复（W-11）；3 条未验证（W-5、W-6），其中「默认适配器的真实套接字路径」已由主会话的真实网络验证补上；1 条（仓根门禁）已由工作流与主会话执行。

## 2. 本轮修正（主会话）

| # | 问题 | 发现方式 | 修正 |
|---|------|---------|------|
| F-1 | 默认适配器绑不上 UDP 5353：Windows 的 DNS 客户端与浏览器以地址复用共同占用该端口，不带复用则绑定必然失败、每次都退到随机端口，**收不到设备主动发出的组播通告**（扫码后才开始广播的配对服务） | 真实网络冒烟：本机 5353 被三个进程共享，日志每次都是「绑定失败，改用随机端口」；用假应答方复现——随机端口下等满 6 秒一无所获 | `createNodeDgram()` 以 `reuseAddr: true` 创建套接字（RFC 6762 §18.1 的共享端口做法）；补单测 |
| F-2 | 绑上 5353 后查询仍一律带 QU 位（请求单播应答）：共享端口上发来的单播数据报不保证投递到本套接字，遵守标准的应答方会「消失」 | 同一假应答方：只单播回应时发了 42 次，一次没收到 | 按绑定端口决定提问方式——绑定 5353 时组播提问，退到随机端口才置 QU；补 3 条单测 |
| F-3 | `device_discover_wireless` 的 annotations 缺 `readOnlyHint: true`，与「只读」定位及其余只读工具不一致 | 后端编写者报告（契约自相矛盾） | 代码与契约同步补齐；契约测试断言加严 |
| F-4 | 纯中文主机名的二维码名称会变成一串 `-` | 前端编写者报告 | 安全化后不含任何字母 / 数字时取 `adbdeck`（主进程与向导共用一条规则）；补 2 处用例 |
| F-5 | `logcat.test.ts`「进程立即退出」用例偶发失败（与本次增量无关） | 工作流启动前的门禁基线中偶发失败 | 根因是 10 ms 的启动静默窗口与测试轮询比快慢，Windows 时钟节拍约 15.6 ms 时轮询被推迟；该场景改用宽裕的窗口。把轮询人为推迟即可确定性复现，修复后不再失败 |
| F-6 | 契约缺口（实现已按合理默认落地，文档未同步） | 两位编写者与复核员报告 | MCP / IPC 契约与 PageSpec 回写为 **v1.3**（§4） |

**真实网络端到端验证**（最终构建；本机对真实 `node:dgram` 与组播，应答方为按 RFC 6762 行事的最小 mDNS 应答程序，不涉及 adb 与真机）：

| 我方端口 | 应答方式 | 结果 |
|---------|---------|------|
| 绑定 5353 | 标准应答方，组播回应 | 全部发现，`first` 模式 7–8 ms 返回 |
| 绑定 5353 | 只发主动通告（不回应查询） | 收到 |
| 强制回退随机端口 | 旧式单播应答 | 全部发现 |
| 强制回退随机端口 | 只发主动通告 | 收不到（等满 6 秒；正是 F-1 要解决的问题） |

另：不带应答方的真实路径冒烟（定稿前在当前构建上复跑 `mdns-real-smoke.cjs`）——默认 3 秒窗口 3015 ms 返回、500 ms 取消 509 ms 返回已发现的部分、两路并发各自按期结束、1 ms 边界窗口返回 `unavailable: false`（没有发生环境失败就不报不可用）、dispose 之后再调用返回 `{ services: [], unavailable: true }`，全程无异常（D-12 成立），进程正常退出。发现结束后不留套接字与定时器；`core.dispose()` 之后进程多停留约 2 秒，来自 `shell.ts:307` 的兜底定时器（W-3，与本次增量无关）。

## 3. 规则扫描

### 3.1 后端（node-mcp：CRITICAL 7 项）

| 编号 | 结果 | 证据（本轮执行） |
|------|------|-----------------|
| MC-01 | PASS | `grep -rnE "spawn\|execFile\|exec\(" packages/mcp-server/src` → 0；`child_process` 全仓 src 仅 `packages/core/src/runner.ts` |
| MC-02 | PASS | `packages/core/package.json` 的 dependencies 数 = 0；`node:dgram` / `node:os` 均为内置模块 |
| MC-03 | PASS | 新增测试全部经 `FakeDgram` / `InMemoryTransport`；4 个测试文件带 P-06 守卫（`node:dgram.createSocket` 与 `os.networkInterfaces` 调用即失败） |
| MC-04 | PASS | `integration.test.ts` 5 条经 stdio 子进程拉起 dist，列出 23 个工具，桌面端离线照常返回 |
| MC-05 | PASS | 契约 §4.4.3 23 ↔ §5.1 23 ↔ 代码 23，双向差集为空；字段集合 23/23，必填性 21/23（2 条为 v1.0 起的契约简写，见 W-1）；annotations 23/23 |
| MC-06 | PASS | `grep -rnE "console\.log\|process\.stdout\.write" packages/mcp-server/src` → 0 |
| MW-01 / MW-02 | PASS | `device_discover_wireless` 为三段 snake_case；`inputSchema:` 仅 `tools/index.ts` 的 `def.schema` |
| MW-03 | PASS | `process.platform` 在核心之外仅 `core-bridge.ts:12` 的注释，代码 0 处 |
| MW-04 | 未验证 | 本轮改动未提交（W-10） |

### 3.2 前端（electron-vue3：CRITICAL 6 项）

| 编号 |结果 | 证据（本轮执行） |
|------|------|-----------------|
| EC-01 | PASS | 渲染层 `require(\|process\.\|node:` → 0 |
| EC-02 | PASS | 请求通道：契约 48 / `channels.ts` 48 / `IpcRequestMap` 48 / `IpcResponseMap` 48 / handler `entry()` 48 / 渲染层 invoke 48，双向差集为空，无重复注册；广播 8 处一致。本次新增与变更的通道逐字段核对一致（`pair.prepare`、`pairedDevices.refreshPort`、`pairedDevices.connect`、`event.pairing` 载荷） |
| EC-03 | PASS | `apps/desktop/src/main` 中 spawn 类调用 → 0 |
| EC-04 | PASS | 通道服务端未改动，沿用 v1.0 结论 |
| EC-05 | PASS | 新测试用临时目录与假核心 / 假桥，不起窗口、不连设备 |
| EC-06 | PASS | 活动流水链路未改动 |
| EW-01 | PASS | 5 个新增组件无硬编码色值 |
| EW-02 | PASS | 新增运行时依赖仅 `qrcode-generator`（ADR-015），无第二套 UI 库 |
| EW-03 / ER-04 | PASS | 新增文案无 emoji、无感叹号堆叠；配对码与密码相关提示为结果导向的句子 |
| EW-04 | PASS | `git status` 无 dist / out / release / coverage 产物 |
| EW-05 | PASS | 渲染层无绕过 api 层直写桥的文件 |
| EW-06 | 未验证 | 同 MW-04 |

### 3.3 业务不变量（product-rules：P-01 ~ P-11，全部 CRITICAL）

| 编号 | 结果 | 证据（本轮执行） |
|------|------|-----------------|
| P-01 / P-02 | PASS | MC-01 / EC-03 / MC-04 |
| P-03 | PASS | `paired-devices.json` 的记录只有 id、别名、host、port、connectionMode、pairedAt、lastConnectedAt（`config-store.ts` `savePairedDevice`），`online` 按当前设备列表实时派生、不存储；渲染层 `localStorage\|sessionStorage\|indexedDB` → 0 |
| P-04 / P-05 / P-09 | PASS | 注册器、双投递、通道安全均未改动 |
| P-06 | PASS | 单测不触碰真实套接字与真实网卡（MC-03）；真实路径的验证在测试之外由主会话完成（§2） |
| P-07 / P-08 / P-10 | PASS | MW-03；无 v1 范围外功能；依赖与 ADR 一致 |
| **P-11**（新增） | PASS | 三层完整阅读：① 主进程 `ipc/wireless.ts` 的 `pair.prepare` 材料只在响应里返回，不落盘、不记日志、不广播；`ipc/devices.ts` 的 `pair.start` 进度广播只带 `{ state, host, port, error }`。② 核心 `pair.ts`：配对码只经 stdin 传给 adb（不进 argv），adb 输出里的配对码在进入活动事件前被替换为 `******`。③ 渲染层：源码中 `console.*` 调用 0 处；配对码在发起配对时清空，二维码密码是不导出的局部变量，配对成功与关闭向导时清掉。④ 持久化：`normalizePairedDevices` 按白名单取字段，手工写进文件的凭据也不会进入内存与响应；用例断言 `pair.prepare` 之后配置目录里没有任何含密码的文件，以及落盘内容只有连接地址（`ipc-handlers.test.ts`） |

### 3.4 引擎机制（ER-04 / GR-01 ~ GR-06）

| 编号 | 结果 | 说明 |
|------|------|------|
| GR-01 | PASS | 全量重扫：CRITICAL 24 项 + WARNING 10 项，grep 全部重跑，新增的凭据与持久化路径完整阅读 |
| GR-02 / GR-04 | PASS | 构建、类型检查退出码 0 |
| GR-03 | PASS | 新通道与工具均有契约级测试：`ipc-handlers` 36、`config-store` 17、`wizard.spec` 35、`pairedDevices.spec` 18、`tools-contract` 37、`integration` 5；核心 `mdns` / `wireless` / `wireless-followup` / `dgram` 四个测试文件 |
| GR-05 | PASS | MCP 工具 23/23、IPC 48 + 8、核心能力 29 逐一对齐（`gate2-check3.mjs`，脚本标出的条目经人工核实为契约行内写法造成的解析假阳性） |
| GR-06 | PASS | 字段级对齐结论记入 `INDEX.md` 的 frontend 阶段 note |

## 4. 契约回写（v1.3）

代码阶段暴露的契约缺口，以最终实现为准回写设计文档；通道与载荷不变，按各文档 6.3 的版本规则记为修订版。

| 文档 | 回写内容 |
|------|---------|
| `device-console-mcp.md` v1.3 | `core.wireless.discover` 实现要点登记六项（地址复用共享 5353；绑定 5353 组播提问、随机端口置 QU；逐网卡加入与发送、重发间隔；解析与 TTL 0 撤回；补查 SRV；注入点的同步语义）；常量表补重发间隔、防御上限、组播 TTL；`services` 空数组与非法 `signal` 归入 SYS_ARG_INVALID；`host` 在多条 A 记录时的取法；dispose 语义；发现工具 annotations 补 `readOnlyHint: true`，并写明 unavailable 时提示所在的 text 块 |
| `device-console-ipc.md` v1.3 | `ipc:pair.start` 的广播不带 `method`（载荷里没有配对方式）；连接成功不发终态事件（`pairing_status` 没有 `device` 码位）；`services` 空数组非法；`pairedDevices.save` 补地址冲突与数量上限的判定，区分类型错误与取值错误；`refreshPort` 的新地址与另一条记录相同时合并；`lastConnectedAt` 写失败不影响连接结果；二维码名称不含字母 / 数字时取 `adbdeck` |
| PageSpec v1.3 | 1.3 写明「刷新端口」行状态由 `event.pairing` 的 discovering 驱动；6.1 补记 `shared/wireless.ts`、`discovery-registry.ts` 与两份 spec 的落点 |

## 5. 判定

**WARN（CRITICAL 违规 0 项 / 建议 12 条）** —— MC 7/7、EC 6/6、P 11/11 全部通过；构建、类型检查、测试、覆盖率退出码均为 0；契约 23 / 48 + 8 / 29 对齐。按入口策略「WARN 继续并记录」交付，建议项写入 `INDEX.md` 与交付报告，待项目负责人复核。

## 6. 建议项（WARN，12 条）

| # | 关联 | 问题描述 | 证据位置 | 建议 |
|---|------|---------|---------|------|
| W-1 | MC-05（v1.0 遗留） | 契约里 `app_list_installed`、`file_list_dir` 的 `serial` 为简写、未标「必填」，代码置为必填 | `device-console-mcp.md` §4.4.3 | 契约补「必填」标记 |
| W-2 | GR-05 | 核心实例多出 `core.wireless.dispose`（由 `core.dispose()` 调用的内部生命周期入口），属契约外补充，与 v1.0 的 `core.dispose` 同类 | `packages/core/src/wireless.ts` | 在契约 4.4.1 登记为契约外补充，或不挂在实例上 |
| W-3 | 范围外（v1.0 遗留） | `shell.dispose()` 无条件挂一个 2 秒兜底定时器，既不 `unref` 也不清除：没有命令在跑时 dispose 立即返回，但进程要多等 2 秒才能退出（每次 MCP 会话结束都会这样） | `packages/core/src/shell.ts:307` | 定时器 `unref()` 并在 `Promise.race` 之后 `clearTimeout`；可经 /fix 处理 |
| W-4 | 范围外（已修） | `logcat.test.ts` 偶发失败 | 见 §2 F-5 | 无需处理，知悉即可 |
| W-5 | 未验证 | 真机与真实窗口：二维码配对机制、配对后自动发现连接端口、刷新端口、二维码在手机上的可扫性、打包（`npm run dist:win`）都未在真实设备与真实窗口下点验。另：端到端验证是直接调核心 API，桌面端 handler 经 `core-bridge` 对接真实核心的链路只有假核心下的用例与能力面冒烟 | — | 真机联调：按「配对后取连接端口」「刷新端口」「二维码等待」三处各走一遍 |
| W-6 | 未验证（重要） | Android 无线调试的 mDNS 应答方是否回应来自非 5353 端口的旧式查询、是否带 additional 区段、多网卡下查询是否发到手机所在网卡——只能靠真机确认；本机的端到端验证用的是按标准行事的假应答方 | — | 并入 W-5；若二维码等待在真机上等不到，先确认 5353 是否绑定成功（日志有「改用随机端口」即进入了只靠重发的路径） |
| W-7 | 设计取舍 | 退到随机端口后收不到设备的主动通告，只能靠窗口内重发查询；5353 被独占的机器上二维码等待依赖手机回应旧式查询 | `wireless.ts` `start()` | 真机确认后如不可靠，再考虑给向导加「再等待并重试」（Gate 1 W-2） |
| W-8 | 待复核（以实现为准的裁决） | ① 已写进 v1.3 契约、需要认可或否决的：`pair.start` 广播不带 `method`、连接成功不发终态事件；`refreshPort` 撞地址时合并；编辑撞地址返回 `address_in_use`；达到 200 条上限的错误码；mDNS 的实现裁决（绑定 5353 组播提问 / 随机端口置 QU、窗口内重发、逐网卡加入、TTL 0 撤回、补查 SRV、防御上限 256 / 16、多条 A 记录的取法）。② 尚未进契约的产品层取舍：向导自动保存时别名为空取设备型号（手工新增留空记 null）；向导连接成功后不把设备设为当前设备；向导在连接进行中被关闭时流程在后台走完并自动保存、提示一次；连接端口自动发现只认连接 IP 相同的服务（Gate 1 W-7）；二维码步取消等待后主按钮文案「重新等待」；配置文件损坏的提示不显示文件名、只由侧栏提示一次。③ MCP 侧的共享行为调整：参数校验错误的 `details.field` 改取顶层字段（`services: ['nope']` 由 `services.0` 变为 `services`），对全部 23 个工具生效，精确路径仍在 `details.issues[].path` | §4；`packages/mcp-server/src/tools/result.ts` | 不认可的条目改契约或代码即可；③ 如需保留精确路径可单独回退 |
| W-9 | Gate 1 建议挂账 | 增量 Gate 1 的 8 条建议仍待复核：新增 P-11 与 P-06 扩展、IPC v1.2 删通道未升主版本、资源段 `pairedDevices` 驼峰、连接端口按 IP 匹配等 | `gate1-device-console-wireless-2026-12-09.md` §5 | — |
| W-10 | MW-04 / EW-06 | 本轮全部改动未提交，提交约定不可验证 | `git status` | 需要时按 `feat(core)` / `feat(mcp)` / `feat(desktop)` 分主题提交 |
| W-11 | 可维护性 | `PairedDevicesList`（侧栏紧凑版）与 `PairedDevicesCard`（表格版）的行菜单、删除确认、提示弹出是两份近似代码 | `components/PairedDevices*.vue` | 后续抽公共逻辑 |
| W-12 | 测试覆盖口径 | `dgram.ts` 函数覆盖 71.87%：默认适配器的真实 `node:dgram` 路径按 P-06 不能进单测 | 覆盖率报告 | 已由主会话的真实网络冒烟与端到端矩阵补上；可把两个验证脚本整理成可选的手工冒烟脚本 |

## 7. 证据与执行记录

- **确定性检查**（主会话复跑）：`npm run build`、`npm run typecheck`、`npm test`、`npm run test:coverage`，退出码均为 0。
- **契约对齐**：`node gate2-check3.mjs D:/Project/adbdeck`（只读；v1.0 脚本去掉写死的工具数并新增核心能力比对），输出 `gate2-v13-out.txt`。
- **真实网络验证**（仓库外脚本，位于 `C:/Users/zhang/.zcode/workspace/draft-67a096bb-…/`）：`mdns-real-smoke.cjs`、`mdns-fake-responder.cjs`、`mdns-e2e-client.cjs`。只做只读的 mDNS 查询与组播收发，不调用 adb、不碰设备。
- **完整阅读的代码**：`apps/desktop/src/main/ipc/paired-devices.ts`、`ipc/wireless.ts`、`ipc/devices.ts`（配对 handler）、`services/config-store.ts`（已配对设备部分）、`shared/wireless.ts`、`stores/wizard.ts`（凭据生命周期）、`packages/core/src/dgram.ts`、`mdns.ts`（编码器）、`wireless.ts`（会话）、`pair.ts`（凭据传递）。
- **未执行**：真机、真实 Electron 窗口、打包；其余源码以上述规则 grep 与两位复核员的逐文件阅读为据，未由检查员逐行重读。

**WARN 确认记录**：无人值守流水线，WARN 策略 = 继续并记录；无 CRITICAL 违规，记为 WARN → 交付。

## 8. 交付后真机测试补记（2026-12-09 晚）

交付后用真实设备联调（小米 M2102J2SC，Android 无线调试；adb 客户端 37.0.3，正在运行的 adb 服务是其他工具启动的旧版本），暴露出 5 处缺陷。它们都是 v1.0 起就有的问题，共同原因是相关链路只对着测试替身的理想输出验证过，没有对着真实 adb 与真实屏幕跑过。均由主会话修复并补用例。

| # | 现象（用户报告） | 根因 | 修正 | 位置 |
|---|-----------------|------|------|------|
| F-7 | 一台手机显示两条；点「断开」报 `no such device`；控制台全部功能提示「设备不在线」 | 新版 adb 命令行的 `track-devices` 每条消息带 4 位十六进制帧长，核心把整串当成序列号（`001b192.168.20.22:42605`）；当前设备与断开地址都由它派生 | 校验帧长后去掉帧头；消息逐条串行处理（offline 与 device 紧挨着到）；进程启动后静默 `trackSettle` ms 即发出 tracking（真实输出没有表头） | `packages/core/src/devices.ts` |
| F-8 | 断开后设备一直以「离线」留在列表里 | adb 在设备断开后只补发一帧「当前设备列表 + 空帧」，不单独通知移除了谁；核心假设的「只有 serial 的行」在这台 adb 上不出现 | 跟踪器报离线而 `devices -l` 已不列出该设备时判为 removed；收到空帧时以 `devices -l` 为准对账 | `packages/core/src/devices.ts` |
| F-9 | 截图画布左边一条黑边，右侧和下方被裁掉 | `<img>` 没有尺寸约束，按原图分辨率（1080×2340）铺开 | 图片尺寸显式钉在等比缩放后的渲染尺寸 | `components/ScreenshotCanvas.vue` |
| F-10 | 息屏时截图正常，解锁后只有上半截 | 截图被命令输出的 1 MB 上限截断（彩色桌面实测 2.66 MB，息屏画面不到 1 MB）；截图路径只校验 PNG 文件头，不看截断标记 | 截图改用单独的上限 `LIMITS.screenshotBytes`（32 MB）；被截断或没有结束块的 PNG 归 SCR_CAPTURE_INVALID | `packages/core/src/screen.ts`、`constants.ts` |
| F-11 | 「已知地址」的两个连接方式选项看不懂 | 界面上只有两个名字，没有解释 | 连接方式下方加随选项切换的说明行（PageSpec v1.4） | `components/PairDeviceDialog.vue` |

**用例**：新增 12 条（设备跟踪 7、截图 3、截图画布 1、向导说明 1）；`pngBytes` 夹具与两处内联 PNG 夹具补上结束块。设备跟踪的 4 个修复点逐一做过变异验证：改回任一处，对应用例失败。

**确定性检查**：仓根 build / typecheck / test 退出码均为 0，41 个文件 / 573 条。类型检查中途曾因并行会话对 `App.vue` 的改动失败 1 处，已由该会话修正。

**真实路径复验（主会话）**：

- 设备跟踪：`added` 的序列号为 `192.168.20.22:42605`、型号 `M2102J2SC`；断开后约 150 ms 发出 `removed`，重连后回到 `device`。
- 截图：经构建产物截一张，1080×2340、2.66 MB、以结束块收尾、约 2.2 s。
- 二维码配对：用户在真机上扫码配对成功，随后完成连接与自动保存；`paired-devices.json` 里只有连接地址（P-11 在真实数据上成立）。配对后「自动发现连接端口」这一步是否经过，待用户确认。

**待用户在界面上复验**：解锁状态下截图完整且等比缩放；断开后设备从列表消失。

**说明**：联调期间另有会话在同一工作区并行修改界面文件（主题令牌、自绘标题栏等），不属本报告范围。契约与 PageSpec 已回写为 v1.4。
