# device-console MCP 契约 — 核心能力 / MCP 工具 / 本地同步通道事件

| 属性 | 值 |
|------|-----|
| 模块 | device-console（domain: core） |
| 文档类型 | API 设计（后端栈 node-mcp 三类契约：核心能力契约 / MCP 工具契约 / 本地同步通道事件契约） |
| 版本 | v1.10 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-11 |
| 输入 | PRD v1.5 与领域模型 v1.3（`{ws.prd}/prd-device-console.md`、`domain-model.md`）、D1 应用架构 v1.4（`application-arch.md`）、功能清单 v1.4（`function-list.md`）、枚举池与公共枚举、后端栈规约 `{stack.api_spec}` §3；增量 D0（应用显示名）：`{ws.reports}/d0-device-console-applabel-2026-12-10.md` |
| 覆盖范围 | `packages/core`（共享核心）、`packages/mcp-server`（MCP 工具 + 通道客户端）、本地同步通道的事件契约（服务端行为在桌面端，通道与注册器契约见 `device-console-ipc.md`） |
| 功能类型 | 工具类（执行型）：聚合根为设备侧事实与操作记录，本模块不持久化；无审批、无权限矩阵、无数据库。分册中按业务单据系统设计的条目，在本文按「工具」形态等价映射或标注「不适用 + 原因」（逐条见附录A.2） |

## 1. 模块设计概述

### 1.1 业务背景及目标

- **解决的业务问题**：在 Windows 上用 adb 调试安卓真机时命令分散、截图另存另看、无线接入繁琐；AI 编码工具无法直接触达真机。
- **服务的用户角色**：开发者（人，经桌面客户端）与 AI 编码代理（系统角色，经 ZCode / Cursor / Codex 以 MCP 工具调用）。
- **产生的业务价值**：全部 adb 能力只有共享核心一份实现；两个调用方各自只做「参数校验 → 调核心 → 组装结果 / 呈现」；MCP 服务在客户端离线时独立可用；代理的截图与命令同时返回代理并（客户端在线时）同步显示。

### 1.2 边界说明

| 做什么（本文档定义） | 不做什么 |
|--------------------|---------|
| 核心能力的函数签名、参数、返回结构、稳定错误码、调用的 adb argv、超时、是否产生活动事件 | 不定义桌面端 IPC 通道（见 `device-console-ipc.md`） |
| MCP 工具的名称、面向代理的用途说明、输入 schema、输出 content 构成、错误与自纠建议 | 不定义页面布局、交互流程（D4） |
| 本地同步通道的事件类型、载荷、握手与离线降级 | 不定义客户端配置的持久化文件格式（属桌面端，见 IPC 文档 3.4） |
| 全局唯一错误码表（两份文档共用）、枚举引用清单、超时与上限常量 | 不定义 SQL / DDL（无数据库） |
| 跨聚合根不变量与编排（设备丢失清理、双投递、配对流程） | 不做实时投屏、性能分析、APK 逆向（ADR-004） |

**与外部的边界**：核心的边界是「参数数组进 → 领域对象出」，一切 adb 原始输出（文本 / 二进制 / 错误文案）止步于核心的解析器（防腐层）；MCP 服务的边界是「zod 校验进 → `CallToolResult` 出」，不含任何 adb 规则；桌面端的边界是「IPC 载荷进 → `{ok, data\|error}` 出」，不直接 spawn（MC-01 / EC-03）。

### 1.3 设计决策

| # | 决策点 | 选择 | 理由 |
|---|--------|------|------|
| D-01 | 核心的组织形式 | `core.instance.create(options)` 工厂返回核心实例；能力挂在实例上 `core.<资源>.<动作>` | 执行器、事件汇、来源标识可注入；测试注入 fake 执行器（P-06）；每个进程一个实例（桌面端 source=client，MCP 服务 source=mcp） |
| D-02 | 契约命名三段式 | core `core.<资源>.<动作>`；MCP 工具 `<域>_<动词>_<对象>`（MW-01）；通道事件 `hub.event.<type>`；IPC `ipc:<资源>.<动作>` | 与引擎 G1-08「/domain/resource/action」逐段对应（前缀 = 领域，资源 / 动作各占一段）；工具命名遵循后端栈规约 |
| D-03 | 错误模型 | 核心以 `CoreError { code, message, details? }` 拒绝；错误码全局唯一、三段式 `{BIZ}_{OBJECT}_{ERROR}`；MCP 侧转 `isError: true` + 代理可读的建议；IPC 侧转 `{ok:false, error}` | 一处定义、两处映射；代理据 code 自纠（MC-07） |
| D-04 | 失败是「拒绝」还是「状态」 | 配对 / 连接 / 安装等操作的失败一律 reject；`pairing_status` 的 pairing / connecting 只作为界面进度态，不进入返回结构 | 请求 / 响应模式下调用方只需处理成功与错误两条路径 |
| D-05 | 长驻能力在 MCP 侧的形态 | 不提供长驻订阅：设备状态每次调用实时查询；日志为有界读取（≤ 1 000 行且 ≤ 5 s） | MCP 工具是请求 / 响应；桌面端经 IPC 广播获得长驻流 |
| D-06 | 截图的返回 | `content = [image(png, base64), text(JSON)]`，`structuredContent` 只含元数据不含字节 | 代理直接「看」图；结构化字段便于程序处理；避免 structuredContent 携带大字节 |
| D-07 | 活动事件的载体 | 核心实例的 `core.events`；MCP 侧经通道客户端推送 `hub.event.<type>`，桌面端经主进程总线广播 | 双投递（P-05）的统一实现；通道尽力而为（P-02） |
| D-08 | 枚举 | 全部引用枚举池 / 公共枚举；本阶段新登记 9 + 3 个（见 3.4.1） | G1-07 / GL-021 |
| D-09 | 客户端配置与注册器的位置 | 不在核心：配置存储、MCP 注册器、通道服务端都在桌面端主进程 | D1 应用架构附录C 的承载表；MCP 服务不参与注册 |
| D-10 | 混合模式声明 | **不适用** | 工具型产品：没有「自管 / 托管」两种数据来源共存于同一对象的情形；设备状态来自 adb，操作记录由本模块即时产生，客户端配置由本模块独管 |
| D-11 | 文本输出与二进制输出 | 截图走 `exec-out` 以字节收集；其余命令以 UTF-8 文本收集并在解析前归一 `\r\n` | Windows 下 adb 输出带 `\r\n`；截图不能按文本处理 |
| D-12 | 无线服务发现的失败语义 | **尽力而为，永不因环境 reject**：套接字创建失败 / 组播加入失败 → `{ services: [], unavailable: true }`；窗口内无应答 → `{ services: [], unavailable: false }`；只有参数非法才 reject | v1.2 新增。二维码配对等待、配对后取连接端口、已配对设备刷新端口三处共用，任何一处都不能因防火墙 / 路由器隔离 / 组播被拦而失败；调用方回退手动输入 |
| D-13 | 系统属性的中文名与分组由谁标注 | 共享核心：常量表（常见属性清单 52 项 + 分组规则 13 组）加纯函数 `annotateProperty(key)`；`core.devices.detail` 解析后调用。`device_get_props` 只带中文名、不带分组 | v1.5 新增。范围是桌面端 + MCP，只有核心能同时服务两端；全量翻译不可行，只翻译有界清单；不新增依赖（ADR-018）。MCP 不带分组是体量考虑（见 4.4.3） |
| D-14 | 应用显示名由谁解析 | 共享核心 `core.apps.label`：按需拉取 base.apk 到临时目录（用完即删）并纯 JS 解析 ZIP / AXML / ARSC，不依赖 SDK build-tools（MC-02）；`apps.list` 不返回显示名、MCP 不新增工具 | v1.8 新增。应用名 = 包名是 v1 设计（D2-9）；显示名随 APK 变化，缓存只在渲染层会话内存（D2-17、ADR-019） |

### 1.4 领域对象总览

与 `domain-model.md` 一一对应（角色标注）：

| 对象 | 角色 | 所属聚合根 | 所属业务域 | 在本文的落点 |
|------|------|-----------|-----------|-------------|
| 设备 | 聚合根 | — | 设备控制台 | 4.1.1 / 4.2.1 |
| 连接方式 | 值对象 | 设备 | 设备控制台 | 4.1.1（嵌入字段） |
| 设备属性 | 值对象 | 设备 | 设备控制台 | 4.1.1 |
| 应用 | 实体 | 设备 | 设备控制台 | 4.1.1 |
| 文件条目 | 值对象 | 设备 | 设备控制台 | 4.1.1 |
| 截图 | 实体 | 设备 | 设备控制台 | 4.1.1 |
| 输入事件 | 实体 | 设备 | 设备控制台 | 4.1.1 |
| 文件传输 | 实体 | 设备 | 设备控制台 | 4.1.1 |
| 命令记录 | 实体 | 设备 | 设备控制台 | 4.1.1 / 4.2.3 |
| 日志会话 | 实体 | 设备 | 设备控制台 | 4.1.1 |
| 日志行 | 值对象 | 日志会话 | 设备控制台 | 4.1.1 |
| 配对流程 | 子流程（同域独立聚合） | —（父 = 设备控制台域） | 设备控制台 | 4.3 |
| mDNS 服务条目 | 值对象（发现结果，不持久化） | — | 设备控制台 | 4.4.2 `core.wireless.discover` |
| 活动事件 | 聚合根 | — | 活动追溯 | 4.1.2 / 4.4.4 |
| MCP 注册 | 聚合根 | — | MCP 接入 | 桌面端实现，契约见 `device-console-ipc.md` |
| 客户端设置 | 聚合根 | — | 客户端配置 | 桌面端实现，契约见 `device-console-ipc.md` |
| 已配对设备 | 聚合根 | — | 客户端配置 | 桌面端实现，契约见 `device-console-ipc.md`（v1.2：合并原 连接档案 / 配对记录） |

### 1.5 上下文映射

| 当前上下文 | 对方上下文 | 关系 | 映射模式 | 说明（业务语言） |
|-----------|-----------|------|---------|-----------------|
| 设备控制台 | adb（外部系统） | 依赖 | 防腐层 | 设备的任何事实都来自 adb；adb 的表达方式不进入本域 |
| 设备控制台 | 活动追溯 | 产出事件 | 发布语言 + 共享内核 | 操作完成后发出一条带编号与摘要的事件，不复制操作内容 |
| 设备控制台 | 客户端配置 | 读写配置 | 开放主机服务 | 配对并连接成功后写入已配对设备；已配对设备触发连接、刷新端口时读无线服务发现结果；只经配置接口，不直接读写文件 |
| MCP 接入 | AI 工具配置文件（外部） | 读 / 写 | 防腐层 | 每家工具一套表达，注册对象不含工具专有内容 |
| 任意 | 平台支撑域 | 使用 | 遵奉者 | 执行器、通道、框架、总线直接使用，不翻译 |

技术实现见 4.5；本表只描述业务关系。

## 2. 跨聚合根设计

### 2.1 聚合根关系图

```
                    ┌──────────────────────────────┐
                    │  设备控制台（核心业务域）        │
  配对流程 ──输出──▶ │  设备 ◀── 隶属 ── 截图 / 输入事件 │
 （子流程）          │        │        文件传输 / 命令记录 │
                    │        │        日志会话 / 应用    │
                    │        │ 嵌入 ── 连接方式 / 设备属性 │
                    └────────┼──────────────────────┘
                             │ 操作完成产出（只带 id 与摘要）
                             ▼
                    ┌──────────────────┐        ┌──────────────────────────┐
                    │ 活动事件（支撑域）  │        │ 客户端配置（基础数据域）      │
                    └──────────────────┘        │  客户端设置 ──弱引用──▶ 设备  │
                                                │  已配对设备 ──触发──▶ 设备连接  │
                                                │  已配对设备 ◀──输出── 配对流程（v1.2 合并；刷新端口读 mDNS 服务条目）│
                                                └──────────────────────────┘
                    ┌──────────────────┐
                    │ MCP 注册（支撑域）  │ 独立，不被引用
                    └──────────────────┘
```

### 2.2 跨聚合根不变量

| # | 不变量 | 涉及聚合根 | 保证方式 |
|---|--------|-----------|---------|
| INV-01 | 设备离开 `device`（offline / unauthorized / absent）时，其 running 的命令记录必达终态 `failed`（stderr 注明 device lost），排队中的命令 `cancelled`，活跃日志会话 `endedAt` 置位且 endReason=device_lost | 设备 | 核心 `core.devices.track` 的 removed / changed 事件触发清理（2.3 编排 O-2） |
| INV-02 | 活动事件只携带设备 serial 与操作记录 id（截图 id / 命令记录 id / 传输 id / 输入 id），不复制操作内容；截图字节经通道帧的可选字段附带 | 活动事件 ↔ 设备 | `core.events.emit` 的构造规则（4.1.2） |
| INV-03 | 配对流程的输出只能是「一台 serial=host:port、transport=tcp 的设备」与「至多一条已配对设备（记录连接地址，不记配对端口）」；流程内部步骤不进入设备对象 | 配对流程 ↔ 设备 / 已配对设备 | 4.3 I/O 契约 |
| INV-04 | 客户端设置 lastSerial 是弱引用：不保证设备在线，设备消失不级联修改设置 | 客户端设置 ↔ 设备 | 桌面端读取时回退为空（IPC 文档） |
| INV-05 | 通道推送失败不改变任何聚合的状态，也不改变任何能力的返回 | 活动事件 ↔ 设备控制台 | 4.4.4 降级规则 |
| INV-06 | 每台设备同时只有 1 个活跃日志会话；新会话替换旧会话（旧会话 endReason=replaced） | 设备 | `core.logcat.start` 内部按 serial 登记 |
| INV-07 | 命令记录与日志会话不可脱离设备创建：serial 不在列表或 state ≠ device 时拒绝 | 设备 | 所有隶属能力的入口校验 |

### 2.3 跨聚合根编排

| # | 编排 | 触发 | 步骤 | 失败处理 |
|---|------|------|------|---------|
| O-1 | 配对流程 | 开发者提交配对码 / 展示二维码，或代理提交配对码（同一时刻一个） | 配对码：① `core.pair.start` → paired。二维码（仅桌面端）：⓪ `core.wireless.discover({ services: ['pairing'], mode: 'first', timeoutMs: ≤ 120000 })` 等待设备广播 → ① 以发现的 host:port 与二维码密码 `core.pair.start`。之后共用：② `core.wireless.discover({ services: ['connect'] })` 取连接端口（≤ 5 s；取不到由调用方手填）③ `core.devices.connect`（连接地址）④ 等待设备 `device` ⑤（仅桌面端）自动写入已配对设备 | ① 失败 → `DEV_PAIR_*`；② 发现不到不失败；③ 失败 → `DEV_CONNECT_*`；④ 超时 → 返回 ok 并附 message；⑤ 失败不影响连接结果 |
| O-2 | 设备丢失清理 | `core.devices.track` 发出 removed，或 changed 且新状态 ≠ device | ① 对该 serial 全部 running 命令 kill 并置 failed ② 排队命令置 cancelled ③ 活跃日志会话 kill 并置 endedAt / endReason=device_lost ④ 发出命令 / 日志相关事件 | 清理动作本身失败只记录 stderr，不再重试 |
| O-3 | 双投递 | 任意产生活动事件的能力完成 | ① `core.events.emit(event)` ② MCP 侧：通道客户端尝试推送 `hub.event.<type>`（在线时）并照常返回工具结果 ③ 桌面端：主进程总线广播 `ipc:event.activity` | ② 不可达 → 静默丢弃（不重试、不改返回） |
| O-4 | 端口切换流程 | 开发者 / 代理对 USB 设备切换端口 | ① `core.devices.tcpip` ② 等待设备重新出现 ③ `core.devices.connect`（由调用方按需发起） | ① 失败 → `DEV_TCPIP_*`；② 超时 → `DEV_TCPIP_REAPPEAR_TIMEOUT` |

## 3. 应用/基础设施层设计

### 3.1 接口规范

#### 3.1.1 命名与三段式映射（G1-08）

| 接口族 | 格式 | 示例 | 段落对应 |
|-------|------|------|---------|
| 核心能力 | `core.<资源>.<动作>`，资源为复数名词或单数不可数名词，动作为 camelCase | `core.devices.list`、`core.screen.capture` | core = 领域 / 资源 / 动作 |
| MCP 工具 | `<域>_<动词>_<对象>`，全部小写 snake_case | `device_list_devices`、`screen_take_screenshot` | 域 / 动词 / 对象 |
| 通道事件 | `hub.event.<type>`，type 取枚举池 `activity_type` 的 code | `hub.event.screenshot` | hub = 领域 / event = 资源 / type = 动作 |
| IPC 通道 | `ipc:<资源>.<动作>`（请求）/ `ipc:event.<名字>`（广播） | `ipc:devices.list`、`ipc:event.activity` | ipc = 领域 / 资源 / 动作（IPC 文档） |

#### 3.1.2 调用形态与响应包装（GL-010 / GL-011 的工具形态映射）

| 层 | 调用形态 | 成功 | 失败 |
|----|---------|------|------|
| 核心 | 异步函数，`Promise<T>` | 返回领域对象（4.1 定义的类型） | reject `CoreError { code, message, details? }`；code ∈ 3.4.2 |
| MCP 工具 | JSON-RPC `tools/call`（经 stdio） | `{ content: [text(JSON)], structuredContent }`；截图另含 image 块 | `{ content: [text(JSON)], isError: true }`，文本为 `{ error: { code, message, suggestion, details? } }` |
| IPC | `ipcRenderer.invoke` → `ipcMain.handle` | `{ ok: true, data }` | `{ ok: false, error: { code, message, details? } }` |

「HTTP 方法统一 POST」「统一 `Result<T>`」两条按工具形态映射为：MCP 只有 `tools/call` 一种调用；IPC 统一 `{ok, data|error}`（EC-02）；核心统一 `Promise` + `CoreError`。

#### 3.1.3 规则声明

| 规则 | 内容 |
|------|------|
| 用户类型标注 | 4.4.1 接口清单「角色」列标注：开发者（经 IPC）/ AI 编码代理（经工具）/ 两者 |
| operList 规则 | **不适用**：工具型产品无「由状态 + 权限计算的操作按钮列表」；设备不可用时全部操作统一拒绝（INV-07），界面据设备状态禁用 |
| 权限守卫规则 | **不适用**（见 3.3）；唯一的守卫是入口：桌面端只能经 IPC，代理只能经工具面 |
| 版本 | 核心能力随 `@adbdeck/core` 包版本；工具清单变更须走 ADR 或 PRD 变更；通道帧协议号 `v: 1` |
| 时间 | ISO 8601 UTC 字符串；时长为整数毫秒 |
| 字节 | PNG 以 `Uint8Array` 在核心 / IPC 间传递；在 MCP image 块与通道帧中为 base64 |
| 标识 | 记录 id 为 `<前缀>_<uuid>`：截图 `scr_`、输入 `in_`、传输 `ft_`、命令 `cmd_`、日志会话 `log_`、事件 `evt_` |

### 3.2 依赖与约束

**依赖方**

| 依赖方 | 被依赖方 | 依赖内容 | 约束 |
|-------|---------|---------|------|
| `packages/mcp-server` | `packages/core` | 全部 `core.*` 能力、类型、错误码 | 只做参数校验 → 调核心 → 组装结果；不出现 spawn（MC-01） |
| `apps/desktop` 主进程 | `packages/core` | 同上 | 同上（EC-03） |
| `packages/core` | 执行器抽象 / 平台抽象 / 事件汇 | 进程启动、路径与换行、事件发布 | 零运行时依赖（MC-02）；`process.platform` 只出现在核心（MW-03） |
| `packages/mcp-server` | `@modelcontextprotocol/sdk` 1.x、zod 4 | `McpServer.registerTool`、stdio 传输、`InMemoryTransport`（测试） | inputSchema 由 zod 导出，不手写 JSON Schema（MW-02） |
| `packages/mcp-server` | `ws` 8 | 通道客户端 | 只连 `127.0.0.1`；失败静默 |

**被依赖方**

| 被依赖方 | 依赖方 | 暴露内容 |
|---------|-------|---------|
| `core.*` 能力与类型 | mcp-server、desktop | 函数签名是唯一契约；签名变更两端同步评估 |
| `core.events` | 两端 | 活动事件 |
| 错误码表（3.4.2） | 两端 | code 字面量 |

**约束落点**（产品不变量与栈规则）

| 规则 | 落点 |
|------|------|
| P-01 单一核心 / MC-01 / EC-03 | argv 只出现在 4.4.2 的「副作用」行；两端不 spawn |
| P-02 MCP 可独立运行 / MC-04 | 4.4.4 降级：通道不可达静默；工具结果不依赖通道 |
| P-03 adb 是事实源 | `core.devices.list` 每次实时查询；核心不缓存设备状态 |
| P-05 双投递 / MC-07 | 截图与命令能力的活动事件 + 4.4.3 输出构成 |
| P-06 测试隔离 / MC-03 | `core.instance.create({ runner })` 注入 fake；工具契约测试用 `InMemoryTransport` |
| P-07 平台差异留在核心 / MW-03 | 1.3 D-11；平台抽象只在核心 |
| P-10 依赖纪律 / MC-02 | 3.2 依赖方表；核心无 dependencies |
| MC-06 stdout 纪律 | stdio 传输下 stdout 只写协议流量；日志走 stderr |

### 3.3 权限模型

**角色定义**

| 角色 | 类型 | 入口 | 职责 |
|------|------|------|------|
| 开发者 | 人 | 桌面客户端（IPC） | 全部功能 |
| AI 编码代理 | 系统角色 | MCP 工具（被 AI 编码工具拉起的子进程） | 核心业务域 20 个子模块（23 个工具；二维码配对需人扫码，不在工具面） |
| adb | 外部系统 | 共享核心经执行器调用 | 设备事实源 |

**操作权限矩阵**：**不适用**。本产品是单机开发工具，无登录与授权；「谁能做什么」由入口决定。等价物为两端能力边界：

| 能力组 | 开发者（IPC） | AI 编码代理（工具） |
|-------|:---:|:---:|
| 设备发现与状态、无线接入、截图与触控、应用、文件、命令、日志 | ✓ | ✓（无长驻订阅：设备跟踪、日志订阅不在工具面） |
| 命令历史、已配对设备、环境检测、客户端设置 | ✓ | —（二维码配对需人扫码，同样仅开发者） |
| MCP 接入（注册 / 片段）、活动流水、截图墙 | ✓ | —（代理是事件来源） |

**数据权限规则**：**不适用**（无租户 / 组织数据隔离）。唯一的数据边界是：代理经工具只能触达本机 adb 可达的设备与显式给出的本机文件路径；通道只绑定回环地址并校验 token（P-09）。**权限拒绝错误码**：不适用。

### 3.4 公共规范

#### 3.4.1 枚举引用清单（每项标注来源池）

| 枚举 | 来源 | 用在 |
|------|------|------|
| device_state | `{conv.enum_pool}` § device_state | 设备.state、连接结果、状态机 |
| connection_mode | `{conv.enum_pool}` § connection_mode | 设备.connectionMode、已配对设备 |
| pairing_status | `{conv.enum_pool}` § pairing_status | 配对流程状态、桌面端进度事件 |
| pairing_method | `{conv.enum_pool}` § pairing_method（v1.2 新登记） | 配对流程.method、桌面端进度事件 |
| mdns_service_type | `{conv.enum_pool}` § mdns_service_type（v1.2 新登记） | `MdnsService.serviceType`、`core.wireless.discover` 的 services 参数 |
| command_status | `{conv.enum_pool}` § command_status | 命令记录.status |
| registration_status | `{conv.enum_pool}` § registration_status | MCP 注册（IPC 文档） |
| activity_type | `{conv.enum_pool}` § activity_type | 活动事件.type、`hub.event.<type>` |
| activity_source | `{conv.enum_pool}` § activity_source | 事件.source、`core.instance.create({ source })` |
| transfer_direction | `{conv.enum_pool}` § transfer_direction | 文件传输.direction |
| ai_tool | `{conv.enum_pool}` § ai_tool | MCP 注册（IPC 文档） |
| device_transport | `{conv.enum_pool}` § device_transport（D3 新登记） | 设备.transport |
| device_change_kind | `{conv.enum_pool}` § device_change_kind（D3 新登记） | 设备变化事件.kind |
| input_type | `{conv.enum_pool}` § input_type（D3 新登记） | 输入事件.type |
| app_scope | `{conv.enum_pool}` § app_scope（D3 新登记） | 应用列表 scope 参数 |
| app_action | `{conv.enum_pool}` § app_action（D3 新登记） | 应用操作结果与事件 |
| connection_action | `{conv.enum_pool}` § connection_action（D3 新登记） | 连接变化事件 |
| adb_source | `{conv.enum_pool}` § adb_source（D3 新登记） | 环境结果.source |
| transfer_status | `{conv.enum_pool}` § transfer_status（D3 新登记） | 文件传输.status |
| logcat_end_reason | `{conv.enum_pool}` § logcat_end_reason（D3 新登记） | 日志会话.endReason |
| property_group | `{conv.enum_pool}` § property_group（D3 v1.5 新登记） | 设备属性.group（清单与规则见 3.4.4） |
| log_level | `{conv.common_enums}` § log_level | 日志过滤 levelMin、日志行.level |
| android_keycode | `{conv.common_enums}` § android_keycode | 按键 key 参数 |
| locale | `{conv.common_enums}` § locale | 客户端设置（IPC 文档） |
| platform | `{conv.common_enums}` § platform | 运行平台 |
| config_format | `{conv.common_enums}` § config_format（D3 新登记） | 配置片段（IPC 文档） |
| output_stream | `{conv.common_enums}` § output_stream（D3 新登记） | 命令输出块.stream（IPC 文档） |
| hub_close_code | `{conv.common_enums}` § hub_close_code（D3 新登记） | 通道关闭码 |

引用写法：字段类型以「`<枚举名>` 的 code」表示，不内联定义值表；枚举字段注释列出取值仅为可读性，定义以池为准。

#### 3.4.2 错误码总表（全局唯一，两份文档共用）

格式 `{BIZ}_{OBJECT}_{ERROR}`。所有 code 在本文与 `device-console-ipc.md` 中唯一。

| code | 触发条件 | 抛出层 | 代理自纠建议 |
|------|---------|--------|-------------|
| ADB_ENV_NOT_FOUND | 探测不到 adb（已配置路径、环境变量目录、PATH 均无） | core | 安装 Android platform-tools，或让开发者在客户端设置 adb 路径后重试 |
| ADB_ENV_UNUSABLE | adb 存在但无法执行或版本无法解析 | core | 检查 adb 是否完整安装；让开发者更换 adb 路径 |
| ADB_ENV_TIMEOUT | `adb version` 超过 5 s | core | 稍后重试；若持续，检查 adb server 是否卡死 |
| DEV_LIST_TIMEOUT | `adb devices -l` 超过 5 s | core | 重试；仍失败则提示开发者重启 adb server |
| DEV_TRACK_UNAVAILABLE | 设备跟踪连续失败 5 次后暂停 | core | 仅影响实时跟踪；重新调用 list 仍可获取快照 |
| DEV_STATE_OFFLINE | 设备 state=offline | core | 等待设备重新在线（可轮询 device_list_devices） |
| DEV_STATE_UNAUTHORIZED | 设备 state=unauthorized | core | 让开发者在设备上允许 USB 调试 |
| DEV_STATE_LOST | 执行中设备从列表消失 | core | 重新列出设备后重试 |
| DEV_SERIAL_NOT_FOUND | serial 不在列表 | core | 用 device_list_devices 取最新 serial |
| DEV_PROPS_TIMEOUT | `getprop` 或 `wm size` 超过 5 s | core | 重试 |
| DEV_CONNECT_FAILED | `adb connect` 回复 failed | core | 核对 ip:port 与设备 Wi-Fi；配对码模式需先 device_pair_wireless |
| DEV_CONNECT_TIMEOUT | `adb connect` 超过 15 s | core | 核对网段；重试 |
| DEV_CONNECT_UNPAIRED | `adb connect` 回复 failed to authenticate | core | 先完成配对（device_pair_wireless） |
| DEV_DISCONNECT_FAILED | `adb disconnect` 非零退出 | core | 列出设备确认目标后重试 |
| DEV_TCPIP_NOT_USB | 目标不是 USB 设备或不在 device 状态 | core | 用 device_list_devices 选一台 USB 设备 |
| DEV_TCPIP_FAILED | `adb tcpip` 非零退出或超时 | core | 确认设备已授权；重试 |
| DEV_TCPIP_REAPPEAR_TIMEOUT | 设备 10 s 内未重新出现 | core | 用 device_list_devices 确认设备 IP 后直接 device_connect_wireless |
| DEV_USB_SWITCH_FAILED | `adb usb` 非零退出 | core | 确认设备在线后重试 |
| DEV_PAIR_INVALID_ARG | 配对地址或配对码格式错误 | core | 地址为 ip:port，配对码为 6 位数字 |
| DEV_PAIR_CODE_INVALID | 配对码错误 | core | 让开发者核对设备「无线调试」页面的配对码 |
| DEV_PAIR_TIMEOUT | `adb pair` 超过 15 s | core | 核对网段后重试 |
| DEV_PAIR_UNREACHABLE | 配对地址连接被拒 / 网段不通 | core | 确认电脑与设备同一 Wi-Fi、设备已开启无线调试 |
| DEV_PAIR_BUSY | 已有配对流程进行中 | core | 等待当前流程结束后重试 |
| SCR_CAPTURE_TIMEOUT | 截图超过 10 s | core | 重试；持续超时则检查设备负载 |
| SCR_CAPTURE_INVALID | 输出不是合法 PNG，或不完整（被截断 / 没有结束块） | core | 附带前 200 字节里的可读文本（输出是 PNG 时不附带，PNG 拼进消息只会是乱码）；多为设备返回错误文本，先检查设备状态 |
| SCR_SAVE_FAILED | 桌面端保存截图到本地失败 | desktop | 让开发者检查目标路径 |
| INP_ARG_OUT_OF_RANGE | 坐标越界或滑动时长越界 | core | 用 device_get_props 取分辨率后修正坐标 |
| INP_TEXT_ASCII_ONLY | 文本含非 ASCII 字符 | core | v1 只支持 ASCII；中文需设备端输入法 |
| INP_KEY_UNKNOWN | 按键名不在常用键且不是 0–300 的数字 | core | 用 android_keycode 的 code 或数字键码 |
| INP_EXEC_FAILED | `input` 命令非零退出 | core | 检查设备状态后重试 |
| APP_LIST_TIMEOUT | 应用列表整体超过 20 s | core | 返回已解析部分并 partial=true；可缩小 scope 后重试 |
| APP_LABEL_NOT_FOUND | 应用不存在或没有可拉取的 APK（split APK 只取 base.apk） | core | 用 app_list_installed 确认包名 |
| APP_LABEL_FAILED | 区间读失败（exec-out 的 tail 与 head 非零退出等） | core | 设备或网络忙时会出现，重试 |
| APP_LABEL_PARSE_FAILED | APK 超过上限（300 MB）或解析不出显示名（资源混淆 / 加密 / 结构不合） | core | 该应用可能没有常规 label，界面回退包名展示 |
| APP_LABEL_TIMEOUT | 显示名解析整体超过 30 s（拉取或解析超时） | core | 设备或网络忙时会出现，重试 |
| APP_INSTALL_LOCAL_NOT_FOUND | 本地 APK 不存在 / 不可读 / 非 .apk | core | 修正 apkPath 为本机绝对路径 |
| APP_INSTALL_FAILED | 安装失败（附 INSTALL_FAILED_* 原因） | core | 按原因处理：签名不一致先卸载；存储不足清理空间；版本降级换更高版本 |
| APP_INSTALL_TIMEOUT | 安装超过 120 s | core | 设备可能仍在安装；稍后用 app_list_installed 确认 |
| APP_UNINSTALL_FAILED | 卸载失败（未安装 / 系统应用） | core | 用 app_list_installed 确认包名与是否系统应用 |
| APP_START_NOT_FOUND | 包未安装 | core | 用 app_list_installed 确认包名 |
| APP_START_NO_LAUNCHER | 无入口界面且未指定组件 | core | 指定 component（pkg/activity） |
| APP_START_FAILED | 启动异常（附原始输出） | core | 读输出中的 Exception 信息；确认权限 / 组件存在 |
| FIL_PATH_NOT_FOUND | 设备路径不存在 | core | 用 file_list_dir 逐级确认路径 |
| FIL_PATH_PERMISSION_DENIED | 设备路径需要 root | core | v1 不提供提权；换到可读目录（如 /sdcard） |
| FIL_PATH_NOT_DIR | 目标是文件而非目录 | core | 修正路径 |
| FIL_LOCAL_NOT_FOUND | 本地路径不存在 | core | 修正为本机绝对路径 |
| FIL_LOCAL_UNWRITABLE | 本地目录不可写 | core | 更换本地目录 |
| FIL_PUSH_FAILED | push 失败（目标目录不存在 / 存储不足等） | core | 先用 file_list_dir 确认目标目录 |
| FIL_PULL_FAILED | pull 失败（远端不存在 / 权限） | core | 确认远端路径与权限 |
| FIL_TRANSFER_TIMEOUT | 传输超时（60 s + 1 s/MB） | core | 确认设备存储与连接；大文件分批 |
| FIL_TRANSFER_CANCELLED | 传输被调用方取消 | core | 无需处理；重试时重新发起传输 |
| CMD_ARG_EMPTY | 命令字符串为空 | core | 传入非空命令 |
| CMD_ARG_TOO_LONG | 命令超过 4096 字符 | core | 拆分为多条命令 |
| CMD_ARG_TIMEOUT_RANGE | timeoutMs 不在 1 000–600 000 | core | 调整 timeoutMs |
| CMD_QUEUE_FULL | 该设备排队命令超过 32 条 | core | 等待运行中的命令结束后重试 |
| CMD_CANCEL_NOT_FOUND | 取消的命令 id 不存在或已结束 | core | 无需处理 |
| LOG_START_FAILED | logcat 进程启动失败 | core | 检查设备状态后重试 |
| LOG_ARG_INVALID | maxLines > 1 000、durationMs > 5 000 或级别非法 | core | 调整参数 |
| CFG_STORE_CORRUPT | 配置文件损坏，已备份后重建 | desktop | 让开发者确认配置已重置 |
| CFG_WRITE_FAILED | 配置写入失败 | desktop | 让开发者检查用户目录权限 |
| CFG_PROFILE_VALIDATE_FAILED | 已配对设备记录字段校验失败（host / port / connectionMode） | desktop | 修正 host / port |
| CFG_PROFILE_ALIAS_DUPLICATE | **已退役（v1.2）**：已配对设备别名不再要求唯一，此码不再抛出；码位保留不复用 | — | — |
| CFG_PROFILE_NOT_FOUND | 已配对设备记录不存在 | desktop | 重新读取已配对设备列表 |
| CFG_PAIRING_NOT_FOUND | **已退役（v1.2）**：配对记录已并入已配对设备，此码不再抛出；码位保留不复用 | — | — |
| MCP_CONFIG_UNREADABLE | AI 工具配置文件不可读 | desktop | 让开发者检查文件权限 |
| MCP_CONFIG_INVALID | 配置文件解析失败（JSON / TOML 语法错误） | desktop | 让开发者修复文件；此时不写入 |
| MCP_CONFIG_UNSUPPORTED | TOML 使用了仓内解析器不支持的特性 | desktop | 让开发者改用导出片段手工添加 |
| MCP_NODE_NOT_FOUND | 找不到系统 Node 可执行文件 | desktop | 安装 Node 22+ 并确保在 PATH |
| MCP_BACKUP_FAILED | 备份失败 | desktop | 让开发者检查目录权限；未写入 |
| MCP_WRITE_FAILED | 写入失败，已回滚 | desktop | 让开发者关闭占用文件的程序后重试 |
| MCP_VALIDATION_FAILED | 写入后校验失败，已回滚 | desktop | 报告问题；未留下损坏文件 |
| MCP_TOOL_UNKNOWN | 未知的目标工具 | desktop | 使用 ai_tool 的 code |
| HUB_TOKEN_REJECTED | 通道 token 校验失败，服务端关闭（4001） | desktop 服务端 | 仅记录；不影响工具 |
| HUB_FRAME_INVALID | 通道帧无法解析或超 8 MB（4003） | desktop 服务端 | 仅记录；不影响工具 |
| SYS_ARG_INVALID | 通用参数校验失败（details.field 指出字段） | core / mcp / desktop | 按 details.message 修正参数 |
| SYS_WRITE_FAILED | 桌面端写入本地文件失败（导出片段保存等） | desktop | 让开发者检查目标路径 |
| SYS_INTERNAL_ERROR | 未预期错误 | 任意 | 附 cause 摘要；报告问题 |

#### 3.4.3 配置项与常量

| 常量 | 值 | 用途 |
|------|----|------|
| 超时：adb version | 5 000 ms | 环境探测 |
| 超时：devices -l / getprop / wm size | 5 000 ms | 设备查询 |
| 超时：adb connect / adb pair | 15 000 ms | 无线接入 |
| 超时：等待设备上线 / 重新出现 | 5 000 / 10 000 ms | connect / tcpip 之后 |
| 窗口：无线服务发现 | 默认 5 000 ms，范围 1–120 000 ms | mDNS 浏览：配对后取连接端口 / 已配对设备刷新端口用 5 s；二维码等待扫码用 120 s（`first` 模式） |
| 组播端点：mDNS | `224.0.0.251:5353` | 无线服务发现（`dgram` 自实现，ADR-016） |
| 去重键：发现结果 | `(serviceType, name)` | 同一服务多次应答只保留一条 |
| 重发：mDNS 查询 | 首次 1 000 ms，之后逐次加倍，封顶 4 000 ms | 窗口内无应答时重发 PTR 查询（RFC 6762 §5.2）：退到随机端口后收不到设备的主动通告，只有重发才能发现「窗口中途才开始广播」的设备 |
| 上限：mDNS 发现跟踪 | 条目 / SRV / 主机名合计 ≤ 256；每个主机名 ≤ 16 个地址 | 局域网内任何主机都能应答，超出部分丢弃不报错 |
| 组播 IP TTL | 255（RFC 6762 §11） | mDNS 查询 |
| 超时：截图 | 10 000 ms | 截图 |
| 超时：input | 10 000 ms | 触控与按键 |
| 超时：应用列表整体 | 20 000 ms（并发 4） | 应用列表 |
| 超时：安装 / 卸载 | 120 000 / 60 000 ms | 应用装卸 |
| 超时：启动应用 | 15 000 ms | am start |
| 超时：文件传输 | 60 000 ms + 1 000 ms/MB | push / pull |
| 超时：shell 命令 | 默认 30 000 ms，范围 1 000–600 000 ms | 命令执行 |
| 上限：每设备并发短命令 / 排队 | 4 / 32 | 并发控制 |
| 上限：命令输出 | stdout、stderr 各 1 MB | 截断标记 truncated |
| 上限：截图输出 | 32 MB | `exec-out screencap -p` 的单次输出；超过判 SCR_CAPTURE_INVALID，不返回不完整的图 |
| 上限：显示名区间读 | 16 MB | `core.apps.label` 单次区间读的输出与条目大小上限（尾块 / manifest / arsc）；超过归 APP_LABEL_PARSE_FAILED |
| 上限：区间条目解压输出 | 300 MB | DEFLATED 条目解压的输出上限（解压炸弹防护） |
| 超时：显示名解析 | 30 s | `core.apps.label` 拉取 + 解析的整体上限 |
| 上限：日志会话缓冲 / 界面投递批 | 5 000 行（上限 50 000）/ 每 100 ms 或 50 行 | logcat 背压 |
| 上限：代理有界读取 | ≤ 1 000 行且 ≤ 5 000 ms | logcat.read |
| 上限：通道帧 | 8 MB | hub |
| 清单：常见属性 | 52 项 | 系统属性的中文名；键在清单内才附 label（3.4.4） |
| 规则：属性分组 | 13 组，先匹配者优先 | 每条系统属性恰属一个分组（3.4.4） |
| 槽位 | `{slots.mcp_server_name}`、`{slots.mcp_bin}`、`{slots.config_dir_win}`、`{slots.config_dir_posix}` | 注册器与通道发现文件路径（IPC 文档） |

#### 3.4.4 属性注释规则（常见属性清单与分组）

> `core.devices.detail` 对每条设备属性按键名做两项标注：常见属性附中文名 `label`，每条属性归入一个分组 `group`（枚举池 `property_group`）。规则以常量表加纯函数实现在共享核心（零运行时依赖，ADR-018），核心对两端给出同一份标注结果（`device_get_props` 返回时只保留中文名，见 4.4.3）。核心包级导出 `annotateProperty(key): PropertyAnnotation`（`PropertyAnnotation = { label?: string; group: PropertyGroupCode }`，`PropertyGroupCode` 即 `property_group` 的 code）、`annotateProperties(props)`（输入裸键值行，返回 `DeviceProperty[]`）与分组的显示顺序 `PROPERTY_GROUPS`（`PropertyGroupCode[]`，顺序 = 分组规则的组顺序）；另导出两张常量表 `COMMON_PROPERTY_LABELS`、`PROPERTY_GROUP_RULES` 与记法翻译函数 `compilePropertyRule(rule)`，供测试逐项比对（v1.6 回写，名称与形态按实现写明）。

**判定**：

1. `label`：键精确等于「常见属性清单」里的某个键 → 取该表中文名；否则没有 `label`（序列化时省略该字段）。
2. `group`：自上而下逐行匹配「分组规则」，首个命中的行即分组；都不命中 → `other`。每条属性恰属一个分组；带中文名的常见属性同样有分组。
3. 规则记法：点分名 + 通配，整键锚定、按 `.` 分段比较。`*` 恰好一段；`**` 零或多段；不带通配的名匹配自身及其子孙（`ro.hardware` 同时命中 `ro.hardware` 与 `ro.hardware.egl`）。同一行里的多个规则是「或」关系。比较区分大小写（规则全小写，`DEVICE_PROVISIONED` 这样的键不命中）。键以规则为前缀（停在段边界上）即算命中，所以 `**.build` 的含义是「任意一段恰为 `build`」（`ro.vendor.build.date`、`xro.build`、`build` 都命中），`**.product.cpu` 命中 `ro.product.cpu.abi`（v1.6 回写：实现与设计期的校准口径一致，这里把口径写明）。
4. 输出顺序：带中文名的属性在前、按清单顺序；其余保持设备返回顺序。属性集合以设备实际返回为准，清单里的键设备没有时不补占位；原始键与值原样保留。

**常见属性清单**（52 项。依据：#1–#18 与 #31–#52 共 40 项是 Android 通用属性，#19、#20 是小米属性，这 42 项在联调真机（小米 M2102J2SC，Android 13）上全部存在；#21–#30 共 10 项厂商属性在 GitHub 公开代码检索中均有引用，未在对应厂商的真机上验证——设备没有该键时只是不出现这一行，没有副作用）：

| # | 属性键 | 中文名 |
|---|--------|--------|
| 1 | `ro.product.marketname` | 产品名称 |
| 2 | `ro.product.model` | 型号 |
| 3 | `ro.product.brand` | 品牌 |
| 4 | `ro.product.manufacturer` | 制造商 |
| 5 | `ro.product.name` | 产品代号 |
| 6 | `ro.product.device` | 设备代号 |
| 7 | `ro.build.version.release` | Android 版本 |
| 8 | `ro.build.version.sdk` | SDK 级（API 级别） |
| 9 | `ro.build.version.security_patch` | 安全补丁级别 |
| 10 | `ro.vendor.build.security_patch` | 厂商分区安全补丁级别 |
| 11 | `ro.build.version.incremental` | Build 号 |
| 12 | `ro.build.display.id` | 系统版本号（Build 显示名） |
| 13 | `ro.build.id` | Build ID |
| 14 | `ro.build.fingerprint` | 构建指纹 |
| 15 | `ro.build.type` | 构建类型 |
| 16 | `ro.build.tags` | 构建签名标签 |
| 17 | `ro.build.date` | 构建时间 |
| 18 | `ro.build.flavor` | 构建变体 |
| 19 | `ro.miui.ui.version.name` | MIUI 版本（小米） |
| 20 | `ro.mi.os.version.name` | 澎湃 OS 版本（小米） |
| 21 | `ro.build.version.emui` | EMUI 版本（华为 / 荣耀） |
| 22 | `ro.build.version.magic` | MagicOS 版本（荣耀） |
| 23 | `ro.build.version.oneui` | One UI 版本（三星） |
| 24 | `ro.build.version.opporom` | ColorOS 版本（OPPO） |
| 25 | `ro.build.version.oplusrom` | ColorOS 版本（OPPO / 一加，较新机型） |
| 26 | `ro.build.version.oxygen` | OxygenOS 版本（一加） |
| 27 | `ro.build.version.realmeui` | realme UI 版本（realme） |
| 28 | `ro.vivo.os.version` | vivo OS 版本（vivo） |
| 29 | `ro.vivo.os.build.display.id` | 系统版本号（vivo） |
| 30 | `ro.build.version.bbk` | 系统版本号（vivo，旧机型） |
| 31 | `ro.product.cpu.abi` | CPU 架构 |
| 32 | `ro.product.cpu.abilist` | 支持的 ABI 列表 |
| 33 | `ro.soc.manufacturer` | SoC 厂商 |
| 34 | `ro.soc.model` | SoC 型号 |
| 35 | `ro.board.platform` | 芯片平台（代号） |
| 36 | `ro.hardware.egl` | 图形驱动（EGL） |
| 37 | `ro.hardware.vulkan` | 图形驱动（Vulkan） |
| 38 | `gsm.version.baseband` | 基带版本 |
| 39 | `ro.sf.lcd_density` | 屏幕密度（dpi） |
| 40 | `ro.boot.verifiedbootstate` | 启动校验状态 |
| 41 | `ro.boot.flash.locked` | Bootloader 是否锁定（1 = 已锁） |
| 42 | `ro.boot.vbmeta.device_state` | 设备锁定状态 |
| 43 | `ro.boot.secureboot` | 安全启动 |
| 44 | `ro.boot.slot_suffix` | 当前启动槽位（A / B） |
| 45 | `ro.boot.bootreason` | 本次开机原因 |
| 46 | `ro.secure` | 是否启用安全限制（1 = adb shell 无 root） |
| 47 | `ro.debuggable` | 是否可调试（1 = userdebug / eng） |
| 48 | `ro.adb.secure` | adb 授权校验（1 = 开启） |
| 49 | `ro.crypto.state` | 数据加密状态 |
| 50 | `persist.sys.locale` | 系统语言与地区 |
| 51 | `persist.sys.timezone` | 系统时区 |
| 52 | `dalvik.vm.heapsize` | 应用 Java 堆上限 |

**分组规则**（13 组；行的顺序即匹配顺序，也是界面上的分组显示顺序）：

| 顺序 | 分组 | 匹配规则（任一命中即归入） |
|------|------|--------------------------|
| 1 | `build` 系统版本与构建 | `ro.build`、`**.build` |
| 2 | `hardware` 硬件平台 | `ro.hardware`、`ro.board`、`ro.soc`、`**.product.cpu`、`ro.chipname`、`ro.arch`、`ro.baseband`、`ro.revision` |
| 3 | `product` 产品信息 | `ro.product`、`ro.serialno` |
| 4 | `boot` 启动与安全 | `ro.boot`、`ro.bootimage`、`ro.bootloader`、`ro.bootmode`、`ro.secure`、`ro.debuggable`、`ro.adb`、`service.adb`、`persist.sys.usb`、`sys.usb`、`init.svc.adbd`、`ro.secureboot`、`ro.frp`、`ro.organization_owned`、`ro.control_privapp_permissions`、`security`、`selinux`、`ro.virtual_ab`、`persist.security.adbinput`、`persist.security.adbinstall` |
| 5 | `storage` 存储与加密 | `dev`、`partition`、`vold`、`ro.crypto` |
| 6 | `services` 系统服务状态 | `init`、`service`、`sys.system_server`、`ro.lmk`、`hwservicemanager`、`ro.iorapd`、`events` |
| 7 | `network` 网络与通话 | `**.gsm`、`**.ril`、`**.rild`、`**.radio`、`**.telephony`、`**.net`、`**.wifi`、`**.wlan`、`**.bluetooth`、`**.nfc`、`ro.carrier`、`persist.data`、`persist.rmnet`、`persist.rcs`、`persist.tel`、`ro.com.android.dataroaming`、`ro.com.android.mobiledata` |
| 8 | `media` 多媒体与外设 | `audio`、`aaudio`、`af`、`ro.af`、`media`、`mmp`、`sensors`、`**.audio`、`**.camera`、`**.media`、`**.display`、`**.graphics`、`ro.surface_flinger`、`ro.hwui`、`debug.hwui`、`debug.sf`、`ro.sf`、`ro.egl`、`debug.egl`、`ro.gfx`、`ro.opengles`、`ro.kernel.qemu.gles`、`sys.haptic`、`sys.volume`、`ro.vibrator`、`ro.lcd`、`ro.light`、`persist.mm` |
| 9 | `runtime` 运行时与兼容性 | `dalvik`、`pm`、`odsign`、`ro.dalvik`、`persist.dalvik`、`ro.zygote`、`ro.vndk`、`ro.treble`、`ro.actionable_compatible_property`、`ro.malloc`、`arm64`、`ro.bionic`、`ro.property_service`、`ro.apex`、`ro.postinstall` |
| 10 | `debug` 调试与日志 | `debug`、`log`、`logd`、`logredirector`、`persist.debug`、`persist.logd`、`persist.log`、`ro.logd`、`ro.log.tag`、`persist.traced`、`persist.timed`、`persist.mtb` |
| 11 | `vendor` 厂商定制 | `ro.miui`、`ro.mi`、`ro.xiaomi`、`ro.millet`、`ro.huawei`、`ro.hw`、`ro.honor`、`ro.oplus`、`ro.oppo`、`ro.vivo`、`ro.samsung`、`ro.google`、`ro.meizu`、`persist.sys.miui`、`persist.sys.mi`、`persist.sys.xiaomi`、`persist.sys.millet`、`persist.sys.huawei`、`persist.sys.hw`、`persist.sys.honor`、`persist.sys.oplus`、`persist.sys.oppo`、`persist.sys.vivo`、`persist.sys.samsung`、`persist.sys.google`、`persist.sys.meizu`、`ro.vendor`、`persist.vendor`、`vendor`、`odm`、`ro.odm`、`miui`、`miui_daemon`、`mcd`、`ro.netflix`、`qcom` |
| 12 | `config` 系统配置与状态 | `sys`、`persist.sys`、`persist.device_config`、`cache_key`、`config`、`cache`、`ro.config`、`ro.com`、`ro.enable`、`ro.zk`、`persist.wm`、`persist.fuse_sdcard`、`persist.backup`、`persist`、`ro.fota`、`ro.rom` |
| 13 | `other` 其他 | 以上都不命中 |

`config` 行里的 `persist` 是兜底：前面各行都没命中的 `persist.*` 都归入系统配置与状态。

**校准记录**：规则套到联调真机的全量 getprop（1219 条）上，各分组条数为 系统版本与构建 83、硬件平台 22、产品信息 50、启动与安全 60、存储与加密 95、系统服务状态 152、网络与通话 148、多媒体与外设 141、运行时与兼容性 62、调试与日志 71、厂商定制 103、系统配置与状态 225、其他 7（v1.6 回写：设计时按行解析得 1218 条，代码阶段发现 `parseGetprop` 会丢掉值跨多行的属性，修复后多出 `persist.sys.boot.reason.history` 一条，归系统配置与状态，其余各组不变）。同一份样本按两段命名空间统计，至少有 2 条属性的命名空间有 78 个（`persist.sys.*` 155、`init.svc.*` 140、`dev.mnt.*` 66……），所以不按前缀原样分组，而是按语义归并。

## 4. 聚合根详细设计

| 聚合根 | 本文章节 | 说明 |
|--------|---------|------|
| 设备（含连接方式 / 设备属性 / 应用 / 文件条目 / 截图 / 输入事件 / 文件传输 / 命令记录 / 日志会话 / 日志行；子流程 配对流程；值对象 mDNS 服务条目） | 4.1.1 / 4.2 / 4.3 / 4.4 | 核心承载，本文完整设计 |
| 活动事件 | 4.1.2 / 4.4.4 | 核心产出，通道帧即其跨进程形态 |
| MCP 注册、客户端设置、已配对设备 | `device-console-ipc.md` 第 4 章 | 桌面端承载 |

### 4.1 领域模型

#### 4.1.1 聚合根：设备

**管理模式声明**：不适用（见 1.3 D-10）。**表结构组合**：不适用——本产品无数据库，对象以 TypeScript 接口存在于内存；标准字段（审计 / 乐观锁 / 软删除 / code / number / source / manage_mode）：不适用，原因同上（无持久化主表）。主键命名 / 类型：不适用。

**领域对象与字段**（类型即核心导出的接口名）：

| 对象 | 接口 | 字段 | 类型 | 枚举来源 | 说明 |
|------|------|------|------|---------|------|
| 设备 | `Device` | serial | string | — | adb 序列号（tcp 设备为 ip:port；adb 经 mDNS 自动连上的传输是服务名 `adb-<序列号>-<后缀>._adb-tls-connect._tcp`） |
| | | state | `device_state` 的 code | 枚举池 | 不含 connecting（见 4.2.1） |
| | | transport | `device_transport` 的 code | 枚举池 | 由 serial 推断（含冒号或 mDNS 服务名 → tcp） |
| | | connectionMode | `connection_mode` 的 code | 枚举池 | usb 设备为 usb；tcp 设备查记录，未命中 wireless_tcpip |
| | | model / product | string | — | 来自 `devices -l` 的 model / product 字段 |
| | | address | string（可缺省） | — | 仅 mDNS 自动连接的传输带：解析到的 ip:port；界面以此代替 serial 展示，操作仍用 serial。adb 的 mDNS 发现记录过期后沿用上次解析结果或向设备询问，此时可能只有主机、没有端口（v1.10，取法见 4.4.2 core.devices.list） |
| 连接方式（值对象） | `ConnectionMode` | mode / host / port | `connection_mode` code / string / number | 枚举池 | 嵌入设备；tcp 设备的 host / port 取自 serial，自动连接的取自 address（此时 port 可为 null） |
| 设备属性（值对象） | `DeviceProperty` | key / value | string | — | getprop 行；原始键值原样保留 |
| | | label | string（可缺省） | — | 常见属性的中文名；键在 3.4.4 常见属性清单内才有，否则省略 |
| | | group | `property_group` 的 code | 枚举池 | 所属分组；每条属性恰有一个，按 3.4.4 分组规则判定 |
| 应用（实体） | `AppInfo` | package | string | — | 包名 |
| | | name | string | — | v1 取包名 |
| | | versionName / versionCode | string \| null / number \| null | — | dumpsys package |
| | | system / enabled | boolean | — | 系统应用 / 已启用 |
| 文件条目（值对象） | `FileEntry` | path / name | string | — | 完整路径 / 名称 |
| | | size | number | — | 字节 |
| | | isDir | boolean | — | 目录 |
| | | mtime | string \| null | — | ISO 时间（设备时区未知，按原值换算） |
| 截图（实体） | `Screenshot` | id | string | — | `scr_` 前缀 |
| | | serial / width / height | string / number / number | — | |
| | | bytes / tookMs | number / number | — | 字节数 / 核心侧耗时 |
| | | takenAt | string | — | ISO |
| | | source | `activity_source` 的 code | 枚举池 | |
| | | png | Uint8Array | — | PNG 字节 |
| 输入事件（实体） | `InputEvent` | id / serial / at | string | — | `in_` 前缀 |
| | | type | `input_type` 的 code | 枚举池 | |
| | | args | Record\<string, string \| number\> | — | 坐标 / 文本 / 键码 |
| | | source | `activity_source` 的 code | 枚举池 | |
| 文件传输（实体） | `FileTransfer` | id / serial | string | — | `ft_` 前缀 |
| | | direction | `transfer_direction` 的 code | 枚举池 | |
| | | local / remote | string | — | 本地路径 / 设备路径 |
| | | bytes | number | — | 已传输字节 |
| | | status | `transfer_status` 的 code | 枚举池 | |
| | | startedAt / endedAt / durationMs | string / string \| null / number \| null | — | |
| | | message | string \| null | — | 失败原因 |
| 命令记录（实体） | `CommandRecord` | id / serial / source | string / string / `activity_source` code | 枚举池 | `cmd_` 前缀 |
| | | command | string | — | 原始命令字符串 |
| | | argv | string[] | — | 实际执行的 argv（含 `-s serial shell -T`） |
| | | stdout / stderr | string | — | 各 ≤ 1 MB |
| | | exitCode | number \| null | — | 超时 / 取消为 null |
| | | startedAt / durationMs | string / number | — | |
| | | status | `command_status` 的 code | 枚举池 | |
| | | truncated | boolean | — | 输出被截断 |
| 日志会话（实体） | `LogcatSession` | id / serial | string | — | `log_` 前缀 |
| | | filters | `LogcatFilters` | log_level（公共） | `{ levelMin?, tags?, pid?, keyword? }` |
| | | startedAt / endedAt | string / string \| null | — | |
| | | endReason | `logcat_end_reason` 的 code \| null | 枚举池 | |
| | | droppedLines | number | — | 缓冲溢出丢弃行数 |
| 日志行（值对象） | `LogcatLine` | time | string | — | ISO（年份取本机当前年） |
| | | pid | number | — | |
| | | level | `log_level` 的 code | 公共枚举 | |
| | | tag / message | string | — | |

**领域不变量**：INV-01 ~ INV-07（2.2）。**领域服务**：即 4.4.2 的核心能力。**业务规则常量**：3.4.3。**数据溯源与冗余**：不适用——无持久化、无跨表冗余；事件只带 id（INV-02）。**标签池**：本聚合根无标签池。

#### 4.1.2 聚合根：活动事件

| 接口 | 字段 | 类型 | 说明 |
|------|------|------|------|
| `ActivityEvent` | id | string | `evt_` 前缀 |
| | type | `activity_type` 的 code | 枚举池 |
| | serial | string \| null | 配对事件在设备上线前为 null |
| | source | `activity_source` 的 code | 产生者 |
| | at | string | ISO |
| | payload | 见下表 | 按 type 取形态 |

| type | payload 字段 |
|------|-------------|
| screenshot | screenshotId、serial、width、height、tookMs、bytes；通道帧另带 pngBase64 |
| command | commandId、serial、command（≤ 256 字符预览）、status、exitCode、durationMs、truncated、stdoutPreview / stderrPreview（各 ≤ 4 KB） |
| input | inputId、serial、inputType（`input_type` code）、args |
| app | serial、action（`app_action` code）、package、ok、message |
| file | transferId、serial、direction、local、remote、bytes、status、message |
| connection | serial \| null、host、port、action（`connection_action` code）、ok、message |

不变量：不可变；id 全局唯一；payload 只含 id 与摘要。

### 4.2 状态模型

#### 4.2.1 设备（`device_state`）

| 状态 | 定义 | 可执行操作 |
|------|------|-----------|
| device | adb 报告在线且已授权 | 全部 |
| offline | adb 已知但不可达 | 仅 detail 读取尝试（返回 DEV_STATE_OFFLINE） |
| unauthorized | 未在设备上允许调试 | 无（返回 DEV_STATE_UNAUTHORIZED） |
| recovery | recovery 模式 | 无 |

> `connecting` 为客户端进度态，仅出现在桌面端 `ipc:event.pairing`，不进入 `Device.state`。

| 流转 | 触发方 |
|------|-------|
| absent → device | adb（USB 插入 / connect 成功 / 授权通过） |
| device → offline / absent | adb（拔出 / 断网 / 超时） |
| device ↔ unauthorized | adb（adbd 重启 / 设备上允许或拒绝） |
| device / offline → recovery | adb |

驳回 / 撤回：不适用。状态历史：不持久化，仅活动流水会话内记录连接变化。

#### 4.2.2 配对流程（`pairing_status` / `pairing_method`）

| 状态 | 进入条件 | 触发方 |
|------|---------|-------|
| idle | 流程创建 | 开发者 / 代理 |
| waiting | （仅二维码方式）`core.wireless.discover({ services: ['pairing'], mode: 'first' })` 开始等待设备广播配对服务 | 开发者 |
| pairing | `core.pair.start` 发起 | 开发者 / 代理 |
| paired | adb 确认 | adb |
| discovering | `core.wireless.discover({ services: ['connect'] })` 查找连接端口；窗口结束或调用方手填地址后离开 | 开发者 / 代理 |
| connecting | `core.devices.connect` 发起（连接地址） | 开发者 / 代理 |
| failed | 任一步失败（携带 3.4.2 的 DEV_PAIR_* / DEV_CONNECT_*） | 核心 |
| （终态）设备 device | 设备上线 | adb |

> 回退：`waiting` 超时（120 s）/ 取消 → `idle`；`discovering` 5 s 内未发现 → `paired`（调用方手填）。发现步骤本身不产生 failed（1.3 D-12）。
> 配对方式（`pairing_method`）：`code` 配对码，两端可用；`qr` 二维码，仅桌面端（需要人扫码），MCP 的 `device_pair_wireless` 只提供配对码。
> 失败在接口层面表现为 reject（1.3 D-04）；waiting / pairing / discovering / connecting 进度经 `ipc:event.pairing` 到达桌面端。

#### 4.2.3 命令记录（`command_status`）

| 状态 | 进入条件 | 触发方 |
|------|---------|-------|
| running | `core.shell.run` 发起 | 开发者 / 代理 |
| succeeded / failed | exitCode = 0 / ≠ 0 | adb |
| timeout | 超过 timeoutMs 被终止 | 核心 |
| cancelled | 调用方取消 / 宿主退出 / 设备丢失时仍在排队 | 开发者 / 代理 / 核心 |
| failed（device lost） | 设备丢失时正在运行 | 核心（INV-01） |

终态不可逆；无状态历史持久化。

### 4.3 子流程设计

**子流程清单**

| 子流程 | 触发条件 | 所属 | 内部接口 |
|--------|---------|------|---------|
| 配对流程 | 提交配对码（开发者 / 代理）或展示二维码（仅开发者）；同一时刻一个 | 设备控制台域（父不是某台设备） | 配对码：步骤 ① `core.pair.start`。二维码：步骤 ⓪ `core.wireless.discover({ services: ['pairing'], mode: 'first' })` → ① `core.pair.start`。共用：步骤 ② `core.wireless.discover({ services: ['connect'] })`（取连接端口，可跳过）③ `core.devices.connect`；无其他隐藏接口 |

**I/O 契约**

| 子流程 | 输入 | 输出 | 输出写入 |
|--------|------|------|---------|
| 配对流程 | 配对码方式：host:port（配对地址）、配对码（仅内存）、source；二维码方式：无线服务发现得到的 host:port、密码（仅内存）、source；连接步：连接地址 host:port（自动发现预填或手填）、可选别名 | paired → discovering → connecting → 设备（serial=host:port、transport=tcp）；或 `DEV_PAIR_*` / `DEV_CONNECT_*` | 设备（新增 / 状态）；已配对设备（仅桌面端，连接成功后自动写入）；活动事件 connection |

**内部状态模型**：`PairingFlow { method: pairing_method code; state: pairing_status code; host; port; startedAt; error?: { code, message } }`，只存在于调用链与桌面端进度事件中，不持久化。**内部领域模型**：无需展开——发现与配对 / 连接各自是一次独立调用（mDNS / adb），没有独立实体；发现结果 `MdnsService` 是值对象。

**端口切换流程**不设子流程：`core.devices.tcpip` 为单次能力（含等待），终态直接写入设备状态（1.3 D-04；PRD D2-3）。

### 4.4 接口设计

#### 4.4.1 接口清单（三层模型在工具形态下的映射）

三层分类映射：**核心能力 = 服务接口**（唯一的业务实现）；**MCP 工具 = 服务接口面向代理的发布形态**（开放主机服务）；**IPC 通道 = 管理接口**（面向桌面端，见 IPC 文档）；**动作接口 / 工作流回调**：不适用。

| # | 能力（AA 编码） | core | MCP 工具 | 角色 | 活动事件 |
|---|----------------|------|---------|------|---------|
| 1 | 环境检测（D-01-01） | `core.env.detect` | —（MCP 启动时经核心探测；客户端已配置 adbPath 时优先用它） | 开发者 | — |
| 2 | 设备列表（C-01-01） | `core.devices.list` | `device_list_devices` | 两者 | — |
| 3 | 设备状态跟踪（C-01-02） | `core.devices.track` | — | 开发者 | — |
| 4 | 设备详情（C-01-04） | `core.devices.detail` | `device_get_props` | 两者 | — |
| 5 | 无线连接 / 配对后连接（C-03-02 / C-02-02） | `core.devices.connect` | `device_connect_wireless` | 两者 | connection(connect) |
| 6 | 断开无线设备（C-03-03） | `core.devices.disconnect` | `device_disconnect_wireless` | 两者 | connection(disconnect) |
| 7 | 切换到 TCP 端口（C-03-01） | `core.devices.tcpip` | `device_switch_tcpip` | 两者 | connection(tcpip) |
| 8 | 切回 USB（C-03-03） | `core.devices.usb` | `device_switch_usb` | 两者 | connection(usb) |
| 9 | 无线调试配对（C-02-01） | `core.pair.start` | `device_pair_wireless` | 两者（二维码仅开发者） | connection(pair) |
| 9a | 无线服务发现（C-02-03，v1.2 新增） | `core.wireless.discover` | `device_discover_wireless` | 两者 | —（只读，无事件） |
| 10 | 截图（C-04-01） | `core.screen.capture` | `screen_take_screenshot` | 两者 | screenshot |
| 11 | 点按（C-04-02） | `core.input.tap` | `input_send_tap` | 两者 | input |
| 12 | 滑动（C-04-02） | `core.input.swipe` | `input_send_swipe` | 两者 | input |
| 13 | 输入文字（C-04-03） | `core.input.text` | `input_send_text` | 两者 | input |
| 14 | 按键（C-04-03） | `core.input.key` | `input_send_key` | 两者 | input |
| 15 | 应用列表（C-05-01） | `core.apps.list` | `app_list_installed` | 两者 | — |
| 15a | 应用显示名（C-05-01，v1.8 新增） | `core.apps.label` | —（桌面端专用：按需单个解析显示名，代理暂不需要） | 开发者 | — |
| 16 | 安装应用（C-05-02） | `core.apps.install` | `app_install_apk` | 两者 | app(install) |
| 17 | 卸载应用（C-05-02） | `core.apps.uninstall` | `app_uninstall_package` | 两者 | app(uninstall) |
| 18 | 启动应用（C-05-03） | `core.apps.start` | `app_start_package` | 两者 | app(start) |
| 19 | 停止应用（C-05-03） | `core.apps.stop` | `app_stop_package` | 两者 | app(stop) |
| 20 | 文件浏览（C-06-01） | `core.files.list` | `file_list_dir` | 两者 | — |
| 21 | 推送文件（C-06-02） | `core.files.push` | `file_push_local` | 两者 | file |
| 22 | 拉取文件（C-06-03） | `core.files.pull` | `file_pull_remote` | 两者 | file |
| 23 | 命令执行（C-07-01） | `core.shell.run` / `core.shell.cancel` | `shell_run_command` | 两者 | command |
| 24 | 实时日志 / 日志过滤（C-08-01 / C-08-02） | `core.logcat.start` / `core.logcat.read` | `logcat_read_lines`（过滤为参数） | 两者 | — |
| 25 | 活动事件订阅 | `core.events.on` | （内部：通道客户端订阅后推送） | 两者 | — |
| 26 | 初始化 | `core.instance.create` | （MCP 服务启动时调用） | — | — |

**服务依赖清单**

| 调用方（工具 / 通道） | 依赖的核心方法 |
|----------------------|---------------|
| 全部工具 | `core.instance.create` |
| device_* | `core.devices.list` / `detail` / `connect` / `disconnect` / `tcpip` / `usb`、`core.pair.start`、`core.wireless.discover`（仅 device_discover_wireless） |
| screen_take_screenshot | `core.screen.capture` |
| input_* | `core.input.tap` / `swipe` / `text` / `key` |
| app_* | `core.apps.*` |
| file_* | `core.files.*` |
| shell_run_command | `core.shell.run`（超时由调用方 `signal` 触发 `core.shell.cancel`） |
| logcat_read_lines | `core.logcat.read` |
| 通道客户端 | `core.events.on` |

#### 4.4.2 核心能力契约（core API）

通用约定：所有能力 `async`；失败 reject `CoreError`；`source` 由 `core.instance.create` 决定并写入活动事件；下文「错误」只列本能力特有的码，通用的 `DEV_STATE_OFFLINE` / `DEV_STATE_UNAUTHORIZED` / `DEV_STATE_LOST` / `DEV_SERIAL_NOT_FOUND` / `ADB_ENV_NOT_FOUND` / `SYS_ARG_INVALID` / `SYS_INTERNAL_ERROR` 对所有需要设备的能力适用，不再逐条重复。

##### core.instance.create(options) → Core

- **用途**：创建核心实例；执行器、来源、事件汇可注入（测试永不触碰真实 adb，P-06）。
- **参数**：

| 名称 | 类型 | 必填 | 说明 |
|------|------|------|------|
| runner | `Runner` | 否 | 默认真实执行器（spawn）；测试注入 fake |
| source | `activity_source` code | 是 | 本进程身份：client（桌面端）/ mcp（MCP 服务） |
| adbPath | string | 否 | 覆盖探测到的 adb 路径。两端口径一致（PRD 4.1.1）：桌面端传客户端设置里的 adbPath；MCP 服务启动时经核心平台抽象层的 `readClientAdbPath()` 读同一份 settings.json，读到且文件存在才传，否则不传、走自动探测 |
| events | `{ on(handler) }` 事件汇 | 否 | 默认进程内事件汇 |
| now | `() => number` | 否 | 时钟注入（测试） |
| dgram | `{ createSocket(): DgramSocketLike }` 套接字工厂 | 否 | v1.2 新增。默认 Node `dgram`，只供 `core.wireless.discover` 使用；测试注入 fake（P-06）。`DgramSocketLike` = `{ bind, addMembership, setMulticastTTL, setMulticastInterface, send, on('message', (buf, rinfo)), close }` |

- **返回**：`Core` 实例（本节全部能力 + `events`）。
- **错误**：SYS_ARG_INVALID（source 非法）。
- **副作用**：不调用 adb；首次调用设备能力时解析 adb 路径。

##### core.env.detect(options?) → Promise\<AdbEnv\>

- **用途**：确认 adb 可用并定位来源（对象模型：客户端设置 adbPath）。
- **参数**：adbPath?: string（覆盖）；timeoutMs?: number。
- **返回**：

| 字段 | 类型 | 说明 |
|------|------|------|
| ok | boolean | 可用 |
| path | string \| null | adb 绝对路径 |
| version | string \| null | 如 `Android Debug Bridge version 1.0.41` |
| source | `adb_source` code \| null | manual / env / path |
| error | `{ code, message } \| null` | 不可用时的原因 |

- **错误**：不 reject——不可用以 `ok=false + error` 表达（ADB_ENV_NOT_FOUND / ADB_ENV_UNUSABLE / ADB_ENV_TIMEOUT）。
- **副作用**：`adb version`；超时 5 000 ms；不产生活动事件。

##### core.devices.list() → Promise\<Device[]\>

- **用途**：当前 adb 可达的全部设备，每次实时查询。
- **参数**：无。
- **返回**：`Device[]`（4.1.1），按 serial 排序。同一台设备只出一条：adb 经 mDNS 自动连上的传输，与按地址连接（同主机）或 USB（序列号嵌在服务名里）的传输并存时并入后者。
- **错误**：DEV_LIST_TIMEOUT；ADB_ENV_*。
- **副作用**：`adb devices -l`；列表里有自动连接的传输时再查一次 `adb mdns services`（本机 adb 服务的查询，不碰设备）；仍解析不到地址的，向该设备发一次只读的 `shell`（`ip -o addr` + `getprop service.adb.tls.port`——每条传输只问一次并留到传输消失，问不到的 5 s 内不重试）；各 5 000 ms；不产生活动事件。
- **实现要点**（2026-12-11 真机复现，platform-tools 37.0.3 自带 openscreen mDNS）：① adb 服务发现手机在广播 `_adb-tls-connect._tcp` 时会自己经 TLS 连上去（前提是本机已配对），传输以服务名为序列号出现在 `devices -l` 里；客户端再按地址连一次就是两条。② 并入要靠地址：地址先取自 `adb mdns services`；手机息屏后不再广播，发现记录随之消失而 TLS 连接还在（真机 adb.log：服务名传输与 `ip:port` 传输并存数小时），此时沿用上次解析到的地址，记不住就向设备本身问一次。③ 实例名 `adb-<ro.serialno>-<6 位后缀>` 跨无线调试重启不变而端口会变——传输从列表消失即作废记住的地址。④ 向设备问到的地址可能只有主机（小米 Android 13 实测不写 `service.adb.tls.port`）；展示地址的取法：与同机按地址连接同主机者优先，其次 wlan 接口，再次第一个非回环地址。⑤ 跟踪事件同口径：并入的自动连接传输不产生 added（以列表为准判为移除）。

##### core.devices.track(onEvent) → () => void

- **用途**：订阅设备变化（对象模型：设备）。返回取消函数。
- **参数**：onEvent: `(e: DeviceChangeEvent) => void`，`DeviceChangeEvent = { kind: device_change_kind code; device?: Device; at: string }`。
- **返回**：unsubscribe `() => void`（最后一个订阅者离开时停止进程）。
- **错误**：不 reject；adb 不可用发出 kind=untracked，恢复后发出 tracking。
- **副作用**：`adb track-devices`（全局单例长驻进程；与 `devices -l` 合并型号信息）；退避重启 1 / 2 / 5 / 10 / 30 s，连续 5 次失败暂停（DEV_TRACK_UNAVAILABLE 只写入 stderr 日志）；不产生活动事件。
- **实现要点**（2026-12-09 真机实测，adb 37.0.3）：① 输出格式——每帧 = 4 位十六进制帧长（负载字节数，含负载结尾的换行）+ **当前完整设备列表**（经典 `serial\tstate` 格式，每行一台，设备 ≥ 2 时负载跨多行），没有 `List of devices attached` 表头；每次列表更新以空帧（0000，负载为空）收尾，空帧没有换行、会粘在下一帧的帧头前。输出按行送来，解析器按帧长把跨行负载拼回完整帧再逐行处理（2026-12-10 /fix：此前按「一行 = 一条消息」处理，设备 ≥ 2 时帧长与首行对不上、帧头残留进序列号——真机复现列表出现 `0036192.168.10.14:39201`）。帧式与经典格式（无帧头，个别 adb 变体直接打印设备列表）无法从单行区分：进程启动后先探测——凑齐任意一帧（含空帧）即按帧式，trackSettle 毫秒仍没凑齐任何帧 → 经典格式逐行处理。② 消息逐条串行处理（连接时 offline 与 device 两条消息紧挨着到）。③ 进程启动后静默 trackSettle ms 即发出 tracking，不依赖表头。④ 移除语义——adb 在设备断开后只补发一帧「当前设备列表 + 空帧」，不单独通知移除了谁：跟踪器报离线而 `devices -l` 已不列出该设备时判为 removed；收到空帧时以 `devices -l` 为准对账；「只有 serial 的行」仍按移除处理（兼容会这样输出的 adb 版本）。

##### core.devices.detail(serial) → Promise\<DeviceDetail\>

- **用途**：设备属性明细。
- **参数**：serial: string。
- **返回**：`DeviceDetail = { serial: string; summary: { model; brand; androidVersion; sdkLevel; resolution: { width; height } | null }; properties: DeviceProperty[] }`；`DeviceProperty = { key; value; label?; group }`——`label`（常见属性的中文名，可缺省）与 `group`（`property_group` 的 code）由属性注释规则按键名标注（3.4.4）。`properties` 的顺序：带中文名的常见属性在前（按清单顺序），其余保持设备返回顺序。
- **错误**：DEV_PROPS_TIMEOUT；设备通用错误。
- **副作用**：`adb -s <serial> shell getprop`、`adb -s <serial> shell wm size`；各 5 000 ms；不产生活动事件。
- **实现要点**：① 解析与标注分开：`parseGetprop` 只负责解析（返回裸键值行 `RawProperty[]`）——值里带换行的属性从开头一行起到以 `]` 收尾的行为止拼成一条，换行原样保留（v1.6 回写：此前按行匹配会把这类属性整条丢掉；值的第一行恰好以 `]` 结尾时文本上无法与单行属性区分，仍按单行处理）；标注由 `annotateProperties` 完成（逐条调包级纯函数 `annotateProperty(key)`，查常见属性清单与分组规则两张常量表），不依赖设备状态、不缓存；`summary` 仍按原键名从解析结果取值，不受重排影响。② 设备没有返回清单里的键时不补占位；属性集合为空时 `properties` 为空数组。③ 常量表即 3.4.4 的两张表，代码与文档逐项一致，测试以表中的键与规则为准。

##### core.devices.connect({ host, port }) → Promise\<ConnectResult\>

- **用途**：无线连接（配对后连接、无线 TCP、已配对设备连接共用）。
- **参数**：host: string（IPv4 或主机名）；port: number（1–65535）。
- **返回**：`ConnectResult = { ok: true; serial: string /* host:port */; host; port; state: device_state code; message?: string }`（设备 5 s 内未达 device 时附 message「设备尚未上线」）。
- **错误**：DEV_CONNECT_FAILED / DEV_CONNECT_TIMEOUT / DEV_CONNECT_UNPAIRED；SYS_ARG_INVALID。
- **副作用**：`adb connect <host>:<port>`，随后每 500 ms 轮询 `adb devices -l` 至多 5 s；超时 15 000 ms；产生活动事件 connection(action=connect)。

##### core.devices.disconnect({ host?, port?, all? }) → Promise\<DisconnectResult\>

- **用途**：断开单台或全部无线设备。
- **参数**：all: boolean（true 时忽略 host / port）；host / port。
- **返回**：`DisconnectResult = { ok: true; target: string /* host:port */ | 'all'; message?: string }`（「not connected」视为幂等成功并附 message）。
- **错误**：DEV_DISCONNECT_FAILED；SYS_ARG_INVALID（既非 all 也无 host:port）。
- **副作用**：`adb disconnect [<host>:<port>]`；超时 10 000 ms；产生活动事件 connection(action=disconnect)。
- **实现要点**：同机的自动连接传输一并按服务名断开（只断 ip:port 那条时 adb 自己连的那条会顶上来，设备看起来「断不开」）；匹配按完整地址，自动连接传输只解析到主机（没有端口）时按主机；按服务名断掉后再按地址断只会得到「no such device」，同样按幂等成功。

##### core.devices.tcpip({ serial, port }) → Promise\<TcpipResult\>

- **用途**：USB 设备切换到 TCP 监听并等待重新出现。
- **参数**：serial: string；port?: number（默认 5555，1 024–65 535）。
- **返回**：`TcpipResult = { ok: true; serial; port; transport: 'tcp' }`。
- **错误**：DEV_TCPIP_NOT_USB / DEV_TCPIP_FAILED / DEV_TCPIP_REAPPEAR_TIMEOUT；SYS_ARG_INVALID。
- **副作用**：`adb -s <serial> tcpip <port>`，随后轮询 `adb devices -l` 至多 10 s 等待设备重新出现；命令超时 10 000 ms；产生活动事件 connection(action=tcpip)。

##### core.devices.usb({ serial }) → Promise\<UsbSwitchResult\>

- **用途**：切回 USB。
- **参数**：serial: string。
- **返回**：`UsbSwitchResult = { ok: true; serial }`。
- **错误**：DEV_USB_SWITCH_FAILED。
- **副作用**：`adb -s <serial> usb`；超时 10 000 ms；产生活动事件 connection(action=usb)。

##### core.pair.start({ host, port, code }) → Promise\<PairResult\>

- **用途**：Android 11+ 配对码配对（配对流程步骤 ①）。配对码只经 stdin 传给 adb，不进 argv / 日志 / 事件。
- **参数**：host: string；port: number；code: string（恰好 6 位数字）。
- **返回**：`PairResult = { status: 'paired'; host; port }`。
- **错误**：DEV_PAIR_INVALID_ARG / DEV_PAIR_CODE_INVALID / DEV_PAIR_TIMEOUT / DEV_PAIR_UNREACHABLE / DEV_PAIR_BUSY。
- **副作用**：`adb pair <host>:<port>`（stdin 写入配对码）；超时 15 000 ms；产生活动事件 connection(action=pair)。
- **v1.2 说明**：签名不变。二维码方式复用本能力——调用方先经 `core.wireless.discover` 取得配对地址，再以二维码密码作为 `code` 调用；密码同为 6 位数字。

##### core.wireless.discover(options?) → Promise\<DiscoverResult\>

- **用途**：无线服务发现（C-02-03，v1.2 新增）——经 mDNS 浏览局域网内正在广播的无线调试服务：配对服务 `_adb-tls-pairing._tcp.local.`（`pairing`）与连接服务 `_adb-tls-connect._tcp.local.`（`connect`）。在共享核心内以 Node `dgram` 自实现（ADR-016，零运行时依赖），**不调用 `adb mdns`**。
- **参数**：

| 名称 | 类型 | 必填 | 说明 |
|------|------|------|------|
| services | `mdns_service_type` code 数组 | 否 | 要发现的服务类型，默认 `['pairing', 'connect']`；空数组非法 |
| timeoutMs | number | 否 | 浏览窗口，1–120 000，默认 5 000 |
| mode | `'window'` \| `'first'` | 否 | `window`：窗口结束返回全部（默认）；`first`：首个服务到达即返回（二维码配对等待设备广播） |
| signal | `AbortSignal` | 否 | 取消 → 立即以已发现的部分 resolve |

- **返回**：`DiscoverResult = { services: MdnsService[]; unavailable: boolean; scannedMs: number }`；`MdnsService = { name: string; serviceType: mdns_service_type code; host: string; port: number }`。`name` 为 mDNS 服务实例名（如 `adb-XXXX-YYYY`，不含 `._adb-tls-…` 后缀）；`host` 取 A 记录的 IP（多条 A 记录时优先取与应答源地址相同的一条），缺则取应答报文源地址；同一 `(serviceType, name)` 多次应答去重，端口取最近一次 SRV。
- **错误**：仅 SYS_ARG_INVALID（timeoutMs 越界 / services 为空数组或含非法值 / mode 非法 / signal 不是 AbortSignal 形态）。**不因环境失败**（1.3 D-12）：套接字创建失败、组播加入失败、无网络 → `{ services: [], unavailable: true }`；窗口内无应答 → `{ services: [], unavailable: false }`。
- **副作用**：不产生活动事件、不改任何状态、结果不持久化；结束（返回 / 取消）即关闭套接字；`core.dispose()` 让进行中的发现立即以已发现的部分结束，dispose 之后再调用返回 `{ services: [], unavailable: true }`。
- **实现要点**：① 绑定——默认实现以地址复用（`reuseAddr`）绑定 UDP 5353：该端口是 mDNS 的共享端口（RFC 6762 §18.1），Windows 的 DNS 客户端与浏览器等监听者都以地址复用共同占用，不带复用则绑定必然失败、只能退到随机端口；仍绑定失败（被独占）则改用随机端口。② 提问方式——绑定 5353 时不置 QU 位（组播提问）：共享端口上发来的单播应答不保证投递到本套接字，经组播送达的应答与设备的主动通告才是所有组成员都收得到；退到随机端口时置 QU 位（旧式查询者，应答方单播回应自己独占的端口）。③ 查询——加入组播组 `224.0.0.251`、发送 PTR 查询，默认实现在每块非回环 IPv4 网卡上加入组播组并各发一份（VPN / 虚拟网卡常把组播默认路由带偏）；窗口内无应答时按 3.4.3 的间隔重发。④ 解析——PTR / SRV / A 记录（支持名字压缩指针；TXT 在报文层解码但不进入结果），解析失败的报文丢弃不报错，TTL 为 0 的记录按「再见」通告撤回条目。⑤ 补查——缺 A 记录时对 SRV 目标主机名补发一次 A 查询；只有 PTR 而缺 SRV 时对实例名补发一次 SRV 查询（否则条目缺端口，永远不完整）。⑥ 注入点——`DgramSocketLike` 按同步语义使用（`bind` 返回即已绑定，失败同步抛出），node:dgram 的异步细节全部收在默认实现的适配器里。

##### core.screen.capture(serial) → Promise\<Screenshot\>

- **用途**：抓取当前屏幕（双投递对象）。
- **参数**：serial: string。
- **返回**：`Screenshot`（4.1.1）。
- **错误**：SCR_CAPTURE_TIMEOUT / SCR_CAPTURE_INVALID（details.raw 为前 200 字节里的可读文本，输出是 PNG 时不附带）；设备通用错误。输出被截断或没有 PNG 结束块同样归 SCR_CAPTURE_INVALID（只收到一部分的图能解出上半截，不能当成功）。
- **副作用**：`adb -s <serial> exec-out screencap -p`（二进制收集，输出上限见 3.4.3「上限：截图输出」——彩色桌面的 PNG 实测 2.66 MB，远超命令输出的 1 MB）；超时 10 000 ms；产生活动事件 screenshot。

##### core.input.tap({ serial, x, y }) → Promise\<InputEvent\>

- **用途**：点按。
- **参数**：serial: string；x / y: integer（屏幕像素）。
- **返回**：`InputEvent`（type=tap，args `{ x, y }`）。
- **错误**：INP_ARG_OUT_OF_RANGE（无截图尺寸时经 `wm size` 取分辨率校验）/ INP_EXEC_FAILED。
- **副作用**：`adb -s <serial> shell input tap <x> <y>`；超时 10 000 ms；产生活动事件 input。

##### core.input.swipe({ serial, fromX, fromY, toX, toY, durationMs? }) → Promise\<InputEvent\>

- **用途**：滑动。
- **参数**：fromX / fromY / toX / toY: integer；durationMs?: integer（默认 300，50–5 000）。
- **返回**：`InputEvent`（type=swipe）。
- **错误**：INP_ARG_OUT_OF_RANGE / INP_EXEC_FAILED。
- **副作用**：`adb -s <serial> shell input swipe <fromX> <fromY> <toX> <toY> <durationMs>`；超时 10 000 ms；产生活动事件 input。

##### core.input.text({ serial, text }) → Promise\<InputEvent\>

- **用途**：向当前焦点输入 ASCII 文本。
- **参数**：serial: string；text: string（非空，≤ 1 024 字符，ASCII 可打印）。
- **返回**：`InputEvent`（type=text，args `{ length }`——事件不回传文本明文，避免泄露输入内容）。
- **错误**：INP_TEXT_ASCII_ONLY / INP_EXEC_FAILED；SYS_ARG_INVALID（空文本）。
- **副作用**：`adb -s <serial> shell input text '<escaped>'`（空格→`%s`，shell 特殊字符转义；以参数数组传递）；超时 10 000 ms；产生活动事件 input。

##### core.input.key({ serial, key }) → Promise\<InputEvent\>

- **用途**：发送按键。
- **参数**：serial: string；key: string（`android_keycode` 的 code，或 0–300 的数字字符串）。
- **返回**：`InputEvent`（type=keyevent，args `{ key }`）。
- **错误**：INP_KEY_UNKNOWN / INP_EXEC_FAILED。
- **副作用**：`adb -s <serial> shell input keyevent <code>`；超时 10 000 ms；产生活动事件 input。

##### core.apps.list({ serial, scope?, keyword? }) → Promise\<AppListResult\>

- **用途**：应用列表。
- **参数**：serial: string；scope?: `app_scope` code（默认 third_party）；keyword?: string（包名子串）。
- **返回**：`AppListResult = { items: AppInfo[]; partial: boolean }`。
- **错误**：APP_LIST_TIMEOUT 只在 20 s 内一条都未解析出时 reject；否则返回 partial=true。
- **副作用**：`adb -s <serial> shell pm list packages [-3]`、`pm list packages -s`、逐包 `dumpsys package <pkg>`（并发 4）；整体 20 000 ms；不产生活动事件。

##### core.apps.install({ serial, apk, replace? }) → Promise\<AppOpResult\>
##### core.apps.label({ serial, pkg }) → Promise\<AppLabel\>

- **用途**：按需解析单个应用的显示名（应用列表默认显示包名；用户点按行内入口后调用）。
- **参数**：serial: string；pkg: string。
- **返回**：`AppLabel = { package: string; name: string }`——`name` 是 APK 内声明的显示名（AndroidManifest 的 label 属性：字面量，或 resources.arsc 的默认配置字符串，无默认取任意配置）。
- **错误**：APP_LABEL_NOT_FOUND / APP_LABEL_FAILED / APP_LABEL_PARSE_FAILED / APP_LABEL_TIMEOUT；设备通用错误。
- **副作用**：`adb -s <serial> shell pm path <pkg>` 与 3–5 次 `adb -s <serial> exec-out "tail … | head …"` 区间读（不拉整包、无临时文件）；单次区间读上限 16 MB、整体 30 s；不产生活动事件。
- **实现要点**：① 区间读——先 `tail -c <尾块>` 取 EOCD 与中央目录（首块 1 MB；中央目录没装下时按其大小自适应重读一次，上限 16 MB），再对 AndroidManifest.xml 与 resources.arsc 各读本地头（30 字节）与数据区（`tail -c +<起点> … | head -c <大小>`，DEFLATED 本地解压）；进程内去重（同包并发请求只执行一轮区间读）。② 解析链纯 JS（MC-02 零依赖，不依赖 SDK build-tools）：ZIP 中央目录 → `AndroidManifest.xml`（二进制 AXML：字符串池 + 资源映射 + XML 树，取 application 的 label 属性 `0x01010001`——字面量或资源引用）→ `resources.arsc`（字符串池 + 类型块，按默认配置解析，无默认取任意配置）。③ 解析失败（资源混淆 / 加密 / 结构不合）归 APP_LABEL_PARSE_FAILED，不猜值。④ 缓存不在核心——显示名随 APK 变化，缓存策略由调用方定（桌面端：渲染层会话内存，D2-17）。区间读失败不回退整包拉取（v1.9：toybox 的 tail / head 在 Android 6+ 全量可用，真机实测 145 MB 应用 7.5 s；整包解析入口 `readApkDisplayName` 保留给测试与调用方）。⑤ 测试夹具为 aapt2 生成的最小 APK（`packages/core/test/fixtures/fixture.apk`、`fixture-literal.apk`，v1.8 登记），覆盖 @string 引用（含 zh-CN 配置）与 manifest 字面量两条解析链。


- **用途**：安装本地 APK。
- **参数**：serial: string；apk: string（本机绝对路径）；replace?: boolean（默认 true）。
- **返回**：`AppOpResult = { ok: true; action: app_action code; package: string; message?: string; durationMs: number }`。
- **错误**：APP_INSTALL_LOCAL_NOT_FOUND / APP_INSTALL_FAILED（details.reason = INSTALL_FAILED_*）/ APP_INSTALL_TIMEOUT。
- **副作用**：`adb -s <serial> install [-r] <apk>`；超时 120 000 ms；产生活动事件 app(install)。

##### core.apps.uninstall({ serial, pkg }) → Promise\<AppOpResult\>

- **用途**：卸载。
- **参数**：serial；pkg: string。
- **返回**：`AppOpResult`（action=uninstall）。
- **错误**：APP_UNINSTALL_FAILED。
- **副作用**：`adb -s <serial> uninstall <pkg>`；超时 60 000 ms；产生活动事件 app(uninstall)。

##### core.apps.start({ serial, pkg, component? }) → Promise\<AppOpResult\>

- **用途**：启动应用。
- **参数**：serial；pkg；component?: string（`pkg/activity`，缺省解析 launcher）。
- **返回**：`AppOpResult`（action=start，message 为启动的 component）。
- **错误**：APP_START_NOT_FOUND / APP_START_NO_LAUNCHER / APP_START_FAILED。
- **副作用**：`adb -s <serial> shell cmd package resolve-activity --brief <pkg>`（无 component 时）→ `adb -s <serial> shell am start -n <component>`；各 15 000 ms；产生活动事件 app(start)。

##### core.apps.stop({ serial, pkg }) → Promise\<AppOpResult\>

- **用途**：强制停止。
- **参数**：serial；pkg。
- **返回**：`AppOpResult`（action=stop）。
- **错误**：设备通用错误（包不存在时 adb 静默成功，视为幂等）。
- **副作用**：`adb -s <serial> shell am force-stop <pkg>`；超时 10 000 ms；产生活动事件 app(stop)。

##### core.files.list({ serial, path? }) → Promise\<FileListResult\>

- **用途**：目录浏览。
- **参数**：serial；path?: string（默认 `/sdcard`）。
- **返回**：`FileListResult = { path: string; entries: FileEntry[] }`。
- **错误**：FIL_PATH_NOT_FOUND / FIL_PATH_PERMISSION_DENIED / FIL_PATH_NOT_DIR。
- **副作用**：`adb -s <serial> shell ls -la <path>`；超时 10 000 ms；不产生活动事件。

##### core.files.push({ serial, local, remoteDir, onProgress?, signal? }) → Promise\<FileTransfer\>

- **用途**：本地 → 设备。
- **参数**：serial；local: string（本机绝对路径）；remoteDir: string；onProgress?: `(t: FileTransfer) => void`；signal?: AbortSignal。
- **返回**：`FileTransfer`（终态 succeeded / failed）。
- **错误**：FIL_LOCAL_NOT_FOUND / FIL_PUSH_FAILED / FIL_TRANSFER_TIMEOUT / FIL_TRANSFER_CANCELLED。
- **副作用**：`adb -s <serial> push <local> <remoteDir>`；超时 60 000 ms + 1 000 ms/MB（按本地大小估算）；产生活动事件 file（终态时）。

##### core.files.pull({ serial, remote, localDir, onProgress?, signal? }) → Promise\<FileTransfer\>

- **用途**：设备 → 本地。
- **参数**：serial；remote: string；localDir: string；onProgress?；signal?。
- **返回**：`FileTransfer`。
- **错误**：FIL_PATH_NOT_FOUND / FIL_PATH_PERMISSION_DENIED / FIL_LOCAL_UNWRITABLE / FIL_PULL_FAILED / FIL_TRANSFER_TIMEOUT / FIL_TRANSFER_CANCELLED。
- **副作用**：`adb -s <serial> pull <remote> <localDir>`；超时同 push；产生活动事件 file。

##### core.shell.run({ serial, command, timeoutMs?, onOutput?, signal? }) → Promise\<CommandRecord\>

- **用途**：执行 shell 命令并返回完整记录（双投递对象）。
- **参数**：serial；command: string（非空，≤ 4 096 字符）；timeoutMs?: integer（默认 30 000，1 000–600 000）；onOutput?: `(chunk: { stream: output_stream code; text: string }) => void`；signal?: AbortSignal（触发 cancel）。
- **返回**：`CommandRecord`（终态）。
- **错误**：CMD_ARG_EMPTY / CMD_ARG_TOO_LONG / CMD_ARG_TIMEOUT_RANGE / CMD_QUEUE_FULL；超时与取消不 reject，而是以 status=timeout / cancelled 的记录返回。
- **副作用**：`adb -s <serial> shell -T <command>`（非交互、stdout / stderr 分离）；超时见参数；stdout / stderr 各截断至 1 MB；产生活动事件 command（终态时）。

##### core.shell.cancel(commandId) → Promise\<boolean\>

- **用途**：取消运行中的命令。
- **参数**：commandId: string。
- **返回**：true=已取消；false=不存在或已结束。
- **错误**：不 reject（CMD_CANCEL_NOT_FOUND 仅写入日志）。
- **副作用**：kill 对应子进程；无 adb 调用；记录转 cancelled 并产生活动事件 command。

##### core.logcat.start({ serial, filters?, onLines, onEnded? }) → Promise\<LogcatHandle\>

- **用途**：开始实时日志订阅（桌面端长驻）。
- **参数**：serial；filters?: `LogcatFilters`；onLines: `(lines: LogcatLine[], dropped: number) => void`；onEnded?: `(session: LogcatSession) => void`。
- **返回**：`LogcatHandle = { session: LogcatSession; stop(): Promise<LogcatSession>; updateFilters(filters): Promise<LogcatSession> }`。
- **错误**：LOG_START_FAILED；设备通用错误。
- **副作用**：`adb -s <serial> logcat -v time [--pid=<pid>] [<tag>[:<level>] …]`；长驻；每设备 1 个活跃会话（替换旧会话，endReason=replaced）；持续读取 stdout，环形缓冲 5 000 行；不产生活动事件。

##### core.logcat.read({ serial, filters?, maxLines?, durationMs? }) → Promise\<LogcatReadResult\>

- **用途**：有界读取（代理）。
- **参数**：serial；filters?；maxLines?: integer（默认 200，≤ 1 000）；durationMs?: integer（默认 2 000，≤ 5 000）。
- **返回**：`LogcatReadResult = { session: LogcatSession; lines: LogcatLine[]; truncated: boolean }`。
- **错误**：LOG_ARG_INVALID / LOG_START_FAILED。
- **副作用**：同 `logcat.start`，到达任一上限后 stop（endReason=stopped）；不产生活动事件。

##### core.events.on(handler) → () => void

- **用途**：订阅本实例的活动事件（通道客户端与桌面端总线的唯一入口）。
- **参数**：handler: `(e: ActivityEvent) => void`。
- **返回**：unsubscribe。
- **错误**：不 reject。
- **副作用**：无 adb 调用；handler 内异常被捕获并写 stderr，不影响事件来源的能力返回。

#### 4.4.3 MCP 工具契约（tool.*）

通用约定：

- 注册：`server.registerTool(name, { title, description, inputSchema: <zod raw shape>, outputSchema?, annotations }, cb)`；`inputSchema` 由 zod 定义导出（MW-02）。
- 成功：`{ content: [{ type: 'text', text: JSON.stringify(structuredContent, null, 2) }], structuredContent }`；截图另在最前加入 image 块。
- 失败：`{ content: [{ type: 'text', text: JSON.stringify({ error: { code, message, suggestion, details? } }) }], isError: true }`；code 来自 3.4.2；`suggestion` 取自该表的「代理自纠建议」列；参数校验失败为 SYS_ARG_INVALID 且 `details.field` 指出字段。
- 每个工具完成后把 `core.events` 收到的对应活动事件交给通道客户端推送（在线时），推送结果不影响返回（4.4.4）。
- annotations：`openWorldHint: true`（操作真实设备）；其余逐工具标注。

##### tool.device_list_devices

- **用途**：列出当前 adb 可达的全部设备；每次操作前用它确认 serial 与状态（state=device 才能操作）。
- **输入 schema**：无参数。
- **输出**：content = [text]；structuredContent = `{ devices: Device[] }`。同一台设备只出一条（并入口径见 4.4.2 core.devices.list）；serial 可能是 mDNS 服务名，此时附 `address`（可能只有主机）供人阅读——后续工具一律传返回的 serial，不要改用 address。
- **错误**：ADB_ENV_NOT_FOUND / ADB_ENV_UNUSABLE / DEV_LIST_TIMEOUT。
- **副作用**：`core.devices.list`；不推送事件；annotations `{ readOnlyHint: true, idempotentHint: true }`。

##### tool.device_get_props

- **用途**：读取设备系统属性——常用字段（型号、Android 版本、SDK 级、分辨率，`summary`）与全量属性（`properties`）。常见属性带中文名 `label` 并排在最前（Android 版本、安全补丁级别、Build 号、基带版本、CPU 架构、Bootloader 是否锁定等），代理可直接按中文名理解、按有无 `label` 区分常见属性。需要屏幕尺寸来换算坐标时调用。工具描述（tools/list 可见）同步写明这两点，并提示只要个别属性时改用 `shell_run_command` 执行 `getprop <key>`。
- **输入 schema**：

| 字段 | zod | 必填 | 说明 |
|------|-----|------|------|
| serial | `z.string().min(1)` | 是 | 设备序列号 |

- **输出**：structuredContent = `DeviceDetail`，其中 `properties` 每项为 `{ key, value, label? }`——不带 `group`（`core.devices.detail` 的返回里每项都有，MCP 侧组装结果时去掉：实测联调真机 1218 条属性，只加中文名时返回体量 67.8 → 68.9 KB，每项再带分组则 → 90.1 KB，+33%（以上为不带缩进的 JSON 字节数；工具实际输出的 text 块带 2 空格缩进，同一份样本为 99.5 → 101.1 KB，带分组 131.9 KB，相对增幅 +1.6% / +32.5%，结论不变——v1.6 回写）；分组是界面折叠用的，代理按键名前缀就能筛）。v1 不提供按分组或关键字筛选的参数（D0 范围外）。
- **错误**：DEV_STATE_OFFLINE / DEV_STATE_UNAUTHORIZED / DEV_SERIAL_NOT_FOUND / DEV_PROPS_TIMEOUT。
- **副作用**：`core.devices.detail`；不推送事件；`{ readOnlyHint: true, idempotentHint: true }`。

##### tool.device_pair_wireless

- **用途**：Android 11+ 无线调试第一步——用设备「无线调试 → 使用配对码配对设备」显示的配对地址与六位配对码完成配对；配对成功后再用**连接地址**（端口与配对端口不同，可先经 device_discover_wireless 取得）调用 device_connect_wireless。只提供配对码方式：二维码配对需要人扫码，仅桌面端提供。
- **输入 schema**：

| 字段 | zod | 必填 | 说明 |
|------|-----|------|------|
| host | `z.string().min(1)` | 是 | 配对地址 IP |
| port | `z.number().int().min(1).max(65535)` | 是 | 配对端口 |
| code | `z.string().regex(/^\d{6}$/)` | 是 | 六位配对码 |

- **输出**：structuredContent = `PairResult`。
- **错误**：DEV_PAIR_INVALID_ARG / DEV_PAIR_CODE_INVALID / DEV_PAIR_TIMEOUT / DEV_PAIR_UNREACHABLE / DEV_PAIR_BUSY。
- **副作用**：`core.pair.start`；推送 hub.event.connection(action=pair)；`{ destructiveHint: false, idempotentHint: false }`。

##### tool.device_connect_wireless

- **用途**：连接无线设备（配对后的连接地址，或 adb tcpip 模式的 ip:port）；已连接时幂等成功。
- **输入 schema**：host: `z.string().min(1)`（必填）；port: `z.number().int().min(1).max(65535)`（必填）。
- **输出**：structuredContent = `ConnectResult`。
- **错误**：DEV_CONNECT_FAILED / DEV_CONNECT_TIMEOUT / DEV_CONNECT_UNPAIRED。
- **副作用**：`core.devices.connect`；推送 hub.event.connection(action=connect)；`{ idempotentHint: true }`。

##### tool.device_discover_wireless

- **用途**：发现局域网内正在广播的无线调试服务（C-02-03，v1.2 新增）。配对前用它取配对地址（需有人在设备上打开配对弹窗）；配对后用它取**连接端口**（与配对端口不同）；已配对设备端口变化后用它重新取端口。只读，不改变任何状态。
- **输入 schema**：

| 字段 | zod | 必填 | 说明 |
|------|-----|------|------|
| services | `z.array(z.enum(['pairing', 'connect'])).optional()` | 否 | 要发现的服务类型，默认两者；空数组非法（SYS_ARG_INVALID） |
| timeoutMs | `z.number().int().min(1).max(120000).optional()` | 否 | 浏览窗口，默认 5 000 |
| mode | `z.enum(['window', 'first']).optional()` | 否 | 默认 `window`；等待设备开始广播时用 `first` |

- **输出**：structuredContent = `DiscoverResult`；`unavailable: true` 时在首个 text 块之后追加第二个 text 块，内容为提示「无法监听局域网发现服务，请让开发者手动输入地址」（structuredContent 仍为 `DiscoverResult`，不加 message 字段）。
- **错误**：SYS_ARG_INVALID。
- **副作用**：`core.wireless.discover`；不推送通道帧；annotations `{ readOnlyHint: true, idempotentHint: true }`。

##### tool.device_switch_tcpip

- **用途**：让一台已授权的 USB 设备切换到指定 TCP 端口监听（第二种无线模式）；会重启设备上的 adbd，设备会先消失再出现。
- **输入 schema**：serial: `z.string().min(1)`（必填）；port: `z.number().int().min(1024).max(65535).default(5555)`（可选）。
- **输出**：structuredContent = `TcpipResult`。
- **错误**：DEV_TCPIP_NOT_USB / DEV_TCPIP_FAILED / DEV_TCPIP_REAPPEAR_TIMEOUT。
- **副作用**：`core.devices.tcpip`；推送 hub.event.connection(action=tcpip)；`{ destructiveHint: true, idempotentHint: true }`。

##### tool.device_disconnect_wireless

- **用途**：断开一台无线设备（host+port）或全部无线设备（all=true）；未连接时幂等成功。
- **输入 schema**：host: `z.string().min(1).optional()`；port: `z.number().int().min(1).max(65535).optional()`；all: `z.boolean().optional()`（all 与 host+port 二选一，refine 校验）。
- **输出**：structuredContent = `DisconnectResult`。
- **错误**：DEV_DISCONNECT_FAILED；SYS_ARG_INVALID（未给目标）。
- **副作用**：`core.devices.disconnect`；推送 hub.event.connection(action=disconnect)；`{ destructiveHint: true, idempotentHint: true }`。

##### tool.device_switch_usb

- **用途**：把无线设备切回 USB 方式（之后需重新插线）。
- **输入 schema**：serial: `z.string().min(1)`（必填）。
- **输出**：structuredContent = `UsbSwitchResult`。
- **错误**：DEV_USB_SWITCH_FAILED。
- **副作用**：`core.devices.usb`；推送 hub.event.connection(action=usb)；`{ destructiveHint: true, idempotentHint: true }`。

##### tool.screen_take_screenshot

- **用途**：抓取设备当前屏幕并直接返回图片；需要「看」界面、确认点击结果或取坐标时调用。
- **输入 schema**：serial: `z.string().min(1)`（必填）。
- **输出**：content = `[ { type: 'image', data: <base64 PNG>, mimeType: 'image/png' }, { type: 'text', text: JSON(structuredContent) } ]`；structuredContent = `{ screenshotId, serial, width, height, tookMs, mimeType: 'image/png' }`。
- **错误**：SCR_CAPTURE_TIMEOUT / SCR_CAPTURE_INVALID / 设备通用错误。
- **副作用**：`core.screen.capture`；**推送 hub.event.screenshot（含 pngBase64）**——客户端在线时显示在活动流水与截图墙（双投递）；`{ readOnlyHint: true }`。

##### tool.input_send_tap

- **用途**：在指定坐标点按（屏幕物理像素；用 device_get_props 的分辨率或截图尺寸换算）。
- **输入 schema**：serial（必填）；x / y: `z.number().int().min(0)`（必填）。
- **输出**：structuredContent = `InputEvent`。
- **错误**：INP_ARG_OUT_OF_RANGE / INP_EXEC_FAILED。
- **副作用**：`core.input.tap`；推送 hub.event.input；`{ idempotentHint: false }`。

##### tool.input_send_swipe

- **用途**：从起点滑动到终点。
- **输入 schema**：serial；fromX / fromY / toX / toY: `z.number().int().min(0)`（必填）；durationMs: `z.number().int().min(50).max(5000).default(300)`（可选）。
- **输出**：structuredContent = `InputEvent`。
- **错误**：INP_ARG_OUT_OF_RANGE / INP_EXEC_FAILED。
- **副作用**：`core.input.swipe`；推送 hub.event.input；`{ idempotentHint: false }`。

##### tool.input_send_text

- **用途**：向设备当前焦点输入文本（仅 ASCII；中文需设备端输入法，v1 不支持）。
- **输入 schema**：serial；text: `z.string().min(1).max(1024)`（必填；ASCII 范围由核心校验，以便给出针对性建议）。
- **输出**：structuredContent = `InputEvent`。
- **错误**：INP_TEXT_ASCII_ONLY（含非 ASCII 字符）/ INP_EXEC_FAILED；SYS_ARG_INVALID（空文本）。
- **副作用**：`core.input.text`；推送 hub.event.input（不含文本明文）；`{ idempotentHint: false }`。

##### tool.input_send_key

- **用途**：发送按键：常用键名（HOME、BACK、APP_SWITCH、POWER、VOLUME_UP…）或数字键码。
- **输入 schema**：serial；key: `z.string().min(1)`（必填）。
- **输出**：structuredContent = `InputEvent`。
- **错误**：INP_KEY_UNKNOWN / INP_EXEC_FAILED。
- **副作用**：`core.input.key`；推送 hub.event.input；`{ idempotentHint: false }`。

##### tool.app_list_installed

- **用途**：列出设备上的应用（默认只列第三方），取包名后用于装卸启停。
- **输入 schema**：serial；scope: `z.enum(['third_party', 'all']).default('third_party')`（可选，`app_scope`）；keyword: `z.string().optional()`（可选）。
- **输出**：structuredContent = `AppListResult`（partial=true 表示部分包的版本信息未解析完）。
- **错误**：APP_LIST_TIMEOUT / 设备通用错误。
- **副作用**：`core.apps.list`；不推送事件；`{ readOnlyHint: true, idempotentHint: true }`。

##### tool.app_install_apk

- **用途**：把本机 APK 安装到设备（默认覆盖安装并保留数据）。
- **输入 schema**：serial；apkPath: `z.string().min(1)`（必填，本机绝对路径）；replace: `z.boolean().default(true)`（可选）。
- **输出**：structuredContent = `AppOpResult`。
- **错误**：APP_INSTALL_LOCAL_NOT_FOUND / APP_INSTALL_FAILED / APP_INSTALL_TIMEOUT。
- **副作用**：`core.apps.install`；推送 hub.event.app(install)；`{ destructiveHint: true }`。

##### tool.app_uninstall_package

- **用途**：卸载指定包名的应用（系统应用不可卸载）。
- **输入 schema**：serial；pkg: `z.string().min(1)`（必填）。
- **输出**：structuredContent = `AppOpResult`。
- **错误**：APP_UNINSTALL_FAILED。
- **副作用**：`core.apps.uninstall`；推送 hub.event.app(uninstall)；`{ destructiveHint: true, idempotentHint: true }`。

##### tool.app_start_package

- **用途**：启动应用（默认入口界面；无入口时指定 component）。
- **输入 schema**：serial；pkg（必填）；component: `z.string().optional()`（可选）。
- **输出**：structuredContent = `AppOpResult`。
- **错误**：APP_START_NOT_FOUND / APP_START_NO_LAUNCHER / APP_START_FAILED。
- **副作用**：`core.apps.start`；推送 hub.event.app(start)；`{ idempotentHint: true }`。

##### tool.app_stop_package

- **用途**：强制停止应用（未运行时静默成功）。
- **输入 schema**：serial；pkg（必填）。
- **输出**：structuredContent = `AppOpResult`。
- **错误**：设备通用错误。
- **副作用**：`core.apps.stop`；推送 hub.event.app(stop)；`{ destructiveHint: true, idempotentHint: true }`。

##### tool.file_list_dir

- **用途**：列出设备目录的条目（名称、大小、修改时间、是否目录）。
- **输入 schema**：serial；path: `z.string().min(1).default('/sdcard')`（可选）。
- **输出**：structuredContent = `FileListResult`。
- **错误**：FIL_PATH_NOT_FOUND / FIL_PATH_PERMISSION_DENIED / FIL_PATH_NOT_DIR。
- **副作用**：`core.files.list`；不推送事件；`{ readOnlyHint: true, idempotentHint: true }`。

##### tool.file_push_local

- **用途**：把本机文件（或目录）推送到设备目录。
- **输入 schema**：serial；localPath: `z.string().min(1)`（必填）；remoteDir: `z.string().min(1)`（必填）。
- **输出**：structuredContent = `FileTransfer`。
- **错误**：FIL_LOCAL_NOT_FOUND / FIL_PUSH_FAILED / FIL_TRANSFER_TIMEOUT。
- **副作用**：`core.files.push`；推送 hub.event.file(push)；`{ destructiveHint: true }`。

##### tool.file_pull_remote

- **用途**：把设备文件（或目录）拉取到本机目录。
- **输入 schema**：serial；remotePath（必填）；localDir（必填）。
- **输出**：structuredContent = `FileTransfer`。
- **错误**：FIL_PATH_NOT_FOUND / FIL_PATH_PERMISSION_DENIED / FIL_LOCAL_UNWRITABLE / FIL_PULL_FAILED / FIL_TRANSFER_TIMEOUT。
- **副作用**：`core.files.pull`；推送 hub.event.file(pull)；`{ readOnlyHint: true }`（对设备只读）。

##### tool.shell_run_command

- **用途**：在设备上执行一条 shell 命令并返回 stdout / stderr / 退出码 / 耗时；需要 adb 能力之外的信息（dumpsys、pm、getprop 的一次性查询等）时调用；长命令设置 timeoutMs。
- **输入 schema**：serial；command: `z.string().min(1).max(4096)`（必填）；timeoutMs: `z.number().int().min(1000).max(600000).default(30000)`（可选）。
- **输出**：structuredContent = `CommandRecord`（status=timeout / cancelled 也以成功返回，由 status 表达）。
- **错误**：CMD_ARG_EMPTY / CMD_ARG_TOO_LONG / CMD_ARG_TIMEOUT_RANGE / CMD_QUEUE_FULL。
- **副作用**：`core.shell.run`；推送 hub.event.command（终态）；`{ destructiveHint: true }`。

##### tool.logcat_read_lines

- **用途**：读取一段设备日志（最新若干行或持续一小段时间的输出），按级别 / 标签 / 进程 / 关键字过滤；请求 / 响应模式，不提供长驻订阅。
- **输入 schema**：

| 字段 | zod | 必填 | 说明 |
|------|-----|------|------|
| serial | `z.string().min(1)` | 是 | |
| maxLines | `z.number().int().min(1).max(1000).default(200)` | 否 | 行数上限 |
| durationMs | `z.number().int().min(100).max(5000).default(2000)` | 否 | 持续时长上限 |
| levelMin | `z.enum(['V', 'D', 'I', 'W', 'E', 'F']).optional()` | 否 | `log_level` |
| tags | `z.array(z.string()).optional()` | 否 | `tag` 或 `tag:level` |
| pid | `z.number().int().positive().optional()` | 否 | 进程 |
| keyword | `z.string().optional()` | 否 | 包含匹配 |

- **输出**：structuredContent = `LogcatReadResult`。
- **错误**：LOG_ARG_INVALID / LOG_START_FAILED / 设备通用错误。
- **副作用**：`core.logcat.read`；不推送事件；`{ readOnlyHint: true }`。

#### 4.4.4 本地同步通道事件契约（hub.*）

**通道与握手**（服务端行为在桌面端，P-09）：

| 项 | 规定 |
|----|------|
| 地址 | `ws://127.0.0.1:<port>/hub?token=<token>`；服务端只绑定 127.0.0.1，端口随机 |
| 发现文件 | `{slots.config_dir_win}` / `{slots.config_dir_posix}` 下 `hub.json`：`{ protocol: 1, port, token, pid, startedAt }`；仅用户可读 |
| 客户端 | MCP 服务每次工具调用需要推送时：读发现文件 → 连接（1 000 ms 超时）→ 发 `hub.hello` → 推帧；连接可复用，断开后下次调用重连 |
| 鉴权 | token 不符 → 服务端以 4001（`hub_close_code`）关闭；连接后 5 s 内无 `hub.hello` → 4002；帧无法解析或超 8 MB → 4003 |
| 帧信封 | `{ v: 1, type: string, sentAt: string, ... }`，JSON 文本帧 |

**hub.hello**（客户端 → 服务端，首帧）

- **触发**：连接建立后立即发送。
- **载荷**：`{ v: 1, type: 'hub.hello', name: '{slots.mcp_server_name}', version: string, pid: number }`。
- **响应**：服务端回 `{ v: 1, type: 'hub.welcome', serverVersion: string }`（仅信息）；随后开始接受事件帧。
- **降级**：无响应也继续推送；推送失败静默。

**hub.event.\<type\>**（客户端 → 服务端；type ∈ `activity_type`）

- **触发**：`core.events.on` 收到活动事件（即 4.4.2 标注「产生活动事件」的能力完成时）。
- **方向**：MCP 服务 → 桌面端（仅此方向；桌面端本地操作不经通道）。
- **载荷**：`{ v: 1, type: 'hub.event.<type>', sentAt, event: ActivityEvent }`，`ActivityEvent` 见 4.1.2；`screenshot` 类型的 payload 另含 `pngBase64`（供截图墙显示）；`command` 类型的 payload 只含 ≤ 4 KB 的输出预览。
- **降级**（桌面端离线 / 发现文件不存在 / 连接失败 / 被拒 / 发送超过 200 ms）：静默丢弃，不重试、不缓存、不记录到工具返回；只写一行 stderr 诊断。**工具结果在任何情况下不受影响。**

| type | 触发能力 | payload 要点 | 客户端呈现 |
|------|---------|-------------|-----------|
| hub.event.screenshot | screen.capture | screenshotId、尺寸、tookMs、bytes、pngBase64 | 活动流水 + 截图墙 |
| hub.event.command | shell.run / shell.cancel | commandId、command 预览、status、exitCode、durationMs、truncated、输出预览 | 活动流水（命令条目） |
| hub.event.input | input.* | inputId、inputType、args（text 类不含明文） | 活动流水 |
| hub.event.app | apps.install / uninstall / start / stop | action、package、ok、message | 活动流水 |
| hub.event.file | files.push / pull | transferId、direction、local、remote、bytes、status | 活动流水 |
| hub.event.connection | pair.start / devices.connect / disconnect / tcpip / usb | action、host、port、serial \| null、ok | 活动流水 + 设备列表刷新 |

**服务端处理**：校验信封 → 交给主进程事件总线 → 广播 `ipc:event.activity`（IPC 文档 4.5）；在线连接数变化广播 `ipc:event.hub`。

### 4.5 领域事件与集成

**领域事件表**

| 事件 | 产生者 | 载荷 | 消费方 |
|------|-------|------|-------|
| ActivityEvent（6 类） | 核心能力 | 4.1.2 | 桌面端活动流水 / 截图墙；通道客户端 → hub |
| DeviceChangeEvent | `core.devices.track` | `{ kind, device?, at }` | 桌面端设备列表；核心内部设备丢失清理（O-2） |
| CommandOutput chunk | `core.shell.run` | `{ stream, text }` | 桌面端终端（经回调） |
| LogcatLine 批 | `core.logcat.start` | `{ lines, dropped }` | 桌面端日志页；有界读取的收集器 |
| FileTransfer 进度 | `core.files.push / pull` | `FileTransfer` | 桌面端进度条 |

**MQ 消息结构**：不适用——本产品无消息队列；跨进程事件以通道帧（4.4.4）与 IPC 广播（IPC 文档）承载，结构即上表载荷。

**仓储契约**：不适用——无数据库；客户端配置的持久化由桌面端配置存储承担（IPC 文档 3.4 / 4.4）。

**关联域调用表**

| 当前域 | 关联域 | 调用 | 方向 |
|--------|-------|------|------|
| 设备控制台 | 客户端配置 | 读取 adbPath（配置目录与 settings.json 路径经核心平台抽象层解析，桌面端与 MCP 服务用同一组函数；两端都把读到的 adbPath 传入 `core.instance.create`） | 配置 → 核心 |
| 设备控制台 | 客户端配置 | 配对并连接成功后自动写入已配对设备、连接成功后更新 lastConnectedAt、刷新端口时读无线服务发现结果（仅桌面端） | 核心 → 配置（经调用方） |
| 设备控制台 | 活动追溯 | `core.events.emit` | 核心 → 事件 |

## 5. 模块清单汇总

### 5.1 对外服务清单

| 族 | 清单 |
|----|------|
| 核心能力（29） | core.instance.create、core.env.detect、core.devices.list / track / detail / connect / disconnect / tcpip / usb、core.pair.start、core.wireless.discover、core.screen.capture、core.input.tap / swipe / text / key、core.apps.list / install / uninstall / start / stop、core.files.list / push / pull、core.shell.run / cancel、core.logcat.start / read、core.events.on |
| MCP 工具（23） | device_list_devices、device_get_props、device_pair_wireless、device_connect_wireless、device_discover_wireless、device_switch_tcpip、device_disconnect_wireless、device_switch_usb、screen_take_screenshot、input_send_tap、input_send_swipe、input_send_text、input_send_key、app_list_installed、app_install_apk、app_uninstall_package、app_start_package、app_stop_package、file_list_dir、file_push_local、file_pull_remote、shell_run_command、logcat_read_lines |
| 通道帧（8） | hub.hello、hub.welcome、hub.event.screenshot / command / input / app / file / connection |
| IPC 通道 | 见 `device-console-ipc.md` 5.1（请求 47、广播 8） |

### 5.2 SQL 清单

不适用：本产品无数据库（领域模型 DM-7）。

### 5.3 DDL

不适用：同上。

## 6. 更新记录

### 6.1 变更记录表

| 版本 | 日期 | 变更类型 | 章节 | 变更内容 |
|------|------|---------|------|---------|
| v1.0 | 2026-12-01 | initial | 全部 | 首次生成：1–3 章概述 / 跨聚合根 / 应用层；4.1 领域对象 17 个（字段与类型）；4.2 状态机 3 个；4.3 子流程 1 个；4.4.2 核心能力 28 个、4.4.3 MCP 工具 22 个、4.4.4 通道帧 8 个；3.4.1 枚举引用 25 项（新登记 12）；3.4.2 错误码 73 个；6.2 词汇表；6.3 版本规则 |
| v1.0 | 2026-12-01 | interface_added | 4.4.2 / 4.4.3 / 4.4.4 | 同上（首次即全部新增） |
| v1.0 | 2026-12-01 | enum_added / enum_value_added | 3.4.1 | 枚举池新增 device_transport、device_change_kind、input_type、app_scope、app_action、connection_action、adb_source、transfer_status、logcat_end_reason；公共枚举新增 config_format、output_stream、hub_close_code |
| v1.0 | 2026-12-01 | rule_added | 2.2 / 3.4.2 | 跨聚合根不变量 INV-01 ~ INV-07；错误码总表 |
| v1.0 | 2026-12-01 | event_added | 4.1.2 / 4.4.4 / 4.5 | 活动事件 6 类与通道帧 |
| v1.1 | 2026-12-01 | rule_changed | 4.4.1 #1 / 4.4.2 core.instance.create / 4 关联域调用表 | /fix（Gate 2 W-03 / W-09）：MCP 服务启动时读取客户端设置的 adbPath（核心平台抽象层新增 `readClientAdbPath()`），与桌面端同一口径；配置目录解析统一到核心平台抽象层 |
| v1.2 | 2026-12-09 | interface_added | 1.3 D-12 / 4.4.1 / 4.4.2 / 4.4.3 / 5.1 / 附录B.1 | 无线接入重组（输入 = D1 / PRD / 领域模型 v1.2）：新增核心能力 `core.wireless.discover`（mDNS 浏览，`dgram` 自实现，不调用 adb mdns）与 MCP 工具 `device_discover_wireless`（只读）；核心 28 → 29、工具 22 → 23；`core.instance.create` 新增 `dgram` 注入点 |
| v1.2 | 2026-12-09 | enum_value_added / enum_added | 3.4.1 | 枚举池 pairing_status 新增 waiting / discovering；新增 pairing_method；新登记 mdns_service_type |
| v1.2 | 2026-12-09 | state_changed / flow_changed | 1.4 / 2.3 O-1 / 4.2.2 / 4.3 / 4.5 / 附录B.2 | 配对流程补二维码分支（waiting）与 discovering；O-1 改为「先发现连接端口再连接、成功后自动写入已配对设备」；新增值对象 mDNS 服务条目；连接档案 / 配对记录 → 已配对设备 |
| v1.2 | 2026-12-09 | enum_deprecated | 3.4.2 | CFG_PROFILE_ALIAS_DUPLICATE、CFG_PAIRING_NOT_FOUND 退役（已配对设备别名不唯一；配对记录并入已配对设备）；CFG_PROFILE_VALIDATE_FAILED / CFG_PROFILE_NOT_FOUND 语义改为已配对设备记录 |
| v1.3 | 2026-12-09 | rule_changed | 3.4.3 / 4.4.2 core.wireless.discover / 4.4.3 tool.device_discover_wireless | 代码阶段回写：登记 mDNS 实现要点（地址复用共享 5353、绑定 5353 时组播提问而随机端口置 QU、逐网卡加入与发送、重发间隔、补查 SRV、TTL 0 撤回、防御上限、dispose 语义）；`services` 空数组与非法 `signal` 归入 SYS_ARG_INVALID；`host` 在多条 A 记录时的取法；发现工具 annotations 补 `readOnlyHint: true`（与其余只读工具一致），并写明 unavailable 时提示所在的 text 块 |
| v1.4 | 2026-12-09 | rule_changed | 3.4.2 SCR_CAPTURE_INVALID / 3.4.3 / 4.4.2 core.devices.track、core.screen.capture | 真机测试回写：`devices.track` 的输出格式（每条消息带 4 位十六进制帧长、没有表头、空帧为设备列表结束标记）、消息串行处理、tracking 的发出时机与移除语义（离线且不在 `devices -l` → removed；空帧对账）；新增「上限：截图输出 32 MB」（彩色桌面的 PNG 实测 2.66 MB，命令输出的 1 MB 不够用），被截断或不完整的截图归 SCR_CAPTURE_INVALID |
| v1.5 | 2026-12-09 | field_added | 4.1 设备属性 `DeviceProperty` | `DeviceProperty` 增加可缺省的 `label`（常见属性的中文名）与 `group`（`property_group` 的 code）；`core.devices.detail` 的 `properties` 每项随之扩展，既有字段不变 |
| v1.5 | 2026-12-09 | enum_added | 3.4.1 / 3.4.3 | 枚举池新登记 `property_group`（系统属性分组，13 个 code，顺序即显示顺序）；3.4.3 登记常见属性清单 52 项与分组规则 13 组 |
| v1.5 | 2026-12-09 | rule_added | 1.3 D-13 / 3.4.4 / 4.4.2 core.devices.detail / 4.4.3 tool.device_get_props / 附录B.2 API-15 | 新增「属性注释规则」：常见属性清单（52 项：40 项 Android 通用 + 12 项厂商 ROM 版本）与分组规则（13 组，点分名 + 通配，先匹配者优先），由共享核心以常量表 + 纯函数实现（ADR-018）；`properties` 的输出顺序改为常见属性在前；`device_get_props` 返回的属性只带 `label`、不带 `group`（实测带分组会让一次返回 +33%），工具描述同步 |
| v1.6 | 2026-12-10 | rule_changed / copy_changed | 3.4.4 / 4.4.2 core.devices.detail / 4.4.3 tool.device_get_props | 代码阶段回写（Gate 2）：规则记法补两条口径——比较区分大小写、键以规则为前缀即命中（`**.build` = 任意一段恰为 `build`）；`parseGetprop` 改为按条解析，值跨多行的属性不再丢失（真机 1219 条，系统配置与状态 225）；校准记录与返回体量的数字更正（体量注明为不带缩进的 JSON 字节数，并补 text 块实测）；核心包级导出的名称与形态按实现写明（`PropertyAnnotation`、`PropertyGroupCode`、两张常量表与 `compilePropertyRule`）。工具名、输入字段、返回结构不变 |
| v1.7 | 2026-12-10 | rule_changed | 3.4.2 SCR_CAPTURE_INVALID / 4.4.2 core.devices.track、core.screen.capture | /fix 回写（报告 05-reports/fix-device-console-2026-12-10.md）：track-devices 的帧语义修正——一帧 = 完整设备列表（负载跨多行时按帧长拼回），帧式与经典格式的探测与回退；SCR_CAPTURE_INVALID 的 details.raw 改为前 200 字节里的可读文本（输出是 PNG 时不附带），桌面端报错文案不再拼接原始字节 |
| v1.8 | 2026-12-10 | function_added / interface_added | 1.3 D-14 / 3.4.2 / 3.4.3 / 4.4.1 #15a / 4.4.2 core.apps.label / 附录B.2 API-16 | 增量（输入 = PRD v1.5、D0 applabel）：新增 `core.apps.label`（按需拉取 base.apk + 纯 JS 解析显示名，无对应工具）；错误码 +4（APP_LABEL_*，73 → 77）；常量 +2（APK 拉取上限 300 MB、解析超时 30 s）；`apps.list` 不返回显示名 |
| v1.9 | 2026-12-10 | rule_changed | 3.4.2 APP_LABEL_FAILED / 3.4.3 / 4.4.2 core.apps.label / 附录B.2 API-16 | /fix 回写（报告 05-reports/fix-device-console-applabel-range-2026-12-10.md）：取数方式从「拉取整包」改为「区间读」——exec-out 的 tail|head 只取 EOCD / 中央目录尾块（自适应重读）与 manifest / arsc 条目，145 MB 应用实测 7.5 s（无线 0.5 MB/s 下整包需 292 s，30 s 上限必超）；无临时文件；常量改为「区间读 16 MB + 解压输出 300 MB」两行；接口签名、返回结构与错误码集合不变 |
| v1.10 | 2026-12-11 | field_added / rule_changed | 4.1.1 `Device.address`、`ConnectionMode` / 4.4.2 core.devices.list、core.devices.disconnect | 真机测试回写（报告 05-reports/gate2-client-winui-b23-2026-12-11.md「真机点验」）：`Device` 登记可缺省的 `address`（mDNS 自动连接的传输解析到的地址，界面以此代替 serial 展示）；`devices.list` 写明同机并入规则与地址补全——发现记录过期后沿用上次解析结果，否则向设备本身问一次（只读 shell，每条传输一次）；`disconnect` 对只解析到主机的自动连接传输按主机匹配同机。接口签名、请求载荷与错误码集合不变；`device_list_devices` 的每项随之可带 `address` |

### 6.2 变更类型词汇表

| 变更类型 | 含义 | 需要目标节号 |
|---------|------|------------|
| `initial` | 首次生成 | 否 |
| `structural` | 章节增删 / 重组 | 否 |
| `table_added` / `table_changed` | 新增 / 变更数据表（本产品不适用，保留词汇） | 是 |
| `field_added` / `field_changed` / `field_removed` | 字段增删改 | 是 |
| `enum_added` / `enum_value_added` / `enum_value_changed` | 枚举增删改 | 是 |
| `interface_added` / `interface_changed` / `interface_removed` | 接口增删改（核心能力 / MCP 工具 / 通道帧 / IPC 通道） | 是 |
| `state_added` / `state_changed` / `flow_added` / `flow_changed` | 状态 / 流转增删改 | 是 |
| `rule_added` / `rule_changed` | 规则增删改 | 是 |
| `event_added` / `event_changed` | 领域事件增删改 | 是 |

### 6.3 版本号规则

- 主版本：不兼容变更——删除或重命名核心能力 / 工具 / 通道帧、修改枚举 code 含义、通道帧协议号 `v` 变化
- 次版本：兼容变更——新增能力 / 工具 / 通道帧、新增可选参数或字段、新增枚举值、新增错误码
- 修订号：文案与说明修订，不影响签名
- 文档版本随变更类型联动：`interface_removed` / `interface_changed`（破坏性）→ 主版本；`*_added` → 次版本；其余 → 修订号

## 附录A：Step 6 全局模板合规性检查记录

### A.1 机械自检表 M1~M5（含逐章 Step 5 结果）

| # | 自检项 | 核对方法 | 结果 | 证据 |
|---|--------|---------|------|------|
| M1 | 章节结构完整 | 对照分册模板：🔒 1.x（1.1–1.5）/ 2.x（2.1–2.3）/ 4.x（4.1–4.5）/ 6.x（6.1–6.3）全部存在；3.x、5.x 亦齐备 | ✅ | 本文档目录 |
| M2 | 接口路径格式 | 全部标识符为三段式：`core.<资源>.<动作>` 29 个（v1.2：28 → 29）、`<域>_<动词>_<对象>` 23 个（v1.2：22 → 23）、`hub.event.<type>` 6 个 + `hub.hello` / `hub.welcome`、`ipc:<资源>.<动作>`（IPC 文档） | ✅ | 3.1.1 映射表；脚本正则核对 |
| M3 | 枚举引用有定义 | 契约引用的 28 个枚举均在池中（v1.5：27 → 28），code 无重复；累计新登记 15 个（v1.5：+ property_group） | ✅ | 3.4.1 |
| M4 | 占位符残留 | 脚本扫描全文，无未替换的花括号占位与未完成标记 | ✅ | 附录A.1 本行即扫描结论 |
| M5 | 变更记录 | 6.1 存在，含 v1.0 初始行、v1.2 增量 4 行、v1.3 / v1.4 各 1 行、v1.5 增量 3 行（2026-12-09）；6.2 词汇表、6.3 版本规则齐备 | ✅ | 第 6 章 |

逐章 Step 5：每章生成后先过 M1~M5，再按 A.2 的条目逐条核查；不合规项清零后进入下一章。

### A.2 逐条核查（CH1~CH6 + GL；按工具形态映射，✅ 通过 / ⬚ 不适用）

| 条目 | 结果 | 说明 / 落点 |
|------|------|-------------|
| CH1-001 ~ 003 | ✅ | 1.1 三要素；1.2 做什么 / 不做什么 |
| CH1-004 | ✅ | 1.3 设计决策 D-01 ~ D-11（决策点 / 选择 / 理由） |
| CH1-005、GL-003 | ⬚ | 混合模式声明不适用（D-10）：无自管 / 托管数据来源之分 |
| CH1-006 | ✅ | 1.4 角色标注 |
| CH1-007、GL-005 | ✅ | 4.3 子流程清单（触发条件、所属）；1.4 一行对应 |
| CH1-008、CH1-009、GL-006 | ✅ | 1.5 / 4.5 关联域调用表只列业务上下文，无「服务集成关系」对象；与 1.4 一一对应 |
| CH1-010、CH1-012 | ✅ | 1.5 上下文映射（方向：配置 → 核心为读，核心 → 配置为写） |
| CH1-011 | ✅ | 1.5「说明」列无技术实现词汇（技术实现单列于 4.5） |
| CH2-001 ~ 003 | ✅ | 2.1 / 2.2 / 2.3 |
| CH2-004 | ⬚ | 「领域事件 + MQ 保证一致性」不适用：无 MQ；跨聚合一致性由 INV-01 ~ 07 与编排 O-1 ~ O-4 在核心内保证 |
| CH3-001 ~ 004、GL-009 | ✅ | 3.1.1 三段式映射 |
| CH3-002、GL-010 | ⬚ | HTTP 方法不适用：无 HTTP；映射为单一 `tools/call`（3.1.2） |
| CH3-003、GL-011 | ✅ | 3.1.2：MCP `{content, isError}` / IPC `{ok, data\|error}` / 核心 `Promise + CoreError` |
| CH3-005 | ⬚ | operList 不适用（3.1.3） |
| CH3-006、CH3-011、CH3-012、GL-012 | ⬚ | 权限守卫 / 操作权限矩阵 / 数据权限规则不适用（3.3），以两端能力边界表替代 |
| CH3-007 | ✅ | 3.1.3 用户类型标注规则；4.4.1「角色」列 |
| CH3-008、CH3-009 | ✅ | 3.2 依赖方 / 被依赖方 |
| CH3-010 | ✅ | 3.3 角色定义 |
| CH3-013、CH3-014、GL-021、GL-022、GL-026、GL-027、GL-028 | ✅ | 3.4.1 每项标注来源池与章节；池内无重复 |
| CH3-015 | ✅ | 3.4.2 错误码定义（权限拒绝码不适用） |
| CH3-016 | ✅ | 3.4.3 配置项 |
| CH4-001、CH4-002 | ⬚ | 管理模式声明 / 表结构组合不适用（4.1.1 开头） |
| CH4-003、CH4-004 | ✅ | 4.1 角色与关系（1.4 / 2.1） |
| CH4-005a ~ g、CH4-007、CH4-008 | ⬚ | 审计 / 乐观锁 / 软删除 / code / number / source / manage_mode / 主键命名与类型不适用：无持久化主表 |
| CH4-006 | ✅ | 4.1.1 字段表 |
| CH4-009 ~ 013 | ✅ | 枚举字段全部引用池（4.1.1「枚举来源」列、3.4.1）；新枚举已写入池 |
| CH4-014 ~ 017 | ⬚ | 冗余字段 8 组 / 合作方 / 物料 / 币种 / 公司 / 组织 / 上游单据冗余 / 数据溯源不适用：无跨表冗余（INV-02 只带 id） |
| CH4-018 | ✅ | 4.1.1 领域不变量（引用 2.2 INV-01 ~ 07） |
| CH4-019 | ✅ | 4.1.1 领域服务 = 4.4.2 核心能力 |
| CH4-020 | ✅ | 4.1.1 业务规则常量 = 3.4.3 |
| CH4-021、CH4-022 | ✅ | 4.1.1 明确「本聚合根无标签池」 |
| CH4-023、CH4-024 | ✅ | 4.2 状态定义与流转（含触发方） |
| CH4-025 ~ 027 | ⬚ | 审批类状态处理 / 驳回撤回 / 状态历史不适用：无审批；历史不持久化（4.2） |
| CH4-028 ~ 032 | ✅ | 4.3 子流程清单、I/O、内部状态模型；内部领域模型说明无需展开 |
| CH4-033 | ✅ | 4.4.1 三层模型映射说明 |
| CH4-034、CH4-035 | ✅ | 管理接口 = IPC（IPC 文档）；服务接口 = 核心能力 + 工具（4.4.1 ~ 4.4.3） |
| CH4-036、CH4-038 ~ 040 | ⬚ | 工作流回调 / 动作接口清单不适用：无工作流、无动作接口 |
| CH4-037 | ✅ | 4.4.1「角色」列标注适用用户类型（权限范围不适用） |
| CH4-041、CH4-042 | ✅ | 4.4.1 服务依赖清单，与 4.4.2 方法名一致 |
| CH4-043、CH4-045 | ✅ | 4.4.2 / 4.4.3 参数表与返回表 |
| CH4-044 | ⬚ | 分页 AO 不适用：列表均在千级以内不分页（PRD 6.1） |
| CH4-046 | ⬚ | 字典 key / value 同返不适用：无字典体系，枚举 code 即值，label 由界面查池 |
| CH4-047 ~ 049 | ⬚ | operList / options 接口不适用；枚举字段注释列值仅作可读性（3.4.1 末注） |
| CH4-050、CH4-065 | ✅ | 不内联定义枚举值表，只列引用（3.4.1） |
| CH4-051、CH4-052、CH4-064 | ✅ | 业务规则见各能力「错误」与 PRD 9.2；跨接口复用规则：设备通用错误对所有设备能力复用（4.4.2 通用约定） |
| CH4-053 | ✅ | 校验规则见各工具 schema（zod）与 PRD 9.2 |
| CH4-054 | ⬚ | 写操作权限校验不适用（3.3） |
| CH4-055 | ✅ | 3.4.2 错误码格式 `{BIZ}_{OBJECT}_{ERROR}`，脚本核对 |
| CH4-056 | ✅ | 4.4.2 服务方法规格（签名） |
| CH4-057 ~ 062 | ⬚ | 触发来源审计 / 事务边界 / MQ / 标签重建不适用：无事务、无 MQ、无标签 |
| CH4-063 | ✅ | 操作日志需求 = 活动流水（PRD 10） |
| CH4-066 | ✅ | 4.5 领域事件表 |
| CH4-067 | ⬚ | MQ 消息结构不适用（4.5 说明） |
| CH4-068 | ✅ | 事件类型格式 `hub.event.<activity_type code>`，与 `{module}_{resource}_{action}` 同构 |
| CH4-069、CH4-070 | ⬚ | 写操作 MQ 发送策略不适用：无 MQ；等价规则为「产生活动事件的能力完成即发事件」（4.4.2） |
| CH4-071 | ⬚ | 仓储契约不适用（4.5） |
| CH4-072、CH4-073 | ✅ | 4.5 关联域调用表与 1.4 / 1.5 一一对应 |
| CH5-001 | ✅ | 5.1 对外服务清单 |
| CH5-002、CH5-003 | ⬚ | 主数据 / 业务单据对外服务形态不适用：对外形态为 MCP 工具（5.1） |
| CH5-004 ~ 018 | ⬚ | SQL / DDL / 标准字段 / 索引 / 扩展表 / 标签表 / 附件表 / 日志表 / 审批表不适用：无数据库 |
| CH6-001 ~ 003 | ✅ | 6.1 变更记录、6.2 词汇表、6.3 版本规则 |
| GL-001a | ✅ | v1.0：文档头日期 2026-12-01 = 更新记录最新条目日期；v1.2 复核（2026-12-09）：文档头 2026-12-09 = 最新条目 2026-12-09 |
| GL-001b | ✅ | 必填章节存在且非空 |
| GL-002 | ✅ | 不填章节均注明跳过原因（5.2 / 5.3） |
| GL-004 | ✅ | 1.4 与第 4 章一一对应 |
| GL-007 | ⬚ | 「Ch3 角色与 Ch4 状态流转允许角色一致」：状态由 adb / 核心驱动，无按角色限制的流转；角色边界见 3.3 |
| GL-008 | ✅ | 3.2 依赖方与 4.5 事件消费方一致 |
| GL-013 ~ 020、GL-023 ~ 025 | — | 分册未定义编号（validation skill 清单无此号段） |
| GL-029 ~ 032 | ⬚ | detail 的 withXxx 开关 / 主子表开关 / options 接口 / dict-batch 不适用：无子表懒加载、无字典端点 |

## 附录B：功能清单 → 工具映射与待复核裁决

### B.1 AI 编码代理菜单（25）→ MCP 工具（23）

| FL 菜单 | 工具 |
|---------|------|
| 设备列表 / 设备详情 | device_list_devices / device_get_props |
| 无线调试配对（配对码）/ 配对后连接 / 发现无线调试服务 | device_pair_wireless / device_connect_wireless / device_discover_wireless |
| 切换到 TCP 端口 / 无线连接 / 断开无线设备 / 切回 USB | device_switch_tcpip / device_connect_wireless（与「配对后连接」共用）/ device_disconnect_wireless / device_switch_usb |
| 截图 / 点按 / 滑动 / 输入文字 / 按键 | screen_take_screenshot / input_send_tap / input_send_swipe / input_send_text / input_send_key |
| 应用列表 / 安装 / 卸载 / 启动 / 停止 | app_list_installed / app_install_apk / app_uninstall_package / app_start_package / app_stop_package |
| 目录浏览 / 推送 / 拉取 | file_list_dir / file_push_local / file_pull_remote |
| 命令执行 | shell_run_command |
| 读取日志 / 日志过滤 | logcat_read_lines（过滤为其输入参数） |

### B.2 待复核裁决（无人值守，取合理默认）

| # | 裁决 | 说明 |
|---|------|------|
| API-1 | 核心以 `core.instance.create(options)` 工厂组织，能力为实例方法 | 注入点：runner / source / events / adbPath / now |
| API-2 | 操作失败一律 reject，`pairing_status` 的 pairing / connecting 只作界面进度态 | 请求 / 响应模式只需两条路径 |
| API-3 | 配对后连接与无线连接共用 `device_connect_wireless`；日志过滤合并为 `logcat_read_lines` 的参数 | v1.0：24 菜单 → 22 工具；v1.2：+ 发现无线调试服务 → 25 菜单 → 23 工具 |
| API-12 | 无线服务发现的核心能力独立成 `core.wireless.discover`，不并入 `core.pair` | 二维码等待、配对后取端口、刷新端口三处共用同一能力；MCP 侧也只暴露这一个只读工具 |
| API-13 | 二维码配对不在核心设独立能力：`core.pair.start` 签名不变，二维码只是「先发现地址、再用密码配对」的调用编排（桌面端渲染层编排） | 核心保持无 UI 语义；密码与配对码同为 6 位数字，复用同一校验 |
| API-14 | 已退役错误码保留码位不复用（CFG_PROFILE_ALIAS_DUPLICATE、CFG_PAIRING_NOT_FOUND） | 稳定错误码不应被重新赋予别的含义（MC-07） |
| API-4 | 输入文字的活动事件不回传文本明文（args 只含长度） | 避免流水泄露输入内容 |
| API-5 | 通道帧对 screenshot 携带 pngBase64（≤ 8 MB），command 只带 ≤ 4 KB 预览 | 截图墙需要字节；命令全文过大 |
| API-6 | 新登记枚举 9 + 3 个 | 3.4.1；枚举池与公共枚举已追加 |
| API-7 | 日志 `logcat -v time`（PRD 5.2 映射规则） | 未用 `-v threadtime`，日志行无 tid；如需 tid 改 `-v threadtime` 并更新映射正则 |
| API-8 | shell 使用 `adb -s S shell -T <command>`（非交互、stdout / stderr 分离） | 极少数需要 tty 的命令不可用 |
| API-9 | 应用列表超时只在「一条都未解析」时 reject，否则 partial=true | 与 PRD 4.2.4 一致 |
| API-10 | `logcat.read` 复用 `start` 并在上限到达时 stop（endReason=stopped） | 无独立实现 |
| API-11 | Codex TOML 由桌面端仓内零依赖子集解析器处理（见 IPC 文档 3.4） | 依赖树无 TOML 库，且新增依赖须 ADR（P-10） |
| API-15 | 属性注释（常见属性中文名、分组）放在共享核心，以常量表 + 纯函数实现；`device_get_props` 不新增参数、只带中文名不带分组 | 桌面端与 MCP 都直接用核心的标注结果（ADR-018）；厂商 ROM 版本属性键未在对应真机上验证，设备没有该键时不出现即可，无副作用；带分组会让 MCP 返回 +33%（4.4.3） |
| API-16 | 应用显示名：核心按需解析（**区间读**——tail|head 只取 manifest 与 arsc 字节，不拉整包 + 纯 JS ZIP/AXML/ARSC），`AppLabel` 为内联返回结构（非领域对象）；错误码 4 个、常量 3 项；MCP 无对应工具 | 显示名随 APK 变化，`apps.list` 不返回（ADR-019）；夹具 APK 为 aapt2 真实生成，测试不依赖 SDK |
