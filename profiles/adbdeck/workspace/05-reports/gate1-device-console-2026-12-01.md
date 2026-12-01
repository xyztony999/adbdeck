# Gate 1 验证报告 — 设计→代码门控

**模块**：device-console（domain: core）
**检查时间**：2026-12-01 19:35（UTC+8）
**API文档版本**：`device-console-mcp.md` v1.0、`device-console-ipc.md` v1.0（均为 2026-12-01 初始生成）
**检查员**：设计门控检查员（只查不改；本次仅写入本报告与 `INDEX.md`）
**激活链**：node-mcp（后端栈）→ electron-vue3（前端栈）→ adbdeck（业务 profile）
**判定口径**（来自本次 ask）：G1-01~G1-11 有实质缺失 / 文档留有占位符 / 契约不对齐 → FAIL；非阻塞建议项 → WARN；全过 → PASS

> **异栈说明**：激活栈是 node-mcp + electron-vue3（本地工具型产品），validation skill 的 CH4-005/007/008/014~017、CH4-058/059（MQ/事务）、CH5-004~018（DDL）、CH3-002/003/011/012（HTTP POST / 权限矩阵）等按「业务单据 Java 系统」设计的条目，按栈规约替换：核心 `Promise + CoreError`、MCP `tools/call`、IPC `{ok, data|error}`（`device-console-mcp.md` §3.1.2）；审批类（T3、CH4-025~027、FE 审批按钮）判 **N/A**，原因 = 工具型产品无审批流（PRD §1 功能类型、PRD §11 T3 N/A）。N/A 不计失败。

---

## PRD就绪检查

| 层级 | 通过/总数 | 状态 |
|------|----------|------|
| 第一层（G1-G5） | 5/5 | PASS |
| 第二层（T1-T9） | 8/8 适用（T3 不适用） | PASS |
| 第三层（N1-N4） | 4/4 | INFO |

**复核方式**：按 `prd-device-console.md` 逐项人工核对 + 脚本（`gate1-check2.mjs`）核对第 4 章 33 个功能块（4.1.1~4.4.1）均含「输入 / 处理 / 输出 / 异常路径」四要素（缺项 0）。

| # | 检查项 | 结果 | 证据位置 |
|---|--------|------|---------|
| G1 | 业务目标 | ✅ | PRD §1.1（解决的问题 / 为谁解决 / 成功标准） |
| G2 | 功能范围 | ✅ | PRD §1.2（做什么 / 不做什么两列；实时投屏二期） |
| G3 | 角色定义 | ✅ | PRD §2.1（开发者、AI 编码代理 + 入口 + 能力边界；权限矩阵 N/A 有说明） |
| G4 | 领域对象 | ✅ | PRD §3.1（17 个对象，与 `domain-model.md` §3~§6 一致） |
| G5 | 对象关系 | ✅ | PRD §3.2（基数表 10 行） |
| T1 | 业务字段 | ✅ | PRD §3.1 关键字段列 |
| T1a | 被引用关系 | ✅ | PRD §3.2（活动事件按 id 引用截图 / 命令记录；MCP 注册为叶子） |
| T2 | 状态流转 | ✅ | PRD §3.3（device_state / pairing_status / command_status / registration_status 四个状态机含触发条件） |
| T3 | 审批规则 | N/A | 工具型产品无审批流（PRD §11） |
| T4 | 查询筛选条件 | ✅ | PRD §6.1 |
| T5 | 导出需求 | ✅ | PRD §6.2（配置片段 / 截图；日志与命令输出明确不导出） |
| T6 | 对接系统 | ✅ | PRD §5.1（adb 命令行 / mcp-stdio / mcp-hub / 三家工具配置，标识对齐 `{kb.service-pool}`） |
| T7 | 数据映射 | ✅ | PRD §5.2（13 条 adb 输出 → 领域对象映射） |
| T8 | 幂等策略 | ✅ | PRD §5.3 |
| T9 | 输入输出规格 | ✅ | PRD 第 4 章 33 个功能块 |
| N1 | 非功能性要求 | ✅ | PRD 第 7 章（截图时延 / logcat 背压 / 多设备并发 / 长驻进程生命周期） |
| N2 | 异常场景 | ✅ | PRD 第 8 章 + 各功能块异常路径 |
| N3 | 业务规则细节 | ✅ | PRD 第 9 章（不变量落点 + 输入校验清单） |
| N4 | 历史需求 | ✅ | PRD 第 10 章 |

## API文档完整性

> 逐条按 validation skill CH1~CH5 + GL 清单核对两份 D3 文档（`device-console-mcp.md`、`device-console-ipc.md`）；⬚ = 不适用（已注明原因），不计入分母失败。

| 章节 | 通过/适用总数（N/A 另计） | 状态 |
|------|----------|------|
| 第1章 模块设计概述 | 11/11（1 N/A：CH1-005） | PASS |
| 第2章 跨聚合根设计 | 3/3（1 N/A：CH2-004 无 MQ，一致性由 INV-01~12 + O-1~O-8 在核心内保证） | PASS |
| 第3章 应用/基础设施层 | 11/11（5 N/A：CH3-002/005/006/011/012） | PASS |
| 第4章 聚合根详细设计 | 41/41（32 N/A） | PASS |
| 第5章 模块清单汇总 | 1/1（17 N/A：SQL / DDL） | PASS |
| 全局一致性检查 | 13/14（8 N/A） | WARN（GL-026，见 W-02） |

**等价检查（替换 HTTP POST / Result\<T\> / {module}_id / MQ 条目）**：
- 响应包装：核心 `Promise<T>` + `CoreError{code,message,details?}`；MCP `{content, isError}`；IPC `{ok:true,data}|{ok:false,error}` —— `device-console-mcp.md` §3.1.2、`device-console-ipc.md` §3.1.2 ✅
- 路径三段式：core `core.<资源>.<动作>` 28 个、MCP `<域>_<动词>_<对象>` 22 个、`hub.event.<type>` 6 个（+ `hub.hello` / `hub.welcome` 两个握手控制帧，§3.1.1 单列）、IPC `ipc:<资源>.<动作>` 47 个 + `ipc:event.<名字>` 8 个 —— 脚本正则全部命中，无违规 ✅
- 错误码：总表 73 个（`device-console-mcp.md` §3.4.2，L260~L332），脚本核对**无重复**；IPC 文档 `device-console-ipc.md` §3.4.2 列举的 18 个 desktop 侧码全部在总表；两份 API 文档与 D4 中的通配引用（`DEV_PAIR_*` 5、`DEV_CONNECT_*` 3、`DEV_TCPIP_*` 3、`ADB_ENV_*` 3、`DEV_STATE_*` 3、`SCR_CAPTURE_*` 2、`APP_INSTALL_*` 3、`FIL_PATH_*` 3、`CMD_ARG_*` 3）全部可展开；PRD 的 54 个暂定错误码按前缀映射后均有 D3 定稿对应（`DEVICE_CONNECT_INVALID_ARG`→`SYS_ARG_INVALID`、`APP_LIST_PARTIAL`→`partial=true`+`APP_LIST_TIMEOUT`（API-9）、`APP_INSTALL_NOT_FOUND`→`APP_INSTALL_LOCAL_NOT_FOUND`）✅
- 枚举引用：`device-console-mcp.md` §3.4.1 列 25 项（枚举池 18 + 公共枚举 7），脚本核对**全部在池、池内无重复枚举名、枚举内无重复 code**；新增 12 项（9 + 3）已写入 `enum-pool.md` / `common-enums.md` ✅
- 占位符：脚本扫描 12 份文档，未完成标记（TODO/TBD/FIXME/待填/待补充/`{pass}`/`{module-name}` 等）命中 **0**；花括号 token 34 种，其中 19 种为引擎槽位引用（`{conv.*}`/`{ws.*}`/`{kb.*}`/`{slots.*}`/`{stack.*}`/`{profile}`，ER-02 槽位纪律允许并要求保留，下游绑定第 0 步解析），其余 15 种为格式说明 / 正则量词 / 示例（如 `{BIZ}_{OBJECT}_{ERROR}`、`{2}`、`{"command":"<node>",…}`）✅
- 契约要素：core 能力 28 个均含「用途 / 参数 / 返回 / 错误 / 副作用」；MCP 工具 22 个均含「用途 / 输入 schema / 输出 / 错误 / 副作用」；IPC 通道 47 个均含「用途 / 方向 / 请求载荷 / 响应 / 副作用」（8 个只读通道无「错误」行，见 W-07）✅

## 前后端契约一致性

| 编号 | 检查项 | 状态 | 证据 |
|------|--------|------|------|
| CT-001 | API路径对齐（PageSpec Action ↔ IPC 通道） | PASS | 脚本 `gate1-check3.mjs`：IPC 请求通道 47 ↔ D4 Action 行 47，双向差集为空，无重复；广播 8 ↔ 8；Action Key 与通道名逐行一致 |
| CT-002 | 字段对应（请求字段 / 响应类型 / 页面字段来源） | PASS | 47 条 Action 请求字段集合与 IPC「请求载荷」逐条比对不一致 0；响应类型名不一致 0；页面规格引用的 `Type.field`（去掉 `.vue`/组件名后）在 API 文档中均存在，无臆造字段 |
| CT-003 | 枚举值一致 | PASS | D4 第 3 章 dictKey 19 项 + 内部判断枚举 5 项均标注来源池且在池中；字典由枚举池构建期生成（UI §3） |
| CT-004 | Action 表所有 Action 在 API 文档中有对应接口 | PASS | D4 有 / IPC 无 = 无 |
| CT-005 | 列表字段来源（ListVO 等价） | PASS | Device[] / AppInfo[] / FileEntry[] / ConnectionProfile[] / Pairing[] / McpRegistration[] / ActivityEvent 载荷字段均来自契约类型 |
| CT-006 | 表单字段来源（SaveAO 等价） | PASS | 各 Dialog / 向导 / 设置卡字段 = 请求载荷字段（pair.start、devices.connect、profiles.save、apps.install、logcat.* 等） |
| CT-007 | 字典Key与后端枚举类对应（枚举池） | PASS | 19 dictKey ↔ 池内同名枚举 |
| CT-008 | 分步表单 generate-id / save-{business} | N/A | 无业务单据分步表单；添加无线设备向导为前端两步 Dialog（UI §7.1#5） |

**跨层补充核对（G1-11 等价）**：
- FL 代理 24 菜单 → 22 MCP 工具：`device-console-mcp.md` 附录B.1 逐项映射 ✅（配对后连接与无线连接共用 `device_connect_wireless`，日志过滤合并为 `logcat_read_lines` 参数，API-3）
- FL 开发者 39 菜单 → IPC：`device-console-ipc.md` 附录B.1 逐项映射 ✅
- 22 个工具「副作用」行引用的 core 能力均存在于 28 个能力中；§4.4.1 服务依赖清单 11 个 token 全部可解析 ✅
- 选择服务池引用的 `ipc:devices.list` / `ipc:apps.list` / `ipc:files.list` 均存在 ✅
- D2 领域模型 17 个对象（聚合根 6 / 实体 6 / 值对象 4 / 子流程 1）↔ `device-console-mcp.md` §1.4 17 行角色一致 ✅（字段级漂移 1 处：`Device.brand`，见 W-04）
- 8 个广播通道：IPC §4.4.3 ↔ D4 事件订阅表一一对应；MCP 来源截图的 `png: Uint8Array` 附加规则两端一致（IPC-8 ↔ UI §2/§4.3）✅

---

## G1-01 ~ G1-11 逐项结果（编号源：engine-rules.md §二）

| 编号 | 检查项 | 结果 | 说明与证据 |
|------|--------|------|-----------|
| G1-01 | 架构文档是否与模块设计一致 | **WARN** | 结构与计数全部一致：BA L2=3 / L3=12 / L4=32、AA 模块 17 / 子模块 38、附录A 49 行、FL 开发者 39 菜单（33 子模块）/ 代理 24 菜单（19 子模块）（脚本 `gate1-check2.mjs`）；AA 55 个用户类型勾选块 ↔ FL 附录B 33 行**不一致 0**（`gate1-check3.mjs`）；D3/D4 对 32 个开发者子模块与 19 个代理子模块全覆盖。非阻塞：① adb 探测优先级措辞 AA 与 PRD/D3 相反（W-01）；② `adb tcpip` 后「以 tcp 形式重新出现」措辞与技术事实不符（W-11）；③ ADR-010/011/012「待 D1 复核」标记未清理（W-12） |
| G1-02 | PRD 是否覆盖所有业务场景和角色 | **PASS** | G 5/5、T 8/8（T3 N/A）、N 4/4；两角色 × 33 功能块；场景 S1~S7 含异常路径。建议：S4「按包名进程过滤」措辞（W-06） |
| G1-03 | API 设计是否完整（路径/请求/响应/错误码） | **WARN** | 三类契约要素齐全；错误码 73 个唯一、全部引用可解析；PRD 暂定码全部定稿。非阻塞：工具输入 schema 仅 3/22 用规约表格、其余 19 个为行内叙述（信息完整）；8 个 IPC 只读通道无「错误」行（W-07） |
| G1-04 | 交互设计是否覆盖所有页面类型（列表/表单/详情/审批） | **PASS** | 列表（设备 / 应用 / 文件 / 活动流水 / MCP 接入）、表单（添加无线设备向导 / 连接档案 / 安装确认 / 指定组件 / 导出 / 设置页 4 卡）、详情（设备详情与连接 5 卡）均覆盖；code 型 3 页（截图与触控 / 终端 / 日志）；审批 N/A（无审批流，UI §1.1 业务类型行已说明）。建议：自述计数不一致（W-08）、`input_type` 未入字典清单（W-09）、安装「覆盖安装」勾选控件未写明（W-14） |
| G1-05 | API 字段与交互规格字段是否对齐 | **PASS** | 47/47 通道、8/8 事件、请求字段不一致 0、响应类型不一致 0、无臆造字段（`gate1-check3.mjs`） |
| G1-06 | 状态机定义是否完整（状态/流转/触发条件） | **PASS** | device_state / pairing_status / command_status（`device-console-mcp.md` §4.2.1~4.2.3）、registration_status（`device-console-ipc.md` §4.2.1）均有状态表 + 流转表 + 触发方；PRD §3.3 含触发条件与副作用规则。建议：`transfer_status`、`logcat_end_reason` 补正式状态/流转表（W-10） |
| G1-07 | 枚举定义是否统一且无冲突 | **WARN** | 池 25 项 code+label 格式；无重复枚举名、无重复 code；API 引用 25 项全部在池并标注来源。非阻塞：2 个判别字段为内联字面量未登记（W-02）；`device_state.connecting` 无字段承载（W-03）；池文件 2 处表格与标题粘连（W-13） |
| G1-08 | 接口路径是否符合规范（/domain/resource/action） | **PASS** | 栈等价三段式：core 28 / 工具 22 / hub.event 6 / IPC 47+8 全部合规（脚本正则）；`hub.hello`/`hub.welcome` 为握手控制帧，§3.1.1 单列说明 |
| G1-09 | 设计文档 changelog 是否已填写 | **PASS** | BA/AA/FL 文末更新记录 v1.0 + `00-architecture/CHANGELOG.md`；PRD / domain-model 更新记录；两份 D3 §6.1 变更记录表 + §6.2 词汇表 + §6.3 版本规则；D4 第 9 章。9 份文档头部「最后更新 2026-12-01」= 更新记录最新日期（脚本 GL-001a 核对） |
| G1-10 | 状态索引模块状态是否已更新 | **PASS** | `INDEX.md` stages：requirement / api / interaction = complete 且 note 与产物一致，backend / frontend / validation = todo；gate1 原为 pending，本次判定后写为 `pass` + WARN 备注（gates 枚举无 warn，映射规则见下）。原 pipeline.note「D2-D4 → Gate 1 待执行」已过期，本次同步更新 |
| G1-11 | 跨阶段模型一致性（API 领域对象 ↔ D2 领域模型；PageSpec Action ↔ API 接口） | **WARN** | 17 对象 ↔ 17 行角色一致；Action 47/47。非阻塞：`Device.brand` 在 D3 `Device` 类型中缺失（W-04）；core 文件传输支持取消但 IPC 无取消通道（W-05）；日志按包名过滤缺口（W-06） |

**判定：WARN**（0 项 FAIL；G1-01 / 03 / 07 / 11 为「通过 + 非阻塞建议」）

---

## design skill 阶段汇总预检（S1~S8）

| # | 检查项 | 结果 | 说明 |
|---|--------|------|------|
| S1 | 三文档全局检查 | ✅ | 独立复跑：计数 3/12/32、17/38、39/24、附录A 49 全部成立；AA↔FL 用户类型 0 不一致。注：`CHANGELOG.md` L25 的「开发者 33 项 / 代理 19 项」为子模块口径，与 FL 菜单数 39/24 不矛盾 |
| S2 | PRD 完备性检查 | ✅ | G 5/5、T 8/8、N 4/4；33 功能块四要素齐全 |
| S3 | 领域模型分离 | ✅ | `domain-model.md` 17 对象：聚合根 6（设备 / MCP 注册 / 活动事件 / 客户端设置 / 连接档案 / 配对记录）、实体 6、值对象 4、子流程 1；聚合根已确认 |
| S4 | API 文档全局模板合规性 | ⚠️ | M1 章节齐备、M2 路径三段式、M3 枚举在池、M4 无模板占位符、M5 变更记录 —— 均 ✅；GL-026「所有枚举字段均来源于枚举池」有 2 个内联字面量判别字段（W-02）；19/22 工具 schema 未用规约表格（W-07）。均为非阻塞 |
| S5 | API 变更摘要 | ✅ | 两份 D3 §6.1 各含 initial + interface_added + rule_added + event_added 行 |
| S6 | PageSpec 输出校验 | ⚠️ | PS-M1~M6 实质成立：Action 47/47、事件 8/8、字典 19 项在池、10 页要素齐全、路由 12 条、无占位符；但自述数字有 2 处不一致（UI L25 页面类型计数、UI L812/L832「18 个」vs 表与 L801「19 个」，W-08） |
| S7 | 跨阶段一致性 | ⚠️ | 对象角色一致、Action 对齐；`Device.brand` 漂移 1 处（W-04） |
| S8 | 枚举池无冲突 | ⚠️ | 无重复；2 个内联判别字段未登记（W-02）、`device_state.connecting` 未被使用（W-03） |

> design skill 判定规则「S1~S6 有未通过项 → FAIL」：本次 S4/S6 的 ⚠️ 均为**形式/计数类**偏差且实质检查项（M1~M5、PS-M1~M6）全部成立，按 ask 给定的判定口径（实质缺失 / 占位符 / 契约不对齐才 FAIL）归为 WARN。

---

## 建议项（WARN，共 17 条，均不阻塞进入代码阶段）

| # | 关联检查项 | 问题描述 | 证据位置 | 建议 |
|---|-----------|---------|---------|------|
| W-01 | G1-01 / G1-11 | adb 探测优先级措辞相反：AA 写「ANDROID_HOME / ANDROID_SDK_ROOT → PATH → 用户路径」（用户路径最后、似为兜底）；PRD 与 D3 为「已配置 adbPath 优先覆盖」 | `application-arch.md` L388、L706；`prd-device-console.md` L213；`device-console-mcp.md` L575（adbPath「覆盖探测到的 adb 路径」） | 统一为「用户指定路径优先于自动探测」；同步 FL L341 备注 |
| W-02 | G1-07 / GL-026 / S8 | 2 个枚举型判别字段以行内字面量联合定义，未登记枚举池 | `device-console-ipc.md` L719 `status: 'listening' \| 'stopped'`；L761（及 UI L161）`kind: 'start' \| 'chunk' \| 'state'` | 登记为 `hub_status`、`command_event_kind`（或 D3 §3.4.1 显式标注为「非业务判别字段，不走池」并同步 D4） |
| W-03 | G1-07 / S8 | `device_state.connecting` 无任何字段承载：D3 明示不进入 `Device.state`，进度事件用的是 `pairing_status` | `enum-pool.md` L13；`device-console-mcp.md` L375、L459；`device-console-ipc.md` L759；UI L172 颜色映射含 connecting | 从 `device_state` 删除该值，或在池中注明「保留、v1 不使用」 |
| W-04 | G1-11 / S7 | D2 对象模型与对象模型的 `Device` 含 `brand`，D3 `Device` 类型无 `brand`（仅在 `DeviceDetail.summary.brand`），属未记录的字段漂移 | `domain-model.md` L46；`business-concepts/index.md` L7；`device-console-mcp.md` L374~378、L620 | 给 `Device` 补 `brand`，或在 D3 附录B.2 记录取舍 |
| W-05 | G1-11 / 契约缺口 | `core.files.push/pull` 支持 `signal` 与 `FIL_TRANSFER_CANCELLED`，但 IPC 无传输取消通道，D4 队列无「取消」（D4 已记为缺口①） | `device-console-mcp.md` L306、L755、L757、L765；UI L445、L786、L791 | 二选一：补 `ipc:files.cancel` + D4 队列「取消」；或在 IPC 契约明确「v1 不暴露取消，signal 仅供设备丢失清理内部使用」 |
| W-06 | G1-02 / G1-11 / 契约缺口 | PRD 场景 S4「日志页按包名进程过滤」与正式输入 `pid` 不一致；无 pkg→pid 能力（D4 缺口②） | `prd-device-console.md` L69 vs §4.2.13；UI L785、L791 | 改写 S4 为「按进程号过滤（进程号可经终端 `pidof` 获取）」，或补核心能力 |
| W-07 | G1-03 / S4 | MCP 工具输入 schema 仅 3/22 用规约表格（`device_get_props`、`device_pair_wireless`、`logcat_read_lines`），其余 19 个为行内叙述（字段 / zod / 必填信息完整）；8 个只读 IPC 通道无「错误」行（settings.get、app.info、pairings.list、profiles.list、hub.status、dialog.openFile、dialog.openDirectory、clipboard.write） | `device-console-mcp.md` §4.4.3；`device-console-ipc.md` §4.4.2 | 统一为 `字段 \| 类型 \| 必填 \| 说明` 表；不可失败通道写「错误：不失败」 |
| W-08 | G1-04 / S6 | D4 自述计数不一致：页面类型「config ×5 / hybrid ×3 / code ×2」vs 1.2 表 config ×4 / hybrid ×3 / code ×3（7.1#7 正确）；dictKey「18 个」vs 表与 PS-M3「19 个」 | UI L25；L812、L832 vs L801 | 改正 L25、L812、L832 |
| W-09 | G1-04 / G1-07 | D4 字典清单缺 `input_type`，但活动流水摘要显示 inputType | UI L554；L170~190 无该行、L192 内部清单亦无 | 加入第 3 章 dictKey（tap / swipe / text / keyevent） |
| W-10 | G1-06 | `transfer_status`、`logcat_end_reason` 有枚举与生命周期规则（PRD §7.4、core.files.* / logcat.*），但 D3 §4.2 状态模型只有 3 张表 | `device-console-mcp.md` L450~L493 | 补两张状态 / 流转表（CH4-023/024） |
| W-11 | G1-01（技术准确性，建议实现期真机验证） | `adb tcpip` 后设备以同一 serial 在 USB 上重新出现，需 `adb connect ip:port` 后才成为 tcp 设备；BA/AA「以 tcp（无线）形式重新出现」与 `TcpipResult.transport: 'tcp'` 易误导。PRD L278 与 D3 O-4 编排（tcpip → connect 分两步）本身正确 | `business-arch.md` L113；`application-arch.md` L152、L158、L166；`device-console-mcp.md` L644、L130 | 修正措辞；`TcpipResult` 去掉 `transport` 或改为 `'usb'` |
| W-12 | G1-01 | ADR-010/011/012 仍标「待 D1 复核」，AA 附录D 已给出通过结论；AA-10 声明延后清理 | `knowledge/design-decisions/index.md` L16~18；`application-arch.md` L705~707、L722 | 进入 B 阶段前由知识库维护者清理标记并追加一行说明 |
| W-13 | G1-07 | 枚举池新增章节前缺空行（表格与标题粘连） | `enum-pool.md` L84；`common-enums.md` L56 | 补空行 |
| W-14 | G1-03 / G1-04 | 安装确认框未写明「覆盖安装并保留数据」勾选控件（FL 要求可勾选；D4 仅传 `replace`） | `function-list.md` L195；UI L132、L403 | 在 UI §4.4 确认框规格中写明复选框及默认值（true） |
| W-15 | G1-10 | `INDEX.md` stages.requirement.note 尾部「D3 API 待执行」已过期 | `INDEX.md` L30 | 下次状态写回时顺手清理（本次仅按授权更新 pipeline 与 gates.gate1） |
| W-16 | G1-03（范围外顺带：知识库） | service-pool 的 adb-pair 行调用列写作 `adb pair <host>:<port> <code>`，与同行括注「配对码经 stdin 传入」及 D3 定稿（stdin-only，不进 argv）自相矛盾 | `knowledge/service-pool/index.md` L14 | 调用列改为 `adb pair <host>:<port>`（stdin: code） |
| W-17 | M4 / PS-M6 措辞 | D3/D4 自检称「无未替换的花括号占位」，实际保留 19 种槽位引用（ER-02 允许） | `device-console-mcp.md` L1139；`device-console-ipc.md` L837；UI L804 | 措辞改为「无模板占位符；槽位引用按 ER-02 保留，下游绑定第 0 步解析」 |

**WARN 确认记录**：本次为无人值守流水线（D0 报告属性表「WARN 策略 = 继续并记录」）。按此策略记为 **WARN → 继续进入代码阶段**，建议项待项目负责人复核；若要求严格口径，W-01 / W-02 / W-04 可在 B1 前一次性修正（均为文档级改动，不影响契约对齐结论）。

---

## 不适用条目清单（异栈替换，不计失败）

| validation 条目 | 处置 | 原因 / 等价物 |
|----------------|------|--------------|
| CH3-002、GL-010（HTTP 统一 POST） | N/A | 无 HTTP；MCP 仅 `tools/call`，IPC 仅 `invoke`（MCP §3.1.2、IPC §3.1.2） |
| CH3-003、GL-011（Result\<T\>） | 等价 ✅ | 核心 `Promise + CoreError`；MCP `{content,isError}`；IPC `{ok,data\|error}` |
| CH3-005 / CH4-038~040 / CH4-047（operList、动作接口） | N/A | 工具型产品无状态 + 权限驱动的按钮列表；D4 §6.2 以「设备状态 + 传输方式 + 会话状态」决定按钮可见性 |
| CH3-006 / 011 / 012、GL-012（权限守卫、权限矩阵、数据权限） | N/A | 单机单用户工具，无登录与授权；等价物 = 两端能力边界表（MCP §3.3） |
| CH4-001/002/005a~g/007/008（混合模式、表结构、审计/乐观锁/软删除、{module}_id） | N/A | 无数据库；配置为用户目录 JSON，id 为 `<前缀>_<uuid>` |
| CH4-014~017（冗余字段组）、CH4-057~062（事务边界、MQ、标签）、CH4-067/069/070（MQ 消息）、CH4-071（仓储） | N/A | 无跨表冗余（INV-02 只带 id）、无 MQ、无标签；持久化仓储仅客户端配置（IPC §4.5） |
| CH4-025~027（审批状态、驳回撤回）、T3、CT-008 | N/A | 无审批流、无业务单据分步表单 |
| CH4-044 / 046 / 048 / GL-029~032（分页 AO、字典 key/value 同返、options、dict/batch、withXxx） | N/A / 等价 | 列表千级以内不分页（PRD §6.1）；无字典端点，字典由枚举池构建期生成（D4 §3）；无子表懒加载 |
| CH5-002/003（主数据 / 业务单据对外服务）、CH5-004~018（SQL / DDL） | N/A | 对外形态为 MCP 工具 + IPC 通道；无数据库（DM-7） |
| GL-003、GL-007 | N/A | 无混合模式；状态由 adb / 注册器驱动，无按角色限制的流转 |

## 证据与执行记录

**读取的规则与规约**：`engine-rules.md`（G1-01~G1-11 唯一编号源）、`skills/validation/SKILL.md`（Gate 1 清单与报告模板）、`skills/design/SKILL.md`（S1~S8）、`profiles/adbdeck/profile.yaml`、`profiles/node-mcp/profile.yaml`、`profiles/electron-vue3/profile.yaml`、`skills/mcp-specs/SKILL.md`（§3 三类契约模板）、`skills/desktop-specs/SKILL.md`（§3 IPC 模板）、两份栈 rules、`rules/product-rules.md`、`engine/01-pipeline-definition.md` §2/§4/§5（gates 枚举与状态写回）。

**读取的产物**（12 份）：BA / AA / FL / CHANGELOG、PRD / domain-model、`device-console-mcp.md`、`device-console-ipc.md`、PageSpec、enum-pool / common-enums / select-pool、D0 报告；知识库 4 个 index。

**执行的命令**（均只读；脚本位于检查员工作区 `C:/Users/zhang/.zcode/workspace/draft-67a096bb-3aa9-438a-927d-67260d8bb878/`）：
1. `node gate1-check.mjs D:/Project/adbdeck/profiles/adbdeck/workspace` —— 占位符扫描（34 种花括号 token：19 槽位 / 15 格式与示例；未完成标记 0）、枚举池（25 项、无重复）、错误码（73、无重复、通配可展开）、D1 计数、日期核对、D4 自述计数
2. `node gate1-check2.mjs <同上>` —— 修正解析后的契约计数（IPC 47/8、core 28、工具 22）、FL 39/24 与 33/19、BA 3/12/32、AA 17/38/49、PRD 33 功能块四要素、PRD 54 暂定码映射、AA 勾选 vs FL
3. `node gate1-check3.mjs <同上>` —— D4 Action 表 ↔ IPC 通道（47/47、8/8、请求字段 0 不一致、响应类型 0 不一致、47 个 Action 均被页面引用、无臆造字段）、AA 55 勾选块 ↔ FL 附录B（0 不一致）
4. `grep -n` / `sed -n` / `ls -la --time-style=full-iso` / `md5sum` —— 逐条落实证据行号；确认产物 mtime 均早于本会话（最新为 PageSpec 19:23:50、INDEX 19:24:17），检查期间无并发修改

**未执行 / 无法验证的项**：
- 未连接真机、未运行 adb：W-11（`adb tcpip` 行为）依据公开的 adb 行为，标注为「建议实现期真机验证」
- 未验证 D3/D4 自述的内部脚本（「机械自检脚本 365 项」「d4-check 51 项」）本身，仅以本次独立脚本复现其结论
- 未运行 `engine-cli doccenter` / `/profile check`（不属 Gate 1 范围）

## 总结

**判定**：WARN

- 通过：G1-02 / 04 / 05 / 06 / 08 / 09 / 10 共 7 项 PASS；G1-01 / 03 / 07 / 11 共 4 项「通过 + 非阻塞建议」；CT 7 项 PASS + 1 项 N/A；PRD 就绪 G 5/5、T 8/8、N 4/4；API 完整性 CH 67 项适用全部通过 + GL 14 项适用 13 通过 / 1 WARN（GL-026）；56 项 N/A 附原因
- CRITICAL 违规：0 项（无实质缺失、无模板占位符、契约 47/47 + 8/8 对齐）
- WARN：17 项建议（W-01 ~ W-17），均不阻塞进入代码阶段
- 状态索引：`INDEX.md` gates.gate1 → `pass`（gates 枚举为 todo/pending/pass/fail，无 warn 值；WARN 按「继续并记录」映射为 pass 并在 note 注明）
