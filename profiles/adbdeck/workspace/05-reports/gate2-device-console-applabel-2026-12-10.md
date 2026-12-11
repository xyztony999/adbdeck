# Gate 2 验证报告 — 代码→交付门控（增量：应用显示名按需）

**模块**：device-console（domain: core）—— 增量，不新建模块条目
**扫描路径**：`packages/core`、`apps/desktop`（src/main、src/shared、src/renderer/src、test）
**扫描时间**：2026-12-10
**检查员**：主会话按 validation skill 执行（只查不改设计结论；本轮修正通道顺序表述不一致一处、登记 core-bridge 冒烟清单一项，见 §2）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**WARN 策略**（来自入口计划确认）：WARN 继续并记录
**代码阶段执行方式**：工作流模式（ZCode dynamic-workflows，run `dwfrun-a68ed9e7-992f-43ff-8fd5-d19922450e4f`，约 1 小时）：后端 ‖ 前端并行生成 → 各自换人复核 → 仓根全量门控

> **增量口径**：本报告只对本次变更涉及的内容做全量复核；未变更部分沿用 v1.0 / v1.2（含 §8 真机补记）/ v1.6 三份 Gate 2 报告的结论。BE-01~34 / FE-001~141 为异栈清单不适用；等价检查以 `node-mcp-rules.md`（MC/MW）、`electron-vue3-rules.md`（EC/EW）、`product-rules.md`（P）与 `engine-rules.md` 的 GR-01~06 为准。

## 0. 变更面与确定性检查

| 项 | 结果 |
|----|------|
| 改动文件（本增量） | **核心**：新增 `src/apk.ts`（ZIP 中央目录 → 二进制 AXML → resources.arsc 纯 JS 解析链）与 `test/apk.test.ts`；修改 `apps.ts`（`label` 能力）、`constants.ts`（300 MB / 30 s）、`errors.ts`（APP_LABEL_* ×4）、`types.ts`（AppLabel）、`index.ts`、`test/errors.test.ts`、`test/core.test.ts`。**桌面端**：修改 `shared/channels.ts`（第 49 个请求通道）、`shared/types.ts`（AppLabel）、`main/adb-core.ts`、`main/ipc/apps.ts`、`main/ipc/index.ts`、`api/apps.ts`、新建 `stores/apps.ts`（显示名会话缓存）、`views/AppsView.vue`、`locales/zh-CN.ts`、`test/ipc-handlers.test.ts`、`test/core-bridge.test.ts`、新增 `stores/apps.spec.ts`。**MCP 服务零改动**（契约 #15a：无对应工具） |
| 构建 | `npm run build`（仓根）退出码 0 |
| 类型检查 | `npm run typecheck`（仓根）退出码 0 |
| 测试 | `npm test` 退出码 1 一次（hub.test.ts 的「token 被拒重连」用例在全量并行负载下偶发失败，与本增量无关——该用例是 v1.2 的同步通道测试；单跑两遍与覆盖率下均通过，见 §2 F-2）；`npm run test:coverage` 退出码 0：44 个文件 / 654 条全部通过（修正后 server 25 文件 389 条 + desktop / desktop-ui 21 文件 265 条） |
| 覆盖率 | 语句 88.94% / 分支 80.66% / 函数 84.25% / 行 91.59%；新增的 `apk.ts` 在 server 25 文件的覆盖率报告中 |

## 1. 代码阶段结果（工作流）

| 栈 | 交付 | 换人复核 |
|----|------|---------|
| 后端 | 解析链纯函数（ZIP EOCD/中央目录、STORED/DEFLATED、AXML 字符串池 UTF-16/UTF-8 + 资源映射、ARSC 默认配置优先）；`core.apps.label`（pm path 只取 base.apk → 拉取临时目录用完即删 → 30 s 预算 / 300 MB 上限 → 同包并发去重）；错误码 4 个（建议文案与契约逐字）；测试 14 例（夹具 + 手造伪 chunk + 字节扰动） | 核对 14 点，问题 6 条全部修复（去重表失败清理、TS 修正、建议文案逐字等）；复核员独立实跑夹具与六种损坏字节：截断、EOCD 扰动、DEFLATE 流损坏、AXML 头损坏、ARSC 池越界、未知资源 id，全部按 PARSE_FAILED 处理；尾部附加 ZIP 注释垃圾仍解析成功 |
| 前端 | `ipc:apps.label` 全链路（channels / 类型 / 端口 / handler 透传 / api）；新建 `stores/apps.ts`（键 = 包名、换设备清空、并发去重、失败不写缓存、在途结果跨设备防御）；AppsView 应用名列文本态按钮 + 行内转圈 + 三种失败文案；卸载确认与启动提示改用显示名；errorText 补 4 条 | 核对 17 点，问题若干全部修复（在途跨设备竞态、NO_LAUNCHER 成功提示口径等） |

工作流结论里带 [unconfirmed] 标记的事项共 10 条，主会话逐条处置：

| # | 事项 | 去向 |
|---|------|------|
| 1 | errors.ts 的 SCR_CAPTURE_INVALID 建议文案对齐契约 v1.8（基线即红的一行修复） | 确认：这是 /fix 时契约升 v1.7 后代码侧漏同步的文案漂移，照抄契约无语义发明 |
| 2 | ARSC 的 typeSpec 按等价方式落地（遍历不解析，type chunk 直接定位） | 确认：行为与契约口径一致（默认配置优先、无默认取任意、不猜值），契约「typeSpec 与 type chunk」措辞不改（spec 语义上仍参与遍历） |
| 3 | 夹具编码覆盖（AXML UTF-16 + ARSC UTF-8；测试另含手造 UTF-8 AXML） | 确认 |
| 4 | 未跑仓根统一门禁（并行约定） | 已由工作流与主会话执行（§0） |
| 5 | 任务书误述 `stores/apps.ts` 为既有文件——实际新建 | 确认；新建只承载显示名缓存，列表状态仍在视图内，符合 D0 §8 |
| 6 | 通道顺序在契约内两处表述不一致（4.4.2 label 在 stop 后、5.1 在 list 前） | **主会话修正**（§2 F-1）：以 4.4.2 块序为准 |
| 7 | FAILED / TIMEOUT 的具体措辞（PageSpec 只写「重试」） | 确认：「获取显示名失败，重试」「获取显示名超时，重试」 |
| 8 | 启动无入口路径的成功提示改用显示名 | 确认（PageSpec D 项口径） |
| 9 | core-bridge.test.ts 冒烟清单未登记 label | **主会话修正**（§2 F-2） |
| 10 | store 对在途结果跨设备竞态的防御（fetchLabel 可达 30 s） | 确认（超任务书用例清单但属换设备清空规则的边界） |

## 2. 本轮验证与修正（主会话）

| # | 方式 / 问题 | 做了什么 | 结果 |
|---|------------|---------|------|
| F-1 | 修正：契约 5.1 与 4.4.2 的 apps.label 顺序不一致（5.1 的错误位置来自设计期补丁） | 5.1 枚举移到 apps.stop 之后；channels.ts 与 ipc-handlers.test.ts 的契约副本同步 | 三处一致（机械核对 C 段） |
| F-2 | 修正：core-bridge.test.ts 的真实核心冒烟清单缺 label | 追加 'label' 断言 | 用例通过（核心已具备） |
| 真实路径 1 | 机械核对（`verify-gate2-applabel.cjs`，58 项）：构建产物解析两个夹具、损坏字节、错误码 / 常量 / 依赖、通道两端 5 处 49 条一致与 apps 段顺序、handler 透传、store 缓存 / 竞态防御 / P-03、视图文案与 EW-01、规则扫描 | PASS 58 / FAIL 0 |
| 真实路径 2 | **真机实包解析**（`real-apk-label-smoke.cjs`，主会话验证；真机 192.168.10.14:39201，无线 adb） | 三个真实第三方 APK 走完整链路（pm path → adb pull → 构建产物解析）：`au.com.amaysim.android` 24.1 MB → **amaysim**；`com.instagram.barcelona` 149.1 MB → **Threads**；`vz.com` 145.0 MB → **飞常准**（中文 label、真实混淆应用）。三个全对，覆盖大 APK 与非 ASCII 显示名 |
| 真实路径 3 | 契约对齐（`gate2-check3.mjs`） | MCP 工具 23/23（2 条必填性差异为 v1.0 遗留 W-1）；IPC 请求 49 / 广播 8 六处一致；`core.apps.label` 在运行时核心上（契约 − 代码为空）；apps.label 仅 1 条「内联 ↔ 命名类型」解析假阳性（字段人工核对一致） |
| 偶发记录 | hub.test.ts 1 条用例在全量并行负载下偶发失败 | 单跑两遍 + 覆盖率下均通过；与本增量无关（v1.2 的同步通道重连用例，时序敏感）——W-5 |

**未执行**：真机上的**界面**点验（客户端待重启后由用户点验；核心链路已由真实路径 2 验证）；打包。

## 3. 规则扫描

### 3.1 后端（node-mcp：CRITICAL 7 项）

| 编号 | 结果 | 证据 |
|------|------|------|
| MC-01 | PASS | mcp-server 零改动（git diff 为空） |
| MC-02 | PASS | core dependencies = 0；apk.ts 只 import node 内置（zlib）；机械核对 A 段 |
| MC-03 | PASS | apk.test 14 例吃入库夹具与 FakeRunner 本地副本，不连真机（机械核对 E 段 grep 无真 adb） |
| MC-04 | PASS | integration.test 未改动；hub 降级用例存在 |
| MC-05 | PASS | 工具 23/23（gate2-check3 Part A） |
| MC-06 | PASS | grep → 0 |
| MC-07 | PASS | label 的错误路径 4 条有契约测试（ipc-handlers label 用例含 CoreError → 信封归一） |
| MW-03 | PASS | 平台差异仍在 core 平台抽象层（os.tmpdir 为 node 内置通用 API） |
| MW-04 | 未验证 | 未提交（W-6） |

### 3.2 前端（electron-vue3：CRITICAL 6 项）

| 编号 | 结果 | 证据 |
|------|------|------|
| EC-01 | PASS | 渲染层新文件 require/process/node: → 0（机械核对 E 段） |
| EC-02 | PASS | 请求通道 49：契约 / channels / 两 map / handler / 渲染层六处一致（gate2-check3 Part B）；apps.label handler 纯透传 |
| EC-03 | PASS | main 无 spawn 类调用（apps.ts 只调 core） |
| EC-04 | PASS | 通道服务端未改动 |
| EC-05 | PASS | 新测试用假桥 / 假核心 / FakeRunner，不起窗口不连设备 |
| EC-06 | PASS | 活动流水链路未改动（label 不产生活动事件，契约一致） |
| EW-01 | PASS | AppsView / stores / api 无写死色值（机械核对） |
| EW-02 | PASS | 无新增依赖 |
| EW-03 | PASS | 新文案直白（三种失败文案为 PageSpec 原文或按其口径） |
| EW-04 | PASS | 无产物入库 |
| EW-05 | PASS | 经 api 层调用 |
| EW-06 | 未验证 | 同 MW-04 |

### 3.3 业务不变量（P-01 ~ P-11）

| 编号 | 结果 | 证据 |
|------|------|------|
| P-01 / P-02 | PASS | MC-01 / MC-04；解析只在核心（IPC-16） |
| P-03 | PASS | 显示名缓存只在渲染层会话内存；stores/apps.ts 无存储调用；APK 临时文件用完即删 |
| P-04 / P-05 / P-09 / P-11 | PASS | 相关代码未改动 |
| P-06 | PASS | 测试不连真机（夹具 + FakeRunner）；真机验证在测试之外由主会话完成 |
| P-07 / P-08 / P-10 | PASS | 无平台分支；无范围外功能；无新依赖 |
| GR-01~06 | PASS | 全量重扫（机械核对 58 + 契约对齐）；构建 / 类型检查 0；新能力三层测试（apk.test 14、ipc-handlers label、store / view 用例）；契约 23 / 49 + 8 / 30 对齐；结论记入 INDEX |

## 4. 判定

**WARN（CRITICAL 违规 0 项 / 建议 6 条）** —— MC 7/7、EC 6/6、P 11/11 通过；构建、类型检查退出码 0，覆盖率下 654 条全过；契约 23 / 49 + 8 / 30 对齐；机械核对 58/58；真机三个实包解析全对。按入口策略「WARN 继续并记录」交付。

## 5. 建议项（WARN，6 条）

| # | 类型 | 说明 | 建议 |
|---|------|------|------|
| W-1 | v1.0 遗留 | `app_list_installed` / `file_list_dir` 的 serial 必填性标记（契约行内简写） | 沿用 v1.2 W-1，待 /fix |
| W-2 | 30 s 的体验 | 无线 adb 下 145 MB APK 拉取约 5 分钟（实测 0.5 MB/s），远超 30 s 上限 → 大应用会 APP_LABEL_TIMEOUT | 待项目负责人裁决：上限提高（如 5 分钟）、或拉取前 `shell stat` 预检 APK 大小、或界面提示「大应用在无线连接下可能超时」 |
| W-3 | 覆盖口径 | 资源混淆 / 加密 APK 只有单测构造的损坏输入，真实样本未取 | 联调中遇到解析失败属预期（回退包名）；有真实样本时补一条夹具 |
| W-4 | 真机界面点验 | 客户端待重启；应用列点按 → 显示名的界面链路待用户实机看 | 重启后点一行应用名验证 |
| W-5 | 偶发 | hub.test.ts「token 被拒重连」在全量并行负载下偶发失败（单跑 / 覆盖率均过） | 与 v1.2 F-5 同类时序敏感；可经 /fix 加宽窗口 |
| W-6 | MW-04 / EW-06 | 全部改动未提交 | 需要时按主题分批提交 |

## 6. 证据与执行记录

- **确定性检查**（主会话复跑）：build / typecheck 退出码 0；test:coverage 退出码 0（654 条）；test 一次偶发（§2）。
- **机械核对**：`verify-gate2-applabel.cjs`（58 项），日志 `verify-gate2-applabel.log`。
- **真机实包**：`real-apk-label-smoke.cjs` → `real-apk-labels.json`（三个实包的拉取与解析记录）。
- **契约对齐**：`gate2-check3.mjs`。
- **修正**：`patch-gate2-applabel.cjs`（契约 5.1 顺序 + channels + 测试副本 + core-bridge 登记）。
- 以上脚本均在仓库外草稿目录。**未执行**：真实窗口点验、打包。
