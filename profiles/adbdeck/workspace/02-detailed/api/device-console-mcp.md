# device-console MCP 契约 — 核心能力 / MCP 工具 / 本地同步通道事件

| 属性 | 值 |
|------|-----|
| 模块 | device-console（domain: core） |
| 文档类型 | API 设计（后端栈 node-mcp 三类契约：核心能力契约 / MCP 工具契约 / 本地同步通道事件契约） |
| 版本 | v1.0 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-01 |
| 输入 | PRD v1.0 与领域模型（`{ws.prd}/prd-device-console.md`、`domain-model.md`）、D1 应用架构（`application-arch.md`）、功能清单（`function-list.md`）、枚举池与公共枚举、后端栈规约 `{stack.api_spec}` §3 |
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
| 活动事件 | 聚合根 | — | 活动追溯 | 4.1.2 / 4.4.4 |
| MCP 注册 | 聚合根 | — | MCP 接入 | 桌面端实现，契约见 `device-console-ipc.md` |
| 客户端设置 | 聚合根 | — | 客户端配置 | 桌面端实现，契约见 `device-console-ipc.md` |
| 连接档案 | 聚合根 | — | 客户端配置 | 桌面端实现，契约见 `device-console-ipc.md` |
| 配对记录 | 聚合根 | — | 客户端配置 | 桌面端实现，契约见 `device-console-ipc.md` |

### 1.5 上下文映射

| 当前上下文 | 对方上下文 | 关系 | 映射模式 | 说明（业务语言） |
|-----------|-----------|------|---------|-----------------|
| 设备控制台 | adb（外部系统） | 依赖 | 防腐层 | 设备的任何事实都来自 adb；adb 的表达方式不进入本域 |
| 设备控制台 | 活动追溯 | 产出事件 | 发布语言 + 共享内核 | 操作完成后发出一条带编号与摘要的事件，不复制操作内容 |
| 设备控制台 | 客户端配置 | 读写配置 | 开放主机服务 | 配对结果写入配对记录；连接档案触发连接；只经配置接口，不直接读写文件 |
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
                                                │  连接档案 ──触发───▶ 设备连接  │
                                                │  配对记录 ◀──输出── 配对流程  │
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
| INV-03 | 配对流程的输出只能是「一台 serial=host:port、transport=tcp 的设备」与「至多一条配对记录」；流程内部步骤不进入设备对象 | 配对流程 ↔ 设备 / 配对记录 | 4.3 I/O 契约 |
| INV-04 | 客户端设置 lastSerial 是弱引用：不保证设备在线，设备消失不级联修改设置 | 客户端设置 ↔ 设备 | 桌面端读取时回退为空（IPC 文档） |
| INV-05 | 通道推送失败不改变任何聚合的状态，也不改变任何能力的返回 | 活动事件 ↔ 设备控制台 | 4.4.4 降级规则 |
| INV-06 | 每台设备同时只有 1 个活跃日志会话；新会话替换旧会话（旧会话 endReason=replaced） | 设备 | `core.logcat.start` 内部按 serial 登记 |
| INV-07 | 命令记录与日志会话不可脱离设备创建：serial 不在列表或 state ≠ device 时拒绝 | 设备 | 所有隶属能力的入口校验 |

### 2.3 跨聚合根编排

| # | 编排 | 触发 | 步骤 | 失败处理 |
|---|------|------|------|---------|
| O-1 | 配对流程 | 开发者 / 代理提交配对地址与配对码 | ① `core.pair.start` → paired ② `core.devices.connect`（连接地址）③ 等待设备 `device` ④（仅桌面端）保存配对记录 / 连接档案 | ① 失败 → `DEV_PAIR_*`；② 失败 → `DEV_CONNECT_*`；③ 超时 → 返回 ok 并附 message；④ 失败不影响连接结果 |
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
| AI 编码代理 | 系统角色 | MCP 工具（被 AI 编码工具拉起的子进程） | 核心业务域 19 个子模块（22 个工具） |
| adb | 外部系统 | 共享核心经执行器调用 | 设备事实源 |

**操作权限矩阵**：**不适用**。本产品是单机开发工具，无登录与授权；「谁能做什么」由入口决定。等价物为两端能力边界：

| 能力组 | 开发者（IPC） | AI 编码代理（工具） |
|-------|:---:|:---:|
| 设备发现与状态、无线接入、截图与触控、应用、文件、命令、日志 | ✓ | ✓（无长驻订阅：设备跟踪、日志订阅不在工具面） |
| 命令历史、配对记录、连接档案、环境检测、客户端设置 | ✓ | — |
| MCP 接入（注册 / 片段）、活动流水、截图墙 | ✓ | —（代理是事件来源） |

**数据权限规则**：**不适用**（无租户 / 组织数据隔离）。唯一的数据边界是：代理经工具只能触达本机 adb 可达的设备与显式给出的本机文件路径；通道只绑定回环地址并校验 token（P-09）。**权限拒绝错误码**：不适用。

### 3.4 公共规范

#### 3.4.1 枚举引用清单（每项标注来源池）

| 枚举 | 来源 | 用在 |
|------|------|------|
| device_state | `{conv.enum_pool}` § device_state | 设备.state、连接结果、状态机 |
| connection_mode | `{conv.enum_pool}` § connection_mode | 设备.connectionMode、连接档案 |
| pairing_status | `{conv.enum_pool}` § pairing_status | 配对流程状态、桌面端进度事件 |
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
| SCR_CAPTURE_INVALID | 输出不是合法 PNG | core | 附带前 200 字节；多为设备返回错误文本，先检查设备状态 |
| SCR_SAVE_FAILED | 桌面端保存截图到本地失败 | desktop | 让开发者检查目标路径 |
| INP_ARG_OUT_OF_RANGE | 坐标越界或滑动时长越界 | core | 用 device_get_props 取分辨率后修正坐标 |
| INP_TEXT_ASCII_ONLY | 文本含非 ASCII 字符 | core | v1 只支持 ASCII；中文需设备端输入法 |
| INP_KEY_UNKNOWN | 按键名不在常用键且不是 0–300 的数字 | core | 用 android_keycode 的 code 或数字键码 |
| INP_EXEC_FAILED | `input` 命令非零退出 | core | 检查设备状态后重试 |
| APP_LIST_TIMEOUT | 应用列表整体超过 20 s | core | 返回已解析部分并 partial=true；可缩小 scope 后重试 |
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
| CFG_PROFILE_VALIDATE_FAILED | 档案字段校验失败 | desktop | 修正 host / port |
| CFG_PROFILE_ALIAS_DUPLICATE | 档案别名已存在 | desktop | 更换别名 |
| CFG_PROFILE_NOT_FOUND | 档案不存在 | desktop | 重新读取档案列表 |
| CFG_PAIRING_NOT_FOUND | 配对记录不存在 | desktop | 重新读取配对记录列表 |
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
| 超时：截图 | 10 000 ms | 截图 |
| 超时：input | 10 000 ms | 触控与按键 |
| 超时：应用列表整体 | 20 000 ms（并发 4） | 应用列表 |
| 超时：安装 / 卸载 | 120 000 / 60 000 ms | 应用装卸 |
| 超时：启动应用 | 15 000 ms | am start |
| 超时：文件传输 | 60 000 ms + 1 000 ms/MB | push / pull |
| 超时：shell 命令 | 默认 30 000 ms，范围 1 000–600 000 ms | 命令执行 |
| 上限：每设备并发短命令 / 排队 | 4 / 32 | 并发控制 |
| 上限：命令输出 | stdout、stderr 各 1 MB | 截断标记 truncated |
| 上限：日志会话缓冲 / 界面投递批 | 5 000 行（上限 50 000）/ 每 100 ms 或 50 行 | logcat 背压 |
| 上限：代理有界读取 | ≤ 1 000 行且 ≤ 5 000 ms | logcat.read |
| 上限：通道帧 | 8 MB | hub |
| 槽位 | `{slots.mcp_server_name}`、`{slots.mcp_bin}`、`{slots.config_dir_win}`、`{slots.config_dir_posix}` | 注册器与通道发现文件路径（IPC 文档） |

## 4. 聚合根详细设计

| 聚合根 | 本文章节 | 说明 |
|--------|---------|------|
| 设备（含连接方式 / 设备属性 / 应用 / 文件条目 / 截图 / 输入事件 / 文件传输 / 命令记录 / 日志会话 / 日志行；子流程 配对流程） | 4.1.1 / 4.2 / 4.3 / 4.4 | 核心承载，本文完整设计 |
| 活动事件 | 4.1.2 / 4.4.4 | 核心产出，通道帧即其跨进程形态 |
| MCP 注册、客户端设置、连接档案、配对记录 | `device-console-ipc.md` 第 4 章 | 桌面端承载 |

### 4.1 领域模型

#### 4.1.1 聚合根：设备

**管理模式声明**：不适用（见 1.3 D-10）。**表结构组合**：不适用——本产品无数据库，对象以 TypeScript 接口存在于内存；标准字段（审计 / 乐观锁 / 软删除 / code / number / source / manage_mode）：不适用，原因同上（无持久化主表）。主键命名 / 类型：不适用。

**领域对象与字段**（类型即核心导出的接口名）：

| 对象 | 接口 | 字段 | 类型 | 枚举来源 | 说明 |
|------|------|------|------|---------|------|
| 设备 | `Device` | serial | string | — | adb 序列号（tcp 设备为 ip:port） |
| | | state | `device_state` 的 code | 枚举池 | 不含 connecting（见 4.2.1） |
| | | transport | `device_transport` 的 code | 枚举池 | 由 serial 推断 |
| | | connectionMode | `connection_mode` 的 code | 枚举池 | usb 设备为 usb；tcp 设备查记录，未命中 wireless_tcpip |
| | | model / product | string | — | 来自 `devices -l` 的 model / product 字段 |
| 连接方式（值对象） | `ConnectionMode` | mode / host / port | `connection_mode` code / string / number | 枚举池 | 嵌入设备；tcp 设备的 host / port 取自 serial |
| 设备属性（值对象） | `DeviceProperty` | key / value | string | — | getprop 行 |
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

#### 4.2.2 配对流程（`pairing_status`）

| 状态 | 进入条件 | 触发方 |
|------|---------|-------|
| idle | 流程创建 | 开发者 / 代理 |
| pairing | `core.pair.start` 发起 | 同上 |
| paired | adb 确认 | adb |
| connecting | `core.devices.connect` 发起（连接地址） | 开发者 / 代理 |
| failed | 任一步失败（携带 3.4.2 的 DEV_PAIR_* / DEV_CONNECT_*） | 核心 |
| （终态）设备 device | 设备上线 | adb |

> 失败在接口层面表现为 reject（1.3 D-04）；pairing / connecting 进度经 `ipc:event.pairing` 到达桌面端。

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
| 配对流程 | 提交配对地址与配对码（同一时刻一个） | 设备控制台域（父不是某台设备） | 步骤 ① `core.pair.start`；步骤 ② `core.devices.connect`；无其他隐藏接口 |

**I/O 契约**

| 子流程 | 输入 | 输出 | 输出写入 |
|--------|------|------|---------|
| 配对流程 | host:port（配对地址）、配对码（仅内存）、source；第二步：连接地址 host:port、可选别名 | paired → 设备（serial=host:port、transport=tcp）；或 `DEV_PAIR_*` / `DEV_CONNECT_*` | 设备（新增 / 状态）；配对记录（仅桌面端）；活动事件 connection |

**内部状态模型**：`PairingFlow { state: pairing_status code; host; port; startedAt; error?: { code, message } }`，只存在于调用链与桌面端进度事件中，不持久化。**内部领域模型**：无需展开——两个步骤各自是一次 adb 调用，没有独立实体。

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
| 9 | 无线调试配对（C-02-01） | `core.pair.start` | `device_pair_wireless` | 两者 | connection(pair) |
| 10 | 截图（C-04-01） | `core.screen.capture` | `screen_take_screenshot` | 两者 | screenshot |
| 11 | 点按（C-04-02） | `core.input.tap` | `input_send_tap` | 两者 | input |
| 12 | 滑动（C-04-02） | `core.input.swipe` | `input_send_swipe` | 两者 | input |
| 13 | 输入文字（C-04-03） | `core.input.text` | `input_send_text` | 两者 | input |
| 14 | 按键（C-04-03） | `core.input.key` | `input_send_key` | 两者 | input |
| 15 | 应用列表（C-05-01） | `core.apps.list` | `app_list_installed` | 两者 | — |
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
| device_* | `core.devices.list` / `detail` / `connect` / `disconnect` / `tcpip` / `usb`、`core.pair.start` |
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
- **返回**：`Device[]`（4.1.1），按 serial 排序。
- **错误**：DEV_LIST_TIMEOUT；ADB_ENV_*。
- **副作用**：`adb devices -l`；超时 5 000 ms；不产生活动事件。

##### core.devices.track(onEvent) → () => void

- **用途**：订阅设备变化（对象模型：设备）。返回取消函数。
- **参数**：onEvent: `(e: DeviceChangeEvent) => void`，`DeviceChangeEvent = { kind: device_change_kind code; device?: Device; at: string }`。
- **返回**：unsubscribe `() => void`（最后一个订阅者离开时停止进程）。
- **错误**：不 reject；adb 不可用发出 kind=untracked，恢复后发出 tracking。
- **副作用**：`adb track-devices`（全局单例长驻进程；与 `devices -l` 合并型号信息）；退避重启 1 / 2 / 5 / 10 / 30 s，连续 5 次失败暂停（DEV_TRACK_UNAVAILABLE 只写入 stderr 日志）；不产生活动事件。

##### core.devices.detail(serial) → Promise\<DeviceDetail\>

- **用途**：设备属性明细。
- **参数**：serial: string。
- **返回**：`DeviceDetail = { serial: string; summary: { model; brand; androidVersion; sdkLevel; resolution: { width; height } | null }; properties: DeviceProperty[] }`。
- **错误**：DEV_PROPS_TIMEOUT；设备通用错误。
- **副作用**：`adb -s <serial> shell getprop`、`adb -s <serial> shell wm size`；各 5 000 ms；不产生活动事件。

##### core.devices.connect({ host, port }) → Promise\<ConnectResult\>

- **用途**：无线连接（配对后连接、无线 TCP、从档案连接共用）。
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

##### core.screen.capture(serial) → Promise\<Screenshot\>

- **用途**：抓取当前屏幕（双投递对象）。
- **参数**：serial: string。
- **返回**：`Screenshot`（4.1.1）。
- **错误**：SCR_CAPTURE_TIMEOUT / SCR_CAPTURE_INVALID（details.raw 前 200 字节）；设备通用错误。
- **副作用**：`adb -s <serial> exec-out screencap -p`（二进制收集）；超时 10 000 ms；产生活动事件 screenshot。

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
- **输出**：content = [text]；structuredContent = `{ devices: Device[] }`。
- **错误**：ADB_ENV_NOT_FOUND / ADB_ENV_UNUSABLE / DEV_LIST_TIMEOUT。
- **副作用**：`core.devices.list`；不推送事件；annotations `{ readOnlyHint: true, idempotentHint: true }`。

##### tool.device_get_props

- **用途**：读取设备系统属性（型号、Android 版本、SDK 级、分辨率），需要屏幕尺寸来换算坐标时调用。
- **输入 schema**：

| 字段 | zod | 必填 | 说明 |
|------|-----|------|------|
| serial | `z.string().min(1)` | 是 | 设备序列号 |

- **输出**：structuredContent = `DeviceDetail`。
- **错误**：DEV_STATE_OFFLINE / DEV_STATE_UNAUTHORIZED / DEV_SERIAL_NOT_FOUND / DEV_PROPS_TIMEOUT。
- **副作用**：`core.devices.detail`；不推送事件；`{ readOnlyHint: true, idempotentHint: true }`。

##### tool.device_pair_wireless

- **用途**：Android 11+ 无线调试第一步——用设备「无线调试」页面显示的配对地址与六位配对码完成配对；配对成功后再用连接地址调用 device_connect_wireless。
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
| 设备控制台 | 客户端配置 | 配对成功后保存配对记录、连接成功后更新档案 lastConnectedAt（仅桌面端） | 核心 → 配置（经调用方） |
| 设备控制台 | 活动追溯 | `core.events.emit` | 核心 → 事件 |

## 5. 模块清单汇总

### 5.1 对外服务清单

| 族 | 清单 |
|----|------|
| 核心能力（28） | core.instance.create、core.env.detect、core.devices.list / track / detail / connect / disconnect / tcpip / usb、core.pair.start、core.screen.capture、core.input.tap / swipe / text / key、core.apps.list / install / uninstall / start / stop、core.files.list / push / pull、core.shell.run / cancel、core.logcat.start / read、core.events.on |
| MCP 工具（22） | device_list_devices、device_get_props、device_pair_wireless、device_connect_wireless、device_switch_tcpip、device_disconnect_wireless、device_switch_usb、screen_take_screenshot、input_send_tap、input_send_swipe、input_send_text、input_send_key、app_list_installed、app_install_apk、app_uninstall_package、app_start_package、app_stop_package、file_list_dir、file_push_local、file_pull_remote、shell_run_command、logcat_read_lines |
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
| M2 | 接口路径格式 | 全部标识符为三段式：`core.<资源>.<动作>` 28 个、`<域>_<动词>_<对象>` 22 个、`hub.event.<type>` 6 个 + `hub.hello` / `hub.welcome`、`ipc:<资源>.<动作>`（IPC 文档） | ✅ | 3.1.1 映射表；脚本正则核对 |
| M3 | 枚举引用有定义 | 契约引用的 25 个枚举均在池中，code 无重复；本阶段新登记 12 个 | ✅ | 3.4.1 |
| M4 | 占位符残留 | 脚本扫描全文，无未替换的花括号占位与未完成标记 | ✅ | 附录A.1 本行即扫描结论 |
| M5 | 变更记录 | 6.1 存在且含 v1.0 本次更新行；6.2 词汇表、6.3 版本规则齐备 | ✅ | 第 6 章 |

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
| GL-001a | ✅ | 文档头日期 2026-12-01 = 更新记录最新条目日期 |
| GL-001b | ✅ | 必填章节存在且非空 |
| GL-002 | ✅ | 不填章节均注明跳过原因（5.2 / 5.3） |
| GL-004 | ✅ | 1.4 与第 4 章一一对应 |
| GL-007 | ⬚ | 「Ch3 角色与 Ch4 状态流转允许角色一致」：状态由 adb / 核心驱动，无按角色限制的流转；角色边界见 3.3 |
| GL-008 | ✅ | 3.2 依赖方与 4.5 事件消费方一致 |
| GL-013 ~ 020、GL-023 ~ 025 | — | 分册未定义编号（validation skill 清单无此号段） |
| GL-029 ~ 032 | ⬚ | detail 的 withXxx 开关 / 主子表开关 / options 接口 / dict-batch 不适用：无子表懒加载、无字典端点 |

## 附录B：功能清单 → 工具映射与待复核裁决

### B.1 AI 编码代理菜单（24）→ MCP 工具（22）

| FL 菜单 | 工具 |
|---------|------|
| 设备列表 / 设备详情 | device_list_devices / device_get_props |
| 无线调试配对 / 配对后连接 | device_pair_wireless / device_connect_wireless |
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
| API-3 | 配对后连接与无线连接共用 `device_connect_wireless`；日志过滤合并为 `logcat_read_lines` 的参数 | 24 菜单 → 22 工具 |
| API-4 | 输入文字的活动事件不回传文本明文（args 只含长度） | 避免流水泄露输入内容 |
| API-5 | 通道帧对 screenshot 携带 pngBase64（≤ 8 MB），command 只带 ≤ 4 KB 预览 | 截图墙需要字节；命令全文过大 |
| API-6 | 新登记枚举 9 + 3 个 | 3.4.1；枚举池与公共枚举已追加 |
| API-7 | 日志 `logcat -v time`（PRD 5.2 映射规则） | 未用 `-v threadtime`，日志行无 tid；如需 tid 改 `-v threadtime` 并更新映射正则 |
| API-8 | shell 使用 `adb -s S shell -T <command>`（非交互、stdout / stderr 分离） | 极少数需要 tty 的命令不可用 |
| API-9 | 应用列表超时只在「一条都未解析」时 reject，否则 partial=true | 与 PRD 4.2.4 一致 |
| API-10 | `logcat.read` 复用 `start` 并在上限到达时 stop（endReason=stopped） | 无独立实现 |
| API-11 | Codex TOML 由桌面端仓内零依赖子集解析器处理（见 IPC 文档 3.4） | 依赖树无 TOML 库，且新增依赖须 ADR（P-10） |
