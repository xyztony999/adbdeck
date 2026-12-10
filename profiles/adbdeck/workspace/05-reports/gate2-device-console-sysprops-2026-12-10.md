# Gate 2 验证报告 — 代码→交付门控（增量：系统属性人性化 v1.6）

**模块**：device-console（domain: core）—— 增量，不新建模块条目
**扫描路径**：`packages/core`、`packages/mcp-server`、`apps/desktop`（src/main、src/shared、src/preload、src/renderer/src、test）
**扫描时间**：2026-12-10
**检查员**：主会话按 validation skill 执行（只查不改设计结论；本轮把代码阶段暴露的缺口回写为 MCP 契约 v1.6 与 PageSpec v1.7，见 §4）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**WARN 策略**（来自入口计划确认）：WARN 继续并记录
**代码阶段执行方式**：工作流模式（ZCode dynamic-workflows，run `dwfrun-626db668-028e-41d2-8ff1-668e6bb903d6`，1 小时 24 分）：后端 ‖ 前端并行生成 → 各自换人复核 → 仓根全量门控。第一次运行（`dwfrun-035815f1-…`）在 00:23 被用户停下、随后以模型侧错误结束，当时后端只做了枚举镜像与 `DeviceProperty` 类型、前端没有落文件；11:12 按用户要求修订续跑，提示里写明了半成品现状

> **增量口径**：本报告只对本次变更涉及的内容做全量复核；未变更部分沿用 `gate2-device-console-2026-12-01.md`（v1.0）与 `gate2-device-console-wireless-2026-12-09.md`（v1.2，含 §8 真机补记）的结论。validation skill 的 BE-01~34 / FE-001~141 清单为异栈清单，不适用；等价检查以 `node-mcp-rules.md`（MC/MW）、`electron-vue3-rules.md`（EC/EW）、`product-rules.md`（P）与 `engine-rules.md` 的 ER-04、GR-01~06 为准。

## 0. 变更面与确定性检查

| 项 | 结果 |
|----|------|
| 改动文件（本增量） | **核心**：新增 `src/props-meta.ts`（常见属性清单 52 项 + 分组规则 13 组、`compilePropertyRule`、`annotateProperty`、`annotateProperties`）与 `test/props-meta.test.ts`；修改 `enums.ts`、`types.ts`、`devices.ts`、`index.ts`、`test/devices.test.ts`、`test/enums.test.ts`。**MCP**：`tools/device.ts`、`test/tools-contract.test.ts`。**桌面端**：新增 `components/SystemPropsList.vue` 与 `components/systemPropsList.spec.ts`；修改 `shared/types.ts`、`constants/dict.ts`、`locales/zh-CN.ts`、`views/DeviceDetailView.vue`、`components/basics.spec.ts`、`views/index.spec.ts`、`test/ipc-handlers.test.ts` |
| 构建 | `npm run build`（仓根）退出码 0 |
| 类型检查 | `npm run typecheck`（仓根）退出码 0 |
| 测试 | `npm test`（仓根）退出码 0：44 个文件 / 615 条全部通过（server 24 文件 364 条；desktop + desktop-ui 20 文件 251 条）。启动前基线 42 个文件 / 575 条，其中 1 条失败——枚举镜像用例：设计阶段已登记 `property_group` 而代码尚未同步，属预期 |
| 覆盖率 | `npm run test:coverage` 退出码 0，615 条在覆盖率下同样全部通过；全部文件语句 89.79% / 分支 81.68% / 函数 85.68% / 行 92.14%；`props-meta.ts` 四项均 100% |

以上四项由主会话在工作流结束后独立复跑；工作流自身的门禁也在第 1 轮即通过。

## 1. 代码阶段结果（工作流）

| 栈 | 交付 | 换人复核 |
|----|------|---------|
| 后端 | 常量表与纯函数（契约 3.4.4 两张表逐项一致）；`core.devices.detail` 的 `properties` 每项带 `label` / `group`、常见属性在前；`device_get_props` 只带中文名、工具描述同步；枚举镜像 + 测试 15 条 | 核对 29 点，问题 2 条。① **`parseGetprop` 按行匹配，值跨多行的属性被整条丢掉**（联调真机 `persist.sys.boot.reason.history` 的值有三行；设备实际 1219 条，只返回 1218 条）→ 已修：改为按条解析，从开头一行拼到以 `]` 收尾的行为止；补 4 条用例；把 HEAD 的解析器原样照抄后跑新用例，三组多行输入结果不同（用例有判别力），噪声行与截断输出不回归。② 契约引用的返回体量是不带缩进的字节数 → 事实属实，不改代码，由主会话回写文档（§4） |
| 前端 | `SystemPropsList`（常见属性区置顶、默认展开；13 组默认折叠；关键字同时匹配中文名 / 键名 / 值；虚拟滚动；两种空态；`expandAll` / `collapseAll`）；设备详情页的系统属性卡换用该组件，卡头加过滤框与两个文字按钮；shared 类型镜像与字典 `propertyGroup` | 核对 28 点，问题 3 条，修复 2 条。① 换设备后的展开状态重置以「属性内容是否变化」为判据，不是规格规定的 serial 变化 → 改为由页面以 `:key="serial"` 重建组件，同一台设备「重新读取」保留展开状态；做过两组变异验证（去掉 `:key`、放回按内容判断的旧实现，对应用例都会失败）。② **属性列表的井面装不下列表**：全局 `box-sizing: border-box` 下内容区只有 312px，列表底部 4px 被裁掉（v1.0 起就存在）→ 高度改为由内容撑开；无头 Chrome 实测修前可见高度 316px、修后 320px。③ PageSpec §6.1 没有登记新增的 spec → 属实，越界未改，由主会话回写 |

工作流结论里带 [unconfirmed] 标记的事项共 20 条（后端自述 6 条、前端自述 11 条、编写者不认可的复核意见 3 条），都是编写者的自述，未经工作流内的第三方确认。主会话逐条对照最终代码与文档后的去向：

| # | 事项 | 去向 |
|---|------|------|
| 1 | 契约的「校准记录」无法复现（仓库里没有那份 getprop 样本） | **已由主会话复现**：把真机样本喂给构建出的核心，每条的分组与设计期的参考实现一致，各分组条数与校准记录逐项吻合（§2 真实路径 1） |
| 2 | 契约没写匹配是否区分大小写，实现区分 | **确认区分大小写**（Android 属性名本身区分大小写，规则全小写）；写进契约 3.4.4 |
| 3 | 「键以规则为前缀即命中」也用在带 `**` 的规则上 | 与设计期的校准口径一致（否则 CPU 架构会归到产品信息）；契约把口径写明：`**.build` = 任意一段恰为 `build` |
| 4 | 导出超出契约列举的三个名字（两张常量表、`compilePropertyRule`、`PropertyAnnotation`） | **裁决：保留**——契约 4.4.2 要求测试以表中的键与规则为准，测试需要直接读到这两张表；契约 3.4.4 按实现写明 |
| 5 | `PROPERTY_GROUPS` 是 code 数组、类型名是 `PropertyGroupCode` | 契约按实现写明 |
| 6 | 编写者未运行仓根门禁 | 已由工作流与主会话执行，退出码均为 0 |
| 7 | 前端：没有契约缺口，补了一条透传断言 | 确认（`test/ipc-handlers.test.ts`） |
| 8 | 换设备重置以内容为判据 | 已被复核后的修复取代（`:key="serial"`）；PageSpec v1.7 写明 |
| 9 | 分组码不在字典里的属性归入「其他」 | 认可：展示兜底，属性不因认不出分组而从界面上消失；PageSpec v1.7 记明 |
| 10 | 两种空态都渲染在列表区内 | 认可；PageSpec v1.7 记明 |
| 11 | 「全部展开 / 全部折叠」在属性未读到或为空时也禁用 | 认可；PageSpec v1.7 记明 |
| 12 | 关键字每次变化后列表回到顶部 | 认可；PageSpec v1.7 记明 |
| 13 | 组内排序用 `localeCompare`，依赖运行环境的 ICU | 认可（沿用设备 / 文件列表的现有写法）；PageSpec v1.7 记明；W-7 |
| 14 | PageSpec §6.1 没有登记新增与改动的测试落点 | 已回写 v1.7 |
| 15 | 桌面端类型检查解析的是核心 `dist` 里的类型，仓根 `npm run typecheck` 不构建核心 | 属实；全量门禁按「先构建、后类型检查」执行，工作流脚本也是这个顺序 |
| 16 | 没有在真实窗口或真机上看过界面 | **已由主会话补上一部分**：离屏 Electron 加真实标注数据，截图看了六种状态（§2 真实路径 3）；真机仍待（W-1） |
| 17 | 最小窗口宽 960 时三个较长的键名被省略号截断 | 确认；中文名完整，悬停可看全；W-6 |
| 18 | 复核意见：契约引用的返回体量偏小 | 属实；主会话复算与编写者的数字逐字节一致；文档已更正（§4） |
| 19 | 复核意见：PageSpec §6.1 未登记新 spec | 已回写 v1.7 |
| 20 | 复核意见：自动化用例测不到容器裁切这类布局问题 | 属实，未补自动化；主会话用离屏 Electron 量过列表可视高度（320px）；要长期守住需要带布局的测试手段（W-5） |

## 2. 本轮验证与修正（主会话）

| 方式 | 做了什么 | 结果 |
|------|---------|------|
| 真实路径 1：核心产物对照契约（`verify-gate2-sysprops.cjs`，81 项） | 加载构建出的 `packages/core/dist`，不依赖源码里的文件名 | 52 个常见键的中文名逐项一致；167 条规则各取一个代表键全部命中本行；68 条边界用例全对；1218 条真机样本每条的分组与设计期参考实现一致；各分组条数与校准记录逐项吻合；含正则特殊字符的键名不抛异常；1218 条标注一次 3.3 ms，病态长键（上千段）最长 0.07 ms，没有回溯风险；清单外的键没有 `label` 字段（不是值为 undefined）；`parseGetprop` 仍只返回 `key` / `value` |
| 真实路径 2：多行值修复 | 用核心自己的解析器重跑真机样本 | 1219 条；多出的正是 `persist.sys.boot.reason.history`（值 3 行、换行原样保留，归系统配置与状态 225）；CRLF 下结果相同 |
| 真实路径 3：MCP stdio 冒烟（`mcp-sysprops-smoke.mjs`，仓库外） | 拉起 `packages/mcp-server/dist/bin/mcp.js`：initialize → tools/list → tools/call | 23 个工具；`device_get_props` 输入只有 `serial`（必填）、无 outputSchema、描述含「中文名」与 `getprop <key>`、`readOnlyHint: true`；不存在的序列号 → `isError: true` + `DEV_SERIAL_NOT_FOUND` + 处理建议（MC-07），stderr 无报错 |
| 真实路径 4：离屏 Electron 截图 | 加载构建出的渲染层，假桥把「真机样本经核心标注」的 1219 条喂给 `ipc:devices.detail` | 默认：只有「常见属性 42」展开，其余 13 组折叠，列表可视高度 320px，按钮可用；全部折叠：14 个标题行，各组条数 = 该组总数减去其中的常见属性；全部展开正常；关键字「Bootloader」命中 3 条（中文名 1 条 + 键名 2 条），有匹配的分组自动展开；关键字「基带」命中中文名「基带版本」；无匹配 →「没有匹配的系统属性」居中；窗口宽 960 下布局正常 |

**说明**：截图里过滤时卡头的两个按钮仍显示可用——这是截图工具直接给子组件设关键字造成的（父组件的关键字没有变）。真实页面里由父组件在过滤中禁用，`views/index.spec.ts` 有用例覆盖。

**未执行**：真机。扫描时手机没有连接（`adb devices` 为空），`device_get_props` 的成功路径与界面的实机点验都还没有做（W-1）。

## 3. 规则扫描

### 3.1 后端（node-mcp：CRITICAL 7 项）

| 编号 | 结果 | 证据（本轮执行） |
|------|------|-----------------|
| MC-01 | PASS | `grep -rnE "spawn\|execFile\|exec\(" packages/mcp-server/src` → 0 |
| MC-02 | PASS | `packages/core/package.json` 的 dependencies 数 = 0；`props-meta.ts` 只有 type import |
| MC-03 | PASS | 新测试不碰执行器、套接字与设备：`props-meta.test.ts` 是纯计算（文件头注明 P-06）；`devices.test.ts` 走 `FakeRunner`；`tools-contract.test.ts` 走 `FakeRunner` + `InMemoryTransport` |
| MC-04 | PASS | `integration.test.ts` 未改动，经 stdio 子进程拉起 dist；本轮另做了一次真实 stdio 冒烟（§2） |
| MC-05 | PASS | 契约 §4.4.3 23 ↔ §5.1 23 ↔ 代码 23，双向差集为空；`device_get_props` 字段 `[serial]` 与契约一致（`gate2-check3.mjs`） |
| MC-06 | PASS | `grep -rnE "console\.log\|process\.stdout\.write" packages/mcp-server/src` → 0 |
| MC-07 | PASS | 不存在的序列号 → `isError: true` + 稳定错误码 + 处理建议（§2 真实路径 3）；工具层的 try / catch → `errorResult` 未改动 |
| MW-01 / MW-02 | PASS | 工具名未变；`inputSchema:` 仅 `tools/index.ts` 的 `def.schema` |
| MW-03 | PASS | 本增量没有新增平台分支 |
| MW-04 | 未验证 | 本轮改动未提交（W-10） |

### 3.2 前端（electron-vue3：CRITICAL 6 项）

| 编号 | 结果 | 证据（本轮执行） |
|------|------|-----------------|
| EC-01 | PASS | 渲染层 `require(\|process\.\|node:` → 0（`env.d.ts` 除外） |
| EC-02 | PASS | 本增量不新增、不改动通道：契约 48 / `channels.ts` 48 / 请求类型 48 / 响应类型 48 / handler 48 / 渲染层 invoke 48，双向差集为空；广播 8 处一致（`gate2-check3.mjs`）。`ipc:devices.detail` 的响应扩展只是每项多了字段，主进程原样透传（IPC-15），补了一条透传断言 |
| EC-03 | PASS | `apps/desktop/src/main` 中 spawn 类调用 → 0 |
| EC-04 | PASS | 通道服务端未改动，沿用 v1.0 结论 |
| EC-05 | PASS | 新测试用手写夹具与假桥，不起窗口、不连设备 |
| EC-06 | PASS | 活动流水链路未改动 |
| EW-01 | PASS | `SystemPropsList.vue` 与 `DeviceDetailView.vue` 的色值字面量 → 0，只用 `var(--adb-*)` 令牌（机械核对） |
| EW-02 | PASS | 没有新增依赖（`package.json` 的差异只有 v1.2 的 `qrcode-generator`，ADR-015） |
| EW-03 / ER-04 | PASS | 新文案 5 条都是直白的中文（常见属性 / 没有匹配的系统属性 / 全部展开 / 全部折叠 / 按中文名、属性名或值过滤），全部走字典，组件与视图里不写死 |
| EW-04 | PASS | `git status` 无 dist / out / release / coverage 产物 |
| EW-05 | PASS | 渲染层无绕过 api 层直写桥的文件 |
| EW-06 | 未验证 | 同 MW-04 |

### 3.3 业务不变量（product-rules：P-01 ~ P-11，全部 CRITICAL）

| 编号 | 结果 | 证据（本轮执行） |
|------|------|-----------------|
| P-01 / P-02 | PASS | MC-01 / EC-03 / MC-04 |
| P-03 | PASS | 展开状态是组件内 `ref`，不持久化；渲染层 `localStorage\|sessionStorage\|indexedDB` → 0；设置文件的字段清单未改动 |
| P-04 / P-05 / P-09 | PASS | 注册器、双投递、通道安全均未改动 |
| P-06 | PASS | 单测不触碰真实设备（MC-03 / EC-05）；真实路径的验证在测试之外由主会话完成（§2） |
| P-07 / P-08 / P-10 | PASS | 无新增平台分支；无 v1 范围外功能；无新增依赖 |
| P-11 | PASS | 配对与凭据相关代码未改动 |

### 3.4 引擎机制（ER-04 / GR-01 ~ GR-06）

| 编号 | 结果 | 说明 |
|------|------|------|
| GR-01 | PASS | 全量重扫：CRITICAL 24 项 + WARNING 10 项，grep 全部重跑 |
| GR-02 / GR-04 | PASS | 构建、类型检查退出码 0 |
| GR-03 | PASS | 新逻辑有契约级测试：核心 `props-meta` 12 条 + `devices` 新增 5 条；MCP `tools-contract` 新增 2 条（服务端 345 → 364 条）；桌面端 `systemPropsList.spec` 12 条、`views/index.spec` 新增 5 条、`basics.spec` 1 条、`ipc-handlers` 1 条（桌面端 232 → 251 条） |
| GR-05 | PASS | MCP 工具 23/23、IPC 48 + 8、核心能力 29 逐一对齐（`gate2-check3.mjs`；脚本标出的条目是契约行内写法造成的解析假阳性与 v1.0 遗留，见 `gate2-device-console-wireless-2026-12-09.md` 的 W-1 / W-2）。`DeviceProperty` 的 `key` / `value` / `label?` / `group` 在契约、核心类型、桌面端 shared 类型三处一致 |
| GR-06 | PASS | 字段级对齐结论记入 `INDEX.md` 的 frontend / validation 阶段 note |

## 4. 契约回写

代码阶段暴露的缺口与按实现定下的细节，以最终实现为准回写设计文档；工具名、输入字段、返回结构、通道与载荷都不变。

| 文档 | 回写内容 |
|------|---------|
| `device-console-mcp.md` **v1.6** | 3.4.4：规则记法补两条口径（比较区分大小写；键以规则为前缀即命中，`**.build` = 任意一段恰为 `build`）；核心包级导出的名称与形态按实现写明；校准记录更正为 1219 条、系统配置与状态 225。4.4.2：`parseGetprop` 按条解析、多行值的拼接规则与已知局限。4.4.3：返回体量注明为不带缩进的 JSON 字节数，并补 text 块实测（99.5 → 101.1 KB，带分组 131.9 KB） |
| PageSpec **v1.7** | 4.2 区块 B：换设备时页面以 `:key="serial"` 重建组件、同一台设备重新读取保留展开状态；两种空态渲染在列表区内；按钮的不可用条件；关键字变化后回到顶部；未知分组码归「其他」；组内排序；外框高度。6.1：登记 `systemPropsList.spec.ts` 及改动的两份测试。输入指向 MCP 契约 v1.6 |
| `prd-device-console.md`（版本不动，日期更新） | 5.2 映射规则补多行值的拼接；更新记录的 v1.3 行追加回写说明 |
| ADR-018 | 体量数字注明口径并补 text 块实测，结论相同 |
| D0 报告、Gate 1 报告 | 保留原始记录，补更正说明：全量属性实为 1219 条；体量是不带缩进的字节数 |

## 5. 判定

**WARN（CRITICAL 违规 0 项 / 建议 11 条）** —— MC 7/7、EC 6/6、P 11/11 全部通过；构建、类型检查、测试、覆盖率退出码均为 0；契约 23 / 48 + 8 / 29 对齐；机械核对 81 项全过。按入口策略「WARN 继续并记录」交付，建议项写入 `INDEX.md` 与交付报告，待项目负责人复核。

## 6. 建议项（WARN，11 条）

| # | 类型 | 问题描述 | 证据位置 | 建议 |
|---|------|---------|---------|------|
| W-1 | 未验证 | 真机没有连接：`device_get_props` 的成功路径、界面的实机点验都没有做；此前交付的三项真机复验（解锁后截图完整、断开后设备从列表消失、二维码配对后是否提示自动发现端口）也还等用户回话 | `adb devices` 为空 | 手机连上后：在设备详情看常见属性、分组折叠与关键字过滤；跑 `mcp-sysprops-smoke.mjs --serial <序列号>` 看成功路径 |
| W-2 | 待复核 | MCP 的 `device_get_props` 只带中文名、不带分组（Gate 1 的 R-S7 修订）。体量数字的口径已更正，结论不变：带分组会让一次返回多约三分之一 | 契约 4.4.3；`tools/device.ts` | 不认可的话去掉组装时「去掉 group」这一步即可 |
| W-3 | 待复核（Gate 1 挂账） | 常见属性清单里 10 项厂商 ROM 版本属性键没在对应厂商的真机上验证；中文名是取的默认名 | `gate1-device-console-sysprops-2026-12-10.md` W-1 / W-5 | 联调其他品牌设备时看一眼；改文案只动 `props-meta.ts` 一处 |
| W-4 | 设计取舍 | 分组规则区分大小写；`**.名` 的语义是「任意一段恰为该名」。两者都已写进契约，实现与设计期的校准数据一致 | 契约 3.4.4 判定 3 | 要换口径改 `props-meta.ts` 的 `compilePropertyRule` 一处并补用例 |
| W-5 | 测试覆盖口径 | 容器裁切这类布局问题自动化测不到（desktop-ui 跑在 happy-dom 上，没有布局引擎）。这次靠无头 Chrome 与离屏 Electron 一次性实测 | `DeviceDetailView.vue` `.prop-well` | 要长期守住需要带布局的测试手段（如 Playwright），属新依赖，先落 ADR |
| W-6 | 可用性 | 最小窗口宽 960 时，「是否启用安全限制」「是否可调试」「Bootloader 是否锁定」三行的键名被省略号截断（中文名完整，悬停可看全） | `SystemPropsList.vue` 名称列 `minmax(240px, min(48%, 600px))` | 需要的话放宽名称列 |
| W-7 | 可移植性 | 组内按键名排序用 `localeCompare`，没有显式指定 locale，顺序取决于运行环境的 ICU | `SystemPropsList.vue` | 与设备 / 文件列表一致；要完全确定可改码元序 |
| W-8 | 已知局限 | 值的第一行恰好以 `]` 结尾的多行属性，文本上无法与单行属性区分，仍按单行处理（没有样本，不发明规则） | `packages/core/src/devices.ts` `parseGetprop` 注释 | 联调中遇到再定规则 |
| W-9 | 遗留挂账 | 增量 Gate 1 的 9 条建议、更早 Gate 2 的遗留项不在本次范围 | 各报告 | 可经 /fix 逐项处理 |
| W-10 | MW-04 / EW-06 | 本轮全部改动未提交，提交约定不可验证 | `git status` | 需要时按 `feat(core)` / `feat(mcp)` / `feat(desktop)` 分主题提交 |
| W-11 | 流程说明 | 代码阶段的工作流第一次运行在半途被用户停下并以模型侧错误结束，续跑经修订完成；修订不带入参，入参已在脚本里留了同样的默认值。另外：并行会话的界面重构把属性列表的滚动高度由 360px 改为 320px 而没有回写 PageSpec，本次核对时已按现有实现补记 | `pipeline-code-sysprops.dwf.ts`；PageSpec 4.2 | — |

## 7. 证据与执行记录

- **确定性检查**（主会话复跑）：`npm run build`、`npm run typecheck`、`npm test`、`npm run test:coverage`，退出码均为 0。
- **机械核对**：`node verify-gate2-sysprops.cjs`（只读；81 项 = 核心产物 25 + 核心源码 6 + MCP 工具 4 + 桌面端 27 + 文档回写 19），输出 `verify-gate2-sysprops.log`。
- **契约对齐**：`node gate2-check3.mjs D:/Project/adbdeck`（只读）。
- **体量复算**：`measure-props-size2.cjs`（不带缩进 67,813 / 69,069 / 90,056 字节；缩进 2 为 99,551 / 101,143 / 131,874 字节）。
- **真实路径**：`mcp-sysprops-smoke.mjs`（stdio 拉起 dist）；`preview/main-sysprops.cjs` + `preload-sysprops.cjs`（离屏 Electron + 假桥，数据为真机样本经核心标注的结果）。截图留在草稿目录 `preview/shots-sysprops/`，含真机属性值，只在本地。
- **文档回写**：`patch-code-writeback-sysprops.cjs`（每处替换断言原文恰好出现一次才写）。
- 以上脚本都在仓库外：`C:/Users/zhang/.zcode/workspace/draft-67a096bb-3aa9-438a-927d-67260d8bb878/`。
- **完整阅读的代码**：`packages/core/src/props-meta.ts`、`devices.ts` 的 `parseGetprop`、`packages/mcp-server/src/tools/device.ts` 的 `device_get_props`、`components/SystemPropsList.vue`；其余源码以上述规则 grep 与两位复核员的逐文件阅读为据，未由检查员逐行重读。
- **未执行**：真机、真实 Electron 窗口的人工点验、打包。

**WARN 确认记录**：WARN 策略 = 继续并记录；无 CRITICAL 违规，记为 WARN → 交付。
