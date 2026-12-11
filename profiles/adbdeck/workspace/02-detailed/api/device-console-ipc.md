# device-console 桌面端 IPC 契约

| 属性 | 值 |
|------|-----|
| 模块 | device-console（domain: core） |
| 文档类型 | API 设计（桌面端栈 electron-vue3 的 IPC 契约） |
| 版本 | v1.6 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-11 |
| 输入 | PRD v1.5 与领域模型 v1.3（`{ws.prd}/`）、D1 应用架构与功能清单 v1.4、`device-console-mcp.md` v1.10（核心能力、属性注释规则、错误码总表、通道事件）、桌面端栈规约 `{stack.specs}` §3；增量 D0（应用显示名）：`{ws.reports}/d0-device-console-applabel-2026-12-10.md` |
| 覆盖范围 | `apps/desktop/src/main/`（IPC handler、配置存储、MCP 注册器、通道服务端、设置持久化）、`apps/desktop/src/preload/`（唯一桥）；渲染层只经 `src/renderer/src/api/` 调用桥 |
| 功能类型 | 工具类（执行型）；无权限矩阵、无数据库；分册的业务系统条目按「工具」形态等价映射或标注「不适用 + 原因」（附录A.2） |

## 1. 模块设计概述

### 1.1 业务背景及目标

- **解决的业务问题**：开发者需要一个窗口完成设备接入、截图触控、应用与文件操作、shell 与日志查看，并把 MCP 服务一键登记到 AI 编码工具。
- **服务的用户角色**：开发者（人，桌面客户端）。AI 编码代理不直接使用 IPC——它经 MCP 工具操作，并在客户端在线时把活动事件推到通道、由主进程广播到界面。
- **产生的业务价值**：渲染层没有 Node、不直接 spawn（EC-01 / EC-03），全部能力经 IPC 落到共享核心；实时数据（设备变化、日志流、命令输出、活动流水、传输进度）由主进程广播驱动而非轮询。

### 1.2 边界说明

| 做什么（本文档定义） | 不做什么 |
|--------------------|---------|
| 每个 IPC 通道的用途、方向、请求载荷、响应 `{ok, data\|error}`、副作用与广播事件 | 不定义页面布局、组件、路由（D4） |
| 广播事件通道（主进程 → 渲染层）的载荷与节流规则 | 不定义核心能力签名（见 `device-console-mcp.md` 4.4.2） |
| 桌面端承载的三个聚合根（客户端设置、已配对设备、MCP 注册）的字段、不变量与持久化文件布局（v1.2：原 连接档案 / 配对记录 合并为 已配对设备） | 不定义 MCP 工具与通道帧（见 `device-console-mcp.md` 4.4.3 / 4.4.4） |
| MCP 注册器（工具适配器、备份 / 只增改 / 校验 / 回滚、TOML 子集解析器）与通道服务端的行为契约 | 不定义安装包目录结构（打包阶段决定） |
| 唯一桥 `window.adbdeck` 的形状 | 不定义 Pinia store 结构（F 阶段） |

### 1.3 设计决策

| # | 决策点 | 选择 | 理由 |
|---|--------|------|------|
| I-01 | 桥的形状 | preload 只暴露一个对象 `window.adbdeck = { invoke(channel, payload?), on(channel, handler) }`；渲染层统一经 `src/renderer/src/api/` 包装 | EC-01 / EW-05：contextIsolation、sandbox 下渲染层无 Node，`window.<bridge>` 不在组件里直写 |
| I-02 | 通道命名 | 请求 `ipc:<资源>.<动作>`；广播 `ipc:event.<名字>` | 与 G1-08 三段式逐段对应（ipc = 领域）；与选择服务池已登记的 `ipc:devices.list` / `ipc:apps.list` / `ipc:files.list` 一致 |
| I-03 | 响应包装 | 统一 `{ ok: true, data, warning? }` / `{ ok: false, error: { code, message, details? } }` | EC-02；`CoreError` 原样映射为 `error`，code 取自 `device-console-mcp.md` 3.4.2 |
| I-04 | 长驻数据 | 设备变化、日志行、命令输出、传输进度、活动事件全部以广播事件推送；渲染层订阅而非轮询 | 栈规约 §4「实时数据经主进程事件广播驱动」 |
| I-05 | 字节传递 | 截图 PNG 以 `Uint8Array` 经 IPC 结构化克隆传递；渲染层转 Blob URL 显示 | 避免在 IPC 中传 base64 字符串（体积 +33%） |
| I-06 | 主进程服务的职责 | 配置存储、注册器、通道服务端、设备跟踪都在主进程；核心实例在主进程创建（source=client） | 渲染层无文件系统与进程能力；MC/EC 规则 |
| I-07 | 核心实例生命周期 | 应用启动时 `core.instance.create({ adbPath: 设置.adbPath })`；adb 路径变更时主进程先结束全部会话（日志会话 endReason=replaced、运行中命令 cancelled）再以新路径重建并自动恢复设备跟踪 | 核心没有热切换 adb 路径的能力；重建是最简单且可测的方案 |
| I-08 | 当前设备 | 界面选中态在渲染层；只把「记忆值」经 `ipc:devices.select` 持久化到设置 lastSerial | 当前设备是过程数据（P3），不是领域对象 |
| I-09 | 命令历史 | 渲染层按设备保存会话内历史（来自 `ipc:event.command` 与 invoke 结果）；不设 IPC 通道 | 历史是命令记录的视图（P2），重跑 = 再次 `ipc:shell.run` |
| I-10 | 活动流水 / 截图墙 | 渲染层订阅 `ipc:event.activity` 自行累积（环形缓冲）；不设查询通道 | 只读视图、会话内内存态（PRD 4.3.4 / 4.3.5） |
| I-11 | Codex TOML | 仓内零依赖 **TOML 子集解析器**（只用于校验与定位）+ 文本块定点编辑 | 依赖树无 TOML 库；新增运行时依赖须先落 ADR（P-10）；定点编辑保留用户注释与格式（P-04「只增改本服务条目」） |
| I-12 | 通道服务端 | `ws` 的 WebSocketServer 绑定 `127.0.0.1` 随机端口；token 随机；发现文件 `hub.json` | `ws` 已在 `apps/desktop` 锁定；P-09 / EC-04 |
| I-13 | 混合模式声明 | **不适用** | 工具型产品：配置类对象由本模块独管，无自管 / 托管之分 |
| I-14 | 已配对设备的存储 | 单文件 `paired-devices.json`；`ipc:pairedDevices.save` 是 upsert——无 id 且已有同 host:port 的记录时更新该条，否则新建；别名不要求唯一；只存连接地址，配对端口与凭据永不写入；旧 `profiles.json` / `pairings.json` 停止读取、不迁移 | v1.2：配对记录记的是一次性的配对端口、对重连无用；连接档案要额外勾选才生成。合并后配对并连接成功即可自动保存（PRD D2-15）。产品未发布、无存量用户，不值得写迁移 |
| I-15 | 无线服务发现的 IPC 形态 | 长驻 invoke `ipc:wireless.discover`（最长 120 s）+ 独立取消通道 `ipc:wireless.discoverCancel({ id })`；进度经 `ipc:event.pairing` 广播 | Electron invoke 没有内建取消；二维码等待扫码需要「可取消的长等待」。发现失败不 reject（MCP 文档 D-12），渲染层据 `unavailable` / 空结果回退手填 |
| I-16 | 二维码材料在主进程生成 | `ipc:pair.prepare` 返回 `{ name（电脑主机名）, password（6 位随机数字）, uri }`；渲染层只把 `uri` 渲染成二维码 | 主机名只有主进程能取；密码与名称只在一处生成，不落盘、不记日志；渲染层无 Node（EC-01） |
| I-17 | 配对流程的编排位置 | 流程编排在渲染层（向导 store）逐步调用原子通道，主进程不设「一键配对」组合通道 | 与 v1.0 一致：每一步可独立测试、错误可定位到具体步骤；主进程通道保持单一职责 |

### 1.4 领域对象总览

| 对象 | 角色 | 所属聚合根 | 承载 | 本文章节 |
|------|------|-----------|------|---------|
| 客户端设置 | 聚合根 | — | 桌面端 | 4.1.1 |
| 已配对设备 | 聚合根 | — | 桌面端 | 4.1.2 |
| MCP 注册 | 聚合根 | — | 桌面端 | 4.1.3 / 4.2 / 4.3 |
| 设备及其隶属对象、配对流程、mDNS 服务条目、活动事件 | 聚合根 / 实体 / 值对象 / 子流程 | 设备 | 核心（经 IPC 调用） | `device-console-mcp.md` 第 4 章 |

### 1.5 上下文映射

| 当前上下文 | 对方上下文 | 关系 | 映射模式 | 说明（业务语言） |
|-----------|-----------|------|---------|-----------------|
| 客户端配置 | 设备控制台 | 提供 adb 路径；已配对设备触发连接并接收上次连接时间，刷新端口时读无线服务发现结果 | 开放主机服务 | 配置经接口读写，不直接被设备控制台触碰 |
| MCP 接入 | AI 工具配置文件（外部） | 读 / 写 | 防腐层 | 每家工具一套表达；注册对象不含工具专有内容 |
| 活动追溯 | 设备控制台 / MCP 服务 | 接收事件 | 发布语言 | 事件只带编号与摘要 |
| 桌面端界面 | 设备控制台 | 调用 | 开放主机服务 | 界面是核心的调用方之一，不自带 adb 实现 |

技术实现见 4.5。

## 2. 跨聚合根设计

### 2.1 聚合根关系图

```
客户端设置（单例）──adbPath──▶ 设备控制台（核心实例的执行器路径）
客户端设置.lastSerial ──弱引用──▶ 设备
已配对设备 ──连接已配对设备──▶ 设备控制台.core.devices.connect ──产出──▶ 设备
已配对设备 ──刷新端口──▶ 设备控制台.core.wireless.discover ──读──▶ mDNS 服务条目
配对流程 ──配对并连接成功（界面编排）──▶ ipc:pairedDevices.save（自动写入连接地址，不记配对端口）
MCP 注册 ──独立；不被引用；写入对象是外部配置文件
活动事件 ◀── 通道服务端把 hub 帧转交主进程总线（ ipc:event.activity ）
```

### 2.2 跨聚合根不变量

| # | 不变量 | 保证方式 |
|---|--------|---------|
| INV-08 | MCP 注册只在「配置中存在本服务条目且 command / args 与当前安装一致」时为 registered；不一致为 stale；无条目或文件不存在为 missing | `ipc:mcp.status` 的比对规则（4.1.3） |
| INV-09 | 注册器写入后文件必可被同一解析器解析，否则回滚到备份；写入前必有备份（文件原已存在时） | 4.3 注册子流程步骤 |
| INV-10 | 配置文件写入原子（临时文件 + 重命名）；损坏文件先改名为 `.corrupt-<时间戳>` 再以默认值重建 | 配置存储（3.4.3） |
| INV-11 | 通道只绑定回环地址；token 每次启动随机；校验失败立即关闭 | 通道服务端（3.4.5） |
| INV-12 | 渲染层永远拿不到 token 与文件系统句柄；`ipc:hub.status` 不返回 token | I-01 / 3.4.5 |
| INV-13 | 已配对设备只存连接地址：`paired-devices.json` 中不得出现配对端口、配对码或二维码密码；同一 host:port 至多一条 | `ipc:pairedDevices.save` 的 upsert 规则（I-14）；配对端口只在 `ipc:pair.start` 的单次调用载荷中存在 |
| INV-14 | 无线服务发现的任何环境问题都不使 IPC 调用失败：至多返回 `unavailable: true` 或空列表 | `ipc:wireless.discover` 的错误映射（MCP 文档 D-12） |

### 2.3 跨聚合根编排

| # | 编排 | 触发 | 步骤 | 失败处理 |
|---|------|------|------|---------|
| O-5 | 一键注册 | `ipc:mcp.register` | 对每个勾选工具：解析 Node → 定位配置 → 读取解析 → 备份 → 增改条目 → 校验 → 原子写入 → 复读校验 → 记录备份路径 | 任一步失败 → 回滚 → 该工具 failed + code；其他工具不受影响 |
| O-6 | 连接已配对设备 | `ipc:pairedDevices.connect` | 读取记录 → 若 host:port 已是 state=device 的设备则直接返回（不发 adb）→ 否则 `core.devices.connect` → 成功更新 lastConnectedAt | 连接失败 → CFG 侧不更新；错误码透传 |
| O-6a | 刷新端口 | `ipc:pairedDevices.refreshPort` | 读取记录 → `core.wireless.discover({ services: ['connect'], timeoutMs: 5000 })` → 取 host 与记录相同的首个服务 → 回写 port | 发现不到 / 不可用 → `updated: false`，不报错；回写失败 → CFG_WRITE_FAILED |
| O-6b | 二维码配对（渲染层编排） | 向导依次调用 `ipc:pair.prepare` → `ipc:wireless.discover({ id, services: ['pairing'], mode: 'first', timeoutMs: 120000 })` → `ipc:pair.start`（以发现的地址 + 密码）→ `ipc:wireless.discover({ services: ['connect'] })` → `ipc:devices.connect` → `ipc:pairedDevices.save` | 等待超时 / 取消 → 回到向导起点并提示；其余同 O-1（MCP 文档） |
| O-7 | 环境变化恢复 | `ipc:env.setAdbPath` 或启动 | 结束会话 → 以新 adbPath 重建核心 → 环境探测 → 启动设备跟踪 → 广播 `ipc:event.env` | 探测失败 → 广播 env(ok=false)，界面引导到设置页 |
| O-8 | 设备丢失清理 | `core.devices.track` removed / changed | 由核心内部完成（见 MCP 文档 O-2）；主进程只转发事件 | — |

## 3. 应用/基础设施层设计

### 3.1 接口规范

#### 3.1.1 命名与三段式映射（G1-08）

| 接口族 | 格式 | 示例 |
|-------|------|------|
| 请求通道 | `ipc:<资源>.<动作>` | `ipc:devices.list`、`ipc:screen.capture` |
| 广播通道 | `ipc:event.<名字>` | `ipc:event.activity`、`ipc:event.logcat` |
| 唯一桥 | `window.adbdeck.invoke(channel, payload?)` / `window.adbdeck.on(channel, handler) → off` | — |

#### 3.1.2 调用形态与响应包装（GL-010 / GL-011 的工具形态映射）

| 方向 | 机制 | 成功 | 失败 |
|------|------|------|------|
| renderer → main | `ipcRenderer.invoke(channel, payload)` ↔ `ipcMain.handle(channel, handler)` | `{ ok: true, data: T, warning?: { code, message } }` | `{ ok: false, error: { code, message, details? } }` |
| main → renderer | `webContents.send(channel, payload)` ↔ preload `ipcRenderer.on` 包装为 `adbdeck.on` | 事件对象（4.4.3） | — |

- `error.code` 取自 `device-console-mcp.md` 3.4.2（本文新增 `SYS_WRITE_FAILED` 已并入该表）；核心 `CoreError` 原样映射，主进程自身错误（配置 / 注册 / 文件）用同一表的 CFG_* / MCP_* / SYS_* 码
- `warning` 只在「已自动修复但需告知」时出现（如配置文件损坏后重建：`CFG_STORE_CORRUPT`）
- 「HTTP 方法统一 POST」「统一 `Result<T>`」映射为：invoke 单一调用形态 + `{ok, data|error}`（EC-02）

#### 3.1.3 规则声明

| 规则 | 内容 |
|------|------|
| 用户类型标注 | 4.4.1 清单「角色」列：全部为开发者（经桌面端） |
| operList 规则 | **不适用**：无状态 + 权限驱动的按钮列表；界面据设备 state 禁用操作（PRD 4.1.5） |
| 权限守卫规则 | **不适用**（3.3） |
| 广播节流 | 日志：每 100 ms 或 50 行一批；命令输出：每 50 ms 合并；传输进度：每 200 ms；活动事件：不节流（低频） |
| 序列化 | `Uint8Array` 原样传递（结构化克隆）；其余为 JSON 可序列化值 |
| 通道订阅 | 渲染层在组件挂载时 `on`、卸载时 `off`；主进程按订阅者数启停长驻源（日志会话由显式 start / stop 控制） |

### 3.2 依赖与约束

**依赖方**

| 依赖方 | 被依赖方 | 依赖内容 | 约束 |
|-------|---------|---------|------|
| renderer（Vue） | preload 桥 | invoke / on | 不直写 `window.adbdeck`（EW-05）；无 Node（EC-01） |
| main/ipc | `@adbdeck/core` | 全部 `core.*`、类型、错误码 | 只做解析载荷 → 调核心 → 归一错误（EC-02）；不 spawn（EC-03） |
| main/services/config-store | 核心平台抽象 | 用户目录定位 | 读写只在主进程 |
| main/services/registrar | 核心平台抽象 | 用户目录定位 | 文件系统 + 仓内 TOML 子集解析器；不 spawn |
| main/services/hub-server | `ws` 8 | WebSocketServer | 只绑定 127.0.0.1；token 校验（EC-04） |
| main | `electron` | app / dialog / clipboard / webContents | — |

**约束落点**

| 规则 | 落点 |
|------|------|
| EC-01 安全基线 | I-01；渲染层无 `require` / `process` |
| EC-02 IPC 契约统一 | 3.1.2；4.4.2 全部通道 |
| EC-03 单一核心 | main 不 spawn；能力只经核心 |
| EC-04 本地通道安全 | 3.4.5；测试用例「错误 token 被拒绝」 |
| EC-05 测试隔离 | 配置存储 / 注册器 / 通道服务端均注入 fs 与端口 0；不写真实用户目录 |
| EC-06 活动流水可见 | hub 帧 → 主进程总线 → `ipc:event.activity` → 渲染层 store |
| P-04 配置写入先备份 | 4.3 |
| P-09 本地通道安全 | 3.4.5 |

### 3.3 权限模型

**角色定义**：开发者（人，桌面端）；AI 编码代理（只经 MCP 工具，不进入 IPC）；adb（外部系统）。

**操作权限矩阵**：**不适用**——单机单用户工具，无登录与授权。等价物：渲染层可达的能力集合 = 本文 4.4.1 的 49 个请求通道；代理可达的能力集合 = MCP 文档的 23 个工具。**数据权限规则**：不适用（无租户 / 组织隔离）。**权限拒绝错误码**：不适用。

### 3.4 公共规范

#### 3.4.1 枚举引用清单

全部引用 `{conv.enum_pool}` 与 `{conv.common_enums}`，清单、来源与章节见 `device-console-mcp.md` 3.4.1；本文直接使用的有：`ai_tool`、`registration_status`、`connection_mode`、`pairing_status`、`pairing_method`、`mdns_service_type`、`device_state`、`device_change_kind`、`app_scope`、`app_action`、`connection_action`、`transfer_direction`、`transfer_status`、`logcat_end_reason`、`log_level`、`android_keycode`、`locale`、`config_format`、`output_stream`、`hub_close_code`、`platform`。

#### 3.4.2 错误码

全局唯一表见 `device-console-mcp.md` 3.4.2（73 个码位，其中 2 个 v1.2 起退役）。IPC 侧特有（抛出层 desktop）：SCR_SAVE_FAILED、CFG_STORE_CORRUPT、CFG_WRITE_FAILED、CFG_PROFILE_VALIDATE_FAILED、CFG_PROFILE_NOT_FOUND（v1.2 起语义为已配对设备记录）、MCP_CONFIG_UNREADABLE、MCP_CONFIG_INVALID、MCP_CONFIG_UNSUPPORTED、MCP_NODE_NOT_FOUND、MCP_BACKUP_FAILED、MCP_WRITE_FAILED、MCP_VALIDATION_FAILED、MCP_TOOL_UNKNOWN、HUB_TOKEN_REJECTED、HUB_FRAME_INVALID、SYS_WRITE_FAILED；其余由核心抛出并经 IPC 原样透传。**已退役不再抛出**：CFG_PROFILE_ALIAS_DUPLICATE（别名不唯一）、CFG_PAIRING_NOT_FOUND（配对记录并入已配对设备）。

#### 3.4.3 配置项与持久化文件布局

| 文件（用户目录 `{slots.config_dir_win}` / `{slots.config_dir_posix}`） | 内容 | 写入者 | 说明 |
|------|------|-------|------|
| settings.json | `ClientConfig` | 配置存储 | 单例；原子写 |
| paired-devices.json | `PairedDevice[]` | 配置存储 | 原子写；只存连接地址，不含配对端口、配对码、二维码密码（INV-13）；v1.2 起取代 profiles.json / pairings.json（旧文件不再读取、不迁移） |
| hub.json | `{ protocol: 1, port, token, pid, startedAt }` | 通道服务端 | 启动写、退出删；仅用户可读 |
| `<文件>.corrupt-<yyyyMMddHHmmss>` | 损坏配置的副本 | 配置存储 | 解析失败时改名保存 |
| `<AI 工具配置>.bak-<yyyyMMddHHmmss>` | 注册前的配置备份 | 注册器 | 位于原文件旁；不自动清理 |

| 常量 | 值 |
|------|----|
| 配置文件编码 | UTF-8，JSON 缩进 2 空格，末尾换行 |
| 已配对设备上限 | 别名 ≤ 32 字符（可空）；记录数量 ≤ 200（达到上限后再新建 → CFG_PROFILE_VALIDATE_FAILED） |
| 无线服务发现窗口 | 默认 5 000 ms，范围 1–120 000 ms；二维码等待扫码固定 120 000 ms |
| 二维码材料 | 名称 = 电脑主机名的 ASCII 安全形式（字母 / 数字 / `-` / `.`，≤ 32 字符，不含任何字母 / 数字时取 `adbdeck`——为空，或纯中文主机名得到的一串 `-`；渲染层改名时同样只允许这些字符）；密码 = 6 位随机数字；`uri = WIFI:T:ADB;S:<名称>;P:<密码>;;` |
| 备份文件名时间戳 | 本地时间 `yyyyMMddHHmmss` |
| 通道 token | 32 字节随机，base64url；端口 0（系统分配）或设置 hubPort |

#### 3.4.4 MCP 注册器契约

**工具适配器**（实现前按各家官方文档复核路径与格式，A-5）：

| 工具（`ai_tool`） | 配置路径（~ = 用户目录，经核心平台抽象解析） | 格式（`config_format`） | 条目位置 | 写入字段 |
|------|------|------|---------|---------|
| zcode | `~/.zcode/cli/config.json` | json | `mcp.servers.<{slots.mcp_server_name}>` | `command`、`args`（只写这两个键；不写 cwd / env / timeoutMs / enabled / type） |
| cursor | `~/.cursor/mcp.json` | json | `mcpServers.<{slots.mcp_server_name}>` | `command`、`args` |
| codex | `~/.codex/config.toml` | toml | `[mcp_servers.<{slots.mcp_server_name}>]` | `command = "…"`、`args = […]` |

**条目内容**：`command` = 系统 Node 可执行文件绝对路径（在 PATH 各目录中按名查找 `node.exe` / `node`，不 spawn）；`args` = `[ <mcp.js 绝对路径> ]`，mcp.js = `{slots.mcp_bin}` 按当前安装位置解析（开发态为仓根相对路径；打包态为应用资源目录下的 mcp 子目录）。不展开 `${…}` 模板。

**TOML 子集解析器**（仓内实现，零依赖）：

| 项 | 规定 |
|----|------|
| 支持语法 | 注释（`#` 至行尾）；裸键与引号键；基本字符串 `"…"`（含转义）、字面字符串 `'…'`、多行字符串 `"""…"""` / `'''…'''`；整数、浮点、布尔；数组；行内表 `{ … }`；表头 `[a.b."c"]` 与表数组 `[[a.b]]` |
| 不支持（→ `MCP_CONFIG_UNSUPPORTED`，拒绝写入） | 日期 / 时间类型、.inf / .nan 之外的特殊浮点、其他扩展 |
| 用途 | ① 注册前校验原文件可解析 ② 写入后校验新文本可解析 ③ 定位本服务表（表头行正则 `^\s*\[\s*mcp_servers\.("?<{slots.mcp_server_name}"?)\s*\]\s*(#.*)?$`，块延伸到下一个表头行之前；含子表 `[mcp_servers.<name>.env]` 一并替换） |
| 编辑策略 | 定点文本编辑：存在则替换本服务表块；不存在则在文件末尾追加（空行分隔）；其他字节不动（保留注释与格式） |
| 生成规则 | `command = "<escaped>"`、`args = ["<escaped>"]`；字符串按 TOML 基本字符串转义 |

**JSON 适配器**：`JSON.parse` / `JSON.stringify(…, null, 2)`；只增改 `servers` / `mcpServers` 下本服务条目；其他键原样保留（对象键顺序保持）。

#### 3.4.5 通道服务端契约

| 项 | 规定 |
|----|------|
| 监听 | `ws` `WebSocketServer({ host: '127.0.0.1', port })`；只接受回环连接 |
| 鉴权 | URL 查询参数 `token`；与本次启动生成的 token 做恒定时间比较；失败 → 关闭码 4001（`hub_close_code`） |
| 握手 | 连接后 5 s 内须收到 `hub.hello`，否则关闭 4002；成功回 `hub.welcome` |
| 帧 | 文本帧 JSON `{ v: 1, type, sentAt, … }`；`v ≠ 1` / 无法解析 / > 8 MB → 关闭 4003；`hub.event.<type>` 转交主进程事件总线并广播 `ipc:event.activity` |
| 发现文件 | 启动时写 `hub.json`；退出时删除；端口 / token 变化即重写 |
| 事件 | 连接数变化广播 `ipc:event.hub` `{ port, connections, status }` |
| 退出 | 关闭全部连接、关闭服务端、删除发现文件；渲染层无感知 |

## 4. 聚合根详细设计

### 4.1 领域模型

管理模式声明、表结构组合、标准字段（审计 / 乐观锁 / 软删除 / code / number / manage_mode）：均**不适用**（无数据库；配置以 JSON 文件持久化，id 为 `<前缀>_<uuid>`）。

#### 4.1.1 聚合根：客户端设置（单例）

| 接口 | 字段 | 类型 | 枚举来源 | 说明 |
|------|------|------|---------|------|
| `ClientConfig` | adbPath | string \| null | — | 空 = 自动探测 |
| | locale | `locale` 的 code | 公共枚举 | v1 固定 zh-CN |
| | lastSerial | string \| null | — | 弱引用设备（INV-04） |
| | hubPort | number \| null | — | null = 每次随机；可固定 |
| | rememberLastDevice | boolean | — | 默认 true |

不变量：单例；写入原子（INV-10）；字段变更即时生效（adbPath 触发 O-7）。

#### 4.1.2 聚合根：已配对设备

v1.2 合并原「连接档案」与「配对记录」；`port` 固定表示**连接端口**。

| 接口 | 字段 | 类型 | 枚举来源 | 说明 |
|------|------|------|---------|------|
| `PairedDevice` | id | string | — | `prd_` 前缀 |
| | alias | string \| null | — | ≤ 32，可空；**不要求唯一**（自动保存时同型号设备会撞名）；空则界面显示设备型号或 host:port |
| | host / port | string / number | — | IPv4 或主机名；port 为连接端口，1–65535 |
| | connectionMode | `connection_mode` 的 code | 枚举池 | 只允许 wireless_pairing / wireless_tcpip |
| | pairedAt | string \| null | — | 配对成功时间（wireless_tcpip 记录为 null） |
| | lastConnectedAt | string \| null | — | 连接已配对设备成功时更新 |
| `PairedDeviceView` | `PairedDevice` + online | boolean | — | 响应视图：host:port 等于某 state=device 的 tcp 设备的 serial → true；实时计算、不存储（ADR-003） |

不变量：只存连接地址，配对端口 / 配对码 / 二维码密码永不写入（INV-13）；同一 host:port 至多一条；删除不级联设备、不取消设备侧配对（ADR-006）；与客户端设置互不隶属。

#### 4.1.3 聚合根：MCP 注册

| 接口 | 字段 | 类型 | 枚举来源 | 说明 |
|------|------|------|---------|------|
| `McpRegistration` | tool | `ai_tool` 的 code | 枚举池 | |
| | configPath | string | — | 解析后的绝对路径 |
| | exists | boolean | — | 配置文件是否存在 |
| | command / args | string \| null / string[] \| null | — | 当前文件中的本服务条目 |
| | expectedCommand / expectedArgs | string / string[] | — | 当前安装应有的条目 |
| | status | `registration_status` 的 code | 枚举池 | |
| | backupPath / backupAt | string \| null / string \| null | — | 最近一次成功写入的备份 |
| | registeredAt | string \| null | — | 最近一次成功写入时间 |
| | error | `{ code, message } \| null` | — | failed 时的原因 |

比对规则（INV-08）：文件不存在或无条目 → missing；有条目且 command / args 与 expected 相同 → registered，否则 stale；不可读 / 不可解析 → failed（MCP_CONFIG_UNREADABLE / MCP_CONFIG_INVALID / MCP_CONFIG_UNSUPPORTED）。状态每次 `ipc:mcp.status` 重新检测，不持久化。

### 4.2 状态模型

#### 4.2.1 MCP 注册（`registration_status`）

| 状态 | 进入条件 | 触发方 |
|------|---------|-------|
| missing | 文件不存在或无本服务条目 | 注册器检测 |
| registered | 条目存在且与当前安装一致 | 注册器检测 / 一键注册成功 |
| stale | 条目存在但与当前安装不一致 | 注册器检测（升级 / 换目录后） |
| failed | 不可读 / 不可解析 / 写入失败已回滚 | 注册器检测 / 一键注册失败 |

| 流转 | 触发 |
|------|------|
| missing → registered | `ipc:mcp.register` 成功 |
| registered → stale | 本服务安装路径变化后再次检测 |
| stale → registered | `ipc:mcp.register` 成功 |
| 任意 → failed | 检测或写入失败 |
| failed → missing / registered / stale | 修复后再次检测 |

驳回 / 撤回 / 状态历史：不适用（不持久化状态）。

### 4.3 子流程设计

**子流程清单**

| 子流程 | 触发条件 | 所属 | 内部接口 |
|--------|---------|------|---------|
| 注册写入 | `ipc:mcp.register` 勾选某工具 | MCP 接入域 | 注册器内部步骤（无对外隐藏接口） |

**I/O 契约**

| 子流程 | 输入 | 输出 | 输出写入 |
|--------|------|------|---------|
| 注册写入 | tool、expected 条目（command / args） | `{ tool, status, configPath, backupPath?, backupAt?, error? }` | 外部配置文件（本服务条目）；MCP 注册对象（内存，供界面刷新） |

**内部状态模型**：步骤态 resolve → locate → read → parse → backup → upsert → validate → write → revalidate → done；任一步失败 → rollback → failed（INV-09）。**内部领域模型**：无需展开（单次文件编辑）。

### 4.4 接口设计

#### 4.4.1 接口清单

三层分类映射：IPC 通道 = **管理接口**（桌面端）；核心能力 = 服务接口（MCP 文档 4.4.2）；动作接口 / 工作流回调：不适用。

| # | 能力（AA 编码） | 通道 | core / 主进程服务 | 角色 |
|---|----------------|------|-----------------|------|
| 1 | 环境检测（D-01-01） | `ipc:env.detect` | core.env.detect | 开发者 |
| 2 | adb 路径设置（D-01-02） | `ipc:env.setAdbPath` | 配置存储 + O-7 | 开发者 |
| 3 | 客户端设置（D-03） | `ipc:settings.get` / `ipc:settings.update` | 配置存储 | 开发者 |
| 4 | 关于 | `ipc:app.info` | 主进程 | 开发者 |
| 5 | 设备列表（C-01-01） | `ipc:devices.list` | core.devices.list | 开发者 |
| 6 | 设备详情（C-01-04） | `ipc:devices.detail` | core.devices.detail | 开发者 |
| 7 | 当前设备切换（C-01-03） | `ipc:devices.select` | 配置存储 | 开发者 |
| 8 | 设备状态跟踪（C-01-02） | 广播 `ipc:event.devices` | core.devices.track | 开发者 |
| 9 | 无线连接 / 配对后连接 / 连接已配对设备（C-03-02 / C-02-02 / D-02-02） | `ipc:devices.connect` / `ipc:pairedDevices.connect` | core.devices.connect | 开发者 |
| 10 | 断开 / 切回 USB（C-03-03） | `ipc:devices.disconnect` / `ipc:devices.usb` | core.devices.disconnect / usb | 开发者 |
| 11 | 切换到 TCP 端口（C-03-01） | `ipc:devices.tcpip` | core.devices.tcpip | 开发者 |
| 12 | 无线调试配对（C-02-01；配对码 / 二维码共用 `pair.start`） | `ipc:pair.start` / `ipc:pair.prepare` | core.pair.start / 主进程生成二维码材料 | 开发者 |
| 13 | 无线服务发现（C-02-03，v1.2 新增） | `ipc:wireless.discover` / `ipc:wireless.discoverCancel` | core.wireless.discover | 开发者 |
| 14 | 已配对设备 / 刷新端口（D-02-01 / D-02-02，v1.2 合并原 #13 配对记录与 #14 连接档案） | `ipc:pairedDevices.list` / `save` / `delete` / `refreshPort` / `connect` | 配置存储 + core.wireless.discover + core.devices.connect | 开发者 |
| 15 | 截图 / 保存截图（C-04-01） | `ipc:screen.capture` / `ipc:screen.save` | core.screen.capture / 主进程写文件 | 开发者 |
| 16 | 点按 / 滑动 / 输入文字 / 按键（C-04-02 / C-04-03） | `ipc:input.tap` / `swipe` / `text` / `key` | core.input.* | 开发者 |
| 17 | 应用列表 / 安装 / 卸载 / 启动 / 停止 / 显示名（C-05-01 / C-05-02 / C-05-03） | `ipc:apps.list` / `install` / `uninstall` / `start` / `stop` / `label` | core.apps.* | 开发者 |
| 18 | 文件浏览 / 推送 / 拉取（C-06-01 / C-06-02 / C-06-03） | `ipc:files.list` / `push` / `pull` | core.files.* | 开发者 |
| 19 | 命令执行 / 命令历史（C-07-01 / C-07-02） | `ipc:shell.run` / `ipc:shell.cancel` + 广播 `ipc:event.command`（命令历史为渲染层对该事件的会话内视图，I-09） | core.shell.run / cancel | 开发者 |
| 20 | 实时日志 / 日志过滤（C-08-01 / C-08-02） | `ipc:logcat.start` / `updateFilters` / `stop` + 广播 `ipc:event.logcat` | core.logcat.* | 开发者 |
| 21 | 注册状态 / 一键注册 / 片段导出（S-01-01 / S-01-02 / S-01-03） | `ipc:mcp.status` / `register` / `export` | 注册器 | 开发者 |
| 22 | 同步通道状态 | `ipc:hub.status` + 广播 `ipc:event.hub` | 通道服务端 | 开发者 |
| 23 | 活动流水 / 截图墙（S-02-01 / S-02-02） | 广播 `ipc:event.activity` | 主进程总线 ← 核心事件 + hub 帧 | 开发者 |
| 24 | 本地文件选择 / 保存 / 复制 | `ipc:dialog.openFile` / `openDirectory` / `saveFile`、`ipc:clipboard.write` | Electron dialog / clipboard | 开发者 |

#### 4.4.2 请求通道契约（ipc:*）

通用约定：方向均为 renderer → main（invoke）；响应成功 `{ ok: true, data }`，失败 `{ ok: false, error }`（3.1.2）；「错误」只列特有码，核心能力的设备通用错误（DEV_STATE_* / DEV_SERIAL_NOT_FOUND / ADB_ENV_* / SYS_*）透传；类型名见 `device-console-mcp.md` 4.1 与本文 4.1。

**环境与设置**

##### ipc:env.detect
- **用途**：环境检测（对象：客户端设置 adbPath）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: AdbEnv`。
- **副作用**：`core.env.detect`；不广播（启动时另发一次 `ipc:event.env`）。
- **错误**：不失败（不可用以 `ok=false + error` 表达在 AdbEnv 内）。

##### ipc:env.setAdbPath
- **用途**：adb 路径设置。
- **方向**：renderer → main（invoke）
- **请求载荷**：adbPath: string \| null（null = 恢复自动探测）。
- **响应**：`data: { env: AdbEnv }`。
- **副作用**：写 settings.adbPath → O-7 重建核心 → `core.env.detect` → 广播 `ipc:event.env`。
- **错误**：CFG_WRITE_FAILED；SYS_ARG_INVALID（路径不存在或不是文件：不保存）。

##### ipc:settings.get
- **用途**：读取客户端设置。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: ClientConfig`；`warning?: CFG_STORE_CORRUPT`。
- **副作用**：读 settings.json；无广播。

##### ipc:settings.update
- **用途**：更新客户端设置（patch 语义）。
- **方向**：renderer → main（invoke）
- **请求载荷**：patch: `{ locale?, lastSerial?, hubPort?, rememberLastDevice? }`（adbPath 经 `ipc:env.setAdbPath`）。
- **响应**：`data: ClientConfig`。
- **副作用**：原子写；hubPort 变化在下次启动生效。
- **错误**：SYS_ARG_INVALID（字段值非法）；CFG_WRITE_FAILED。

##### ipc:app.info
- **用途**：关于与版本。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: { version, coreVersion, nodeVersion, electron, platform: platform code }`。
- **副作用**：无。

**设备**

##### ipc:devices.list
- **用途**：设备列表（选择服务池 `device.select`）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: Device[]`；adb 经 mDNS 自动连上的传输可带 `address`（解析到的 ip:port，可能只有主机），界面以它代替 serial 展示、操作仍用 serial；同一台设备只出一条（并入口径与地址补全见 MCP 契约 v1.10 的 4.1.1 与 4.4.2 core.devices.list）。
- **副作用**：`core.devices.list`；不广播。
- **错误**：DEV_LIST_TIMEOUT；ADB_ENV_*。

##### ipc:devices.detail
- **用途**：设备详情。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string。
- **响应**：`data: DeviceDetail`；`properties` 每项为 `{ key, value, label?, group }`（v1.4 起随核心的属性注释规则扩展：常见属性带中文名 `label` 并排在最前，每项带分组 `group`，枚举池 `property_group`；清单与规则见 MCP 契约 3.4.4）。通道名、请求载荷与既有字段不变。
- **副作用**：`core.devices.detail`。
- **错误**：DEV_PROPS_TIMEOUT；设备通用错误。

##### ipc:devices.select
- **用途**：把界面选中的设备记忆为上次设备。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string \| null（null = 清除）。
- **响应**：`data: { serial: string \| null }`。
- **副作用**：rememberLastDevice=true 时写 settings.lastSerial；无广播。
- **错误**：CFG_WRITE_FAILED。

##### ipc:devices.connect
- **用途**：无线连接 / 配对后连接（配对流程第二步；TCP 端口向导第二步与「已知地址直连」也用本通道）。
- **方向**：renderer → main（invoke）
- **请求载荷**：host: string；port: number。
- **响应**：`data: ConnectResult`。
- **副作用**：`core.devices.connect`；广播 `ipc:event.pairing`（connecting，失败时 failed；连接成功不发终态事件——`pairing_status` 没有 `device` 码位，`device` 是流程终点，调用方以 invoke 的返回推进）与活动事件。
- **错误**：DEV_CONNECT_*；SYS_ARG_INVALID。

##### ipc:devices.disconnect
- **用途**：断开无线设备。
- **方向**：renderer → main（invoke）
- **请求载荷**：`{ host?, port?, all? }`。
- **响应**：`data: DisconnectResult`。
- **副作用**：`core.devices.disconnect`；活动事件 connection(disconnect)。
- **错误**：DEV_DISCONNECT_FAILED；SYS_ARG_INVALID。

##### ipc:devices.tcpip
- **用途**：切换到 TCP 端口。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；port?: number。
- **响应**：`data: TcpipResult`。
- **副作用**：`core.devices.tcpip`；活动事件 connection(tcpip)；设备列表随后经 `ipc:event.devices` 变化。
- **错误**：DEV_TCPIP_*。

##### ipc:devices.usb
- **用途**：切回 USB。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string。
- **响应**：`data: UsbSwitchResult`。
- **副作用**：`core.devices.usb`；活动事件 connection(usb)。
- **错误**：DEV_USB_SWITCH_FAILED。

##### ipc:pair.start
- **用途**：无线调试配对（配对码方式与二维码方式共用：二维码方式以发现的配对地址 + 二维码密码调用）。
- **方向**：renderer → main（invoke）
- **请求载荷**：host: string；port: number（配对端口）；code: string（6 位数字；配对码或二维码密码；只在本次调用内存中存在）。
- **响应**：`data: PairResult`。
- **副作用**：`core.pair.start`；广播 `ipc:event.pairing`（pairing → paired \| failed；不带 `method`——载荷里没有配对方式，主进程无从得知，界面上的方式标签由向导 store 提供）；活动事件 connection(pair)。
- **错误**：DEV_PAIR_*。

##### ipc:pair.prepare
- **用途**：二维码配对的准备材料（v1.2 新增，I-16）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: { name: string; password: string; uri: string }`——name = 电脑主机名经 ASCII 安全化（只保留字母 / 数字 / `-` / `.`，其余字符替换为 `-`；Windows 主机名常含中文，而 `WIFI:T:ADB` 的 `S:` 段不做转义，非 ASCII 可能让手机扫码后解析失败），≤ 32 字符，不含任何字母 / 数字时取 `'adbdeck'`；password = 6 位随机数字；`uri = WIFI:T:ADB;S:<name>;P:<password>;;`。
- **副作用**：无（不落盘、不记日志、不广播）。
- **错误**：无（主机名取不到或安全化后不含字母 / 数字时 name 取 `'adbdeck'`）。

##### ipc:wireless.discover
- **用途**：无线服务发现（C-02-03，v1.2 新增）：二维码配对时等待设备广播配对服务；配对后取连接端口；已配对设备刷新端口（后者经 `ipc:pairedDevices.refreshPort`）。
- **方向**：renderer → main（invoke，长驻调用，最长 120 s）
- **请求载荷**：id: string（调用方生成的本次发现标识，用于取消）；services?: `mdns_service_type` code 数组（默认 `['pairing', 'connect']`；空数组非法）；timeoutMs?: number（1–120 000，默认 5 000）；mode?: `'window'` \| `'first'`（默认 `window`）。
- **响应**：`data: DiscoverResult`（MCP 文档 4.4.2 `core.wireless.discover`）。
- **副作用**：`core.wireless.discover`；开始时广播一次 `ipc:event.pairing` 作进度（`services` 为 `['pairing']` 且 `mode = 'first'` → `state = 'waiting'`、`method = 'qr'`；否则 `state = 'discovering'`）；结束不广播终态，由调用方推进步骤；不产生活动事件；返回 / 取消后套接字已关闭。
- **错误**：SYS_ARG_INVALID。环境不可用**不报错**：`unavailable: true`（INV-14）。

##### ipc:wireless.discoverCancel
- **用途**：取消进行中的无线服务发现（关闭向导、用户点击取消）。
- **方向**：renderer → main（invoke）
- **请求载荷**：id: string。
- **响应**：`data: { cancelled: boolean }`（无匹配的进行中发现时 false，幂等）。
- **副作用**：使对应的 `ipc:wireless.discover` 以已发现的部分立即 resolve。
- **错误**：无。

##### ipc:pairedDevices.list
- **用途**：已配对设备列表（对象：已配对设备；侧栏常驻区）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: PairedDeviceView[]`（按 lastConnectedAt 倒序，null 在后）；`warning?: CFG_STORE_CORRUPT`。
- **副作用**：读 paired-devices.json；`online` 按 `core.devices.list()` 当前列表计算；不广播。
- **错误**：无（文件损坏 → warning + 空列表）。

##### ipc:pairedDevices.save
- **用途**：新建或编辑已配对设备；配对并连接成功后的自动保存也走本通道（upsert，I-14）。
- **方向**：renderer → main（invoke）
- **请求载荷**：id?: string；alias?: string（≤ 32，可空）；host: string；port: number（连接端口）；connectionMode: `connection_mode` code（只允许 wireless_pairing / wireless_tcpip）；pairedAt?: string。
- **响应**：`data: PairedDevice`。
- **副作用**：写 paired-devices.json（原子）；不广播（渲染层保存后重新 `list` 或就地更新）。
- **规则**：有 id → 更新该条（不存在 → CFG_PROFILE_NOT_FOUND）；无 id → 已有同 host:port 的记录则更新它，否则新建（`prd_` 前缀）；未传 pairedAt 时保留原值；编辑时把地址改成另一条记录的地址 → CFG_PROFILE_VALIDATE_FAILED（`details.reason = 'address_in_use'`）；记录数量达到上限 200 时再新建 → CFG_PROFILE_VALIDATE_FAILED。
- **错误**：CFG_PROFILE_VALIDATE_FAILED（host / port / connectionMode 取值非法、地址与另一条记录相同、达到数量上限；`details.field` 指出字段）；CFG_PROFILE_NOT_FOUND；CFG_WRITE_FAILED；SYS_ARG_INVALID（载荷缺字段或类型不对）。

##### ipc:pairedDevices.delete
- **用途**：删除一台已配对设备（不取消设备侧配对）。
- **方向**：renderer → main（invoke）
- **请求载荷**：id: string。
- **响应**：`data: void`。
- **副作用**：写 paired-devices.json；不广播。
- **错误**：CFG_WRITE_FAILED（已不存在时幂等成功不报错）。

##### ipc:pairedDevices.refreshPort
- **用途**：刷新连接端口——经无线服务发现查找该设备 IP 当前的连接服务并回写 port（PRD 4.1.13）。
- **方向**：renderer → main（invoke）
- **请求载荷**：id: string。
- **响应**：`data: { updated: boolean; port: number; device: PairedDeviceView; unavailable: boolean }`——发现到则 `updated: true` 并返回新端口；否则 `updated: false`、port 为原值。
- **副作用**：广播 `ipc:event.pairing`（`state = 'discovering'` 开始）；`core.wireless.discover({ services: ['connect'], timeoutMs: 5000 })`；取 host 与记录相同的首个服务 → 原子写回 port（新地址与另一条记录相同时合并为一条：保留被刷新的记录，别名空则沿用另一条，配对时间 / 上次连接时间取较晚者）；不产生活动事件。
- **错误**：CFG_PROFILE_NOT_FOUND；CFG_WRITE_FAILED（回写失败）。发现不到 / 不可用**不报错**。

##### ipc:pairedDevices.connect
- **用途**：连接已配对设备（一键连接）。
- **方向**：renderer → main（invoke）
- **请求载荷**：id: string。
- **响应**：`data: { result: ConnectResult; device: PairedDeviceView }`；设备已在线时 `result.state = 'device'` 且未发 adb 命令（渲染层据此直接切换为当前设备）。
- **副作用**：读记录 → 若 host:port 已是 state=device 的 tcp 设备则直接返回 → 否则 `core.devices.connect` → 成功更新 lastConnectedAt（写失败只记日志，不让这次连接表现为失败）；广播同 `ipc:devices.connect`（连接成功不发终态事件）。
- **错误**：CFG_PROFILE_NOT_FOUND；DEV_CONNECT_*。

**截图与输入**

##### ipc:screen.capture
- **用途**：截图（对象：截图）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string。
- **响应**：`data: Screenshot`（含 `png: Uint8Array`）。
- **副作用**：`core.screen.capture`；广播 `ipc:event.activity`（screenshot）。
- **错误**：SCR_CAPTURE_*；设备通用错误。

##### ipc:screen.save
- **用途**：把当前截图 / 截图墙中的一张保存到本地。
- **方向**：renderer → main（invoke）
- **请求载荷**：png: Uint8Array；suggestedName?: string。
- **响应**：`data: { canceled: true } | { canceled: false, path: string }`。
- **副作用**：主进程弹保存对话框并写文件；无广播。
- **错误**：SCR_SAVE_FAILED。
- **承载注记（v1.5，client-winui Gate 2）**：WinUI3 客户端已持有 png 字节（screen.capture 响应含 base64 png），保存 = 客户端本地 FileSavePicker + 本地写文件（SCR_SAVE_FAILED 同文案），**不经 sidecar 回环**；sidecar 对误路由回 `WINUI_CHANNEL_NOT_IMPLEMENTED`（host-local，见 api-client-winui v1.3 §5）。

##### ipc:input.tap
- **用途**：点按（对象：输入事件）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；x: integer；y: integer（屏幕像素；画布坐标由渲染层按截图尺寸换算）。
- **响应**：`data: InputEvent`（type=tap）。
- **副作用**：`core.input.tap`；广播活动事件 input。
- **错误**：INP_ARG_OUT_OF_RANGE；INP_EXEC_FAILED；设备通用错误。

##### ipc:input.swipe
- **用途**：滑动。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；fromX / fromY / toX / toY: integer；durationMs?: integer（默认 300）。
- **响应**：`data: InputEvent`（type=swipe）。
- **副作用**：`core.input.swipe`；广播活动事件 input。
- **错误**：INP_ARG_OUT_OF_RANGE；INP_EXEC_FAILED。

##### ipc:input.text
- **用途**：输入文字。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；text: string（ASCII，≤ 1 024 字符）。
- **响应**：`data: InputEvent`（type=text）。
- **副作用**：`core.input.text`；广播活动事件 input（不含明文）。
- **错误**：INP_TEXT_ASCII_ONLY；INP_EXEC_FAILED；SYS_ARG_INVALID（空文本）。

##### ipc:input.key
- **用途**：按键。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；key: string（`android_keycode` 的 code 或 0–300 的数字字符串）。
- **响应**：`data: InputEvent`（type=keyevent）。
- **副作用**：`core.input.key`；广播活动事件 input。
- **错误**：INP_KEY_UNKNOWN；INP_EXEC_FAILED。

**应用**

##### ipc:apps.list
- **用途**：应用列表（选择服务池 `app.select`）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；scope?: `app_scope` code；keyword?: string。（v1.1 移除 `force?: boolean`：应用列表每次向设备实读、无缓存，该参数核心侧从未实现；多余字段被忽略）
- **响应**：`data: AppListResult`。
- **副作用**：`core.apps.list`；不广播。
- **错误**：APP_LIST_TIMEOUT；设备通用错误。

##### ipc:apps.install
- **用途**：安装应用（可多选）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；apkPaths: string[]；replace?: boolean。
- **响应**：`data: AppOpResult[]`（与 apkPaths 顺序一致）。
- **副作用**：逐个 `core.apps.install`；每完成一个广播活动事件 app(install)。
- **错误**：APP_INSTALL_*（第一个失败的即 reject；已完成的已广播）。

##### ipc:apps.uninstall
- **用途**：卸载应用。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；pkg: string。
- **响应**：`data: AppOpResult`（action=uninstall）。
- **副作用**：`core.apps.uninstall`；广播活动事件 app(uninstall)。
- **错误**：APP_UNINSTALL_FAILED；设备通用错误。

##### ipc:apps.start
- **用途**：启动应用。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；pkg: string；component?: string。
- **响应**：`data: AppOpResult`（action=start）。
- **副作用**：`core.apps.start`；广播活动事件 app(start)。
- **错误**：APP_START_NOT_FOUND；APP_START_NO_LAUNCHER；APP_START_FAILED。

##### ipc:apps.stop
- **用途**：停止应用。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；pkg: string。
- **响应**：`data: AppOpResult`（action=stop）。
- **副作用**：`core.apps.stop`；广播活动事件 app(stop)。
- **错误**：设备通用错误。
##### ipc:apps.label
- **用途**：按需解析单个应用的显示名（应用列表默认显示包名）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；pkg: string。
- **响应**：`data: { package: string; name: string }`（AppLabel）。
- **副作用**：`core.apps.label`（拉取 base.apk 到临时目录、解析完即删）；不广播。
- **错误**：APP_LABEL_*；设备通用错误。


**文件**

##### ipc:files.list
- **用途**：目录浏览（选择服务池 `file.browse`）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；path?: string。
- **响应**：`data: FileListResult`。
- **副作用**：`core.files.list`。
- **错误**：FIL_PATH_*。

##### ipc:files.push
- **用途**：推送文件 / 目录（可多选，顺序传输）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；localPaths: string[]；remoteDir: string。
- **响应**：`data: FileTransfer[]`。
- **副作用**：逐个 `core.files.push`；进度广播 `ipc:event.transfer`（每 200 ms）；终态活动事件 file。
- **错误**：FIL_*（第一个失败的即 reject）。

##### ipc:files.pull
- **用途**：拉取文件 / 目录。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；remotePath: string；localDir: string。
- **响应**：`data: FileTransfer`。
- **副作用**：`core.files.pull`；进度与活动事件同上。
- **错误**：FIL_*。

**命令**

##### ipc:shell.run
- **用途**：命令执行（对象：命令记录）。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；command: string；timeoutMs?: number。
- **响应**：`data: CommandRecord`（终态；实时输出经广播）。
- **副作用**：`core.shell.run`；先广播 `ipc:event.command`（kind=start），随后 chunk 与终态 state；终态活动事件 command。
- **错误**：CMD_ARG_*；CMD_QUEUE_FULL；设备通用错误。

##### ipc:shell.cancel
- **用途**：取消运行中的命令。
- **方向**：renderer → main（invoke）
- **请求载荷**：commandId: string。
- **响应**：`data: boolean`。
- **副作用**：`core.shell.cancel`；终态经广播与活动事件。
- **错误**：不失败。

**日志**

##### ipc:logcat.start
- **用途**：开始实时日志。
- **方向**：renderer → main（invoke）
- **请求载荷**：serial: string；filters?: `LogcatFilters`。
- **响应**：`data: LogcatSession`（初始）。
- **副作用**：`core.logcat.start`；日志行批量广播 `ipc:event.logcat`；会话结束时同一通道携带 `ended`。
- **错误**：LOG_START_FAILED；设备通用错误。

##### ipc:logcat.updateFilters
- **用途**：日志过滤。
- **方向**：renderer → main（invoke）
- **请求载荷**：sessionId: string；filters: `LogcatFilters`。
- **响应**：`data: LogcatSession`。
- **副作用**：`LogcatHandle.updateFilters`（核心重建 logcat 参数并重启进程，会话 id 不变）。
- **错误**：LOG_ARG_INVALID；SYS_ARG_INVALID（sessionId 不存在）。

##### ipc:logcat.stop
- **用途**：停止实时日志。
- **方向**：renderer → main（invoke）
- **请求载荷**：sessionId: string。
- **响应**：`data: LogcatSession`（endReason=stopped）。
- **副作用**：`LogcatHandle.stop`；广播 ended。
- **错误**：SYS_ARG_INVALID（sessionId 不存在时幂等成功）。

**MCP 接入**

##### ipc:mcp.status
- **用途**：注册状态检测（对象：MCP 注册）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: McpRegistration[]`（三家）。
- **副作用**：只读三份配置文件；不写入；无广播。
- **错误**：不失败（失败以 status=failed 表达在每条记录内）。

##### ipc:mcp.register
- **用途**：一键注册。
- **方向**：renderer → main（invoke）
- **请求载荷**：tools: `ai_tool` code[]（非空）。
- **响应**：`data: { tool, status: registration_status code, configPath, backupPath?, backupAt?, error? }[]`。
- **副作用**：对每个工具执行 4.3 的注册子流程；写外部配置文件与备份；无广播（界面以响应刷新）。
- **错误**：MCP_TOOL_UNKNOWN（任一未知即整体拒绝，不写任何文件）；各工具的失败在其记录内以 failed + error 表达。

##### ipc:mcp.export
- **用途**：导出配置片段。
- **方向**：renderer → main（invoke）
- **请求载荷**：tool: `ai_tool` code。
- **响应**：`data: { tool, format: config_format code, fragment: string, entry: { command, args } }`（未找到 Node 时 command 为 `<node 路径>` 占位，并在 `warning.code = MCP_NODE_NOT_FOUND`）。
- **副作用**：只读；不写入。
- **错误**：MCP_TOOL_UNKNOWN。

**通道与工具**

##### ipc:hub.status
- **用途**：同步通道状态（端口、在线代理数）。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: { port: number \| null, connections: number, status: 'listening' | 'stopped' }`（不含 token，INV-12）。
- **副作用**：无；变化经 `ipc:event.hub`。

##### ipc:dialog.openFile
- **用途**：选择本地文件（选择服务池 `local.path`）。
- **方向**：renderer → main（invoke）
- **请求载荷**：multiple?: boolean；filters?: `{ name: string; extensions: string[] }[]`。
- **响应**：`data: { canceled: boolean; paths: string[] }`。
- **副作用**：主进程原生对话框。

##### ipc:dialog.openDirectory
- **用途**：选择本地目录。
- **方向**：renderer → main（invoke）
- **请求载荷**：无。
- **响应**：`data: { canceled: boolean; paths: string[] }`（至多一个）。
- **副作用**：主进程原生对话框。

##### ipc:dialog.saveFile
- **用途**：把文本（配置片段等）保存为文件。
- **方向**：renderer → main（invoke）
- **请求载荷**：defaultName?: string；content: string。
- **响应**：`data: { canceled: true } | { canceled: false, path: string }`。
- **副作用**：主进程保存对话框 + 写 UTF-8 文本。
- **错误**：SYS_WRITE_FAILED。

##### ipc:clipboard.write
- **用途**：复制片段到剪贴板。
- **方向**：renderer → main（invoke）
- **请求载荷**：text: string。
- **响应**：`data: void`。
- **副作用**：系统剪贴板。

#### 4.4.3 广播通道契约（ipc:event.*）

通用约定：方向 main → renderer；载荷为 JSON 可序列化对象（截图字节不经广播，渲染层用 invoke 结果中的 `png`）；节流见 3.1.3。

| 通道 | 载荷 | 触发 | 消费 |
|------|------|------|------|
| `ipc:event.env` | `AdbEnv` | 启动探测、adb 路径变更、跟踪可用性变化 | 设置页、全局提示 |
| `ipc:event.devices` | `{ kind: device_change_kind code; device?: Device; at: string }` | `core.devices.track` | 侧栏设备列表；当前设备失效处理 |
| `ipc:event.pairing` | `{ state: pairing_status code; method?: pairing_method code; host?: string; port?: number; error?: { code, message } }`（v1.2：新增 waiting / discovering 态与 method；host / port 在 waiting / discovering 时可缺省） | `ipc:pair.start` 的进度与终态（paired / failed；不带 method）、`ipc:devices.connect` / `ipc:pairedDevices.connect` 的 connecting 与 failed（连接成功不发终态）；`ipc:wireless.discover` / `ipc:pairedDevices.refreshPort` 开始时的 waiting / discovering | 配对新设备向导进度；已配对设备「刷新端口」行状态 |
| `ipc:event.activity` | `ActivityEvent`（MCP 文档 4.1.2；来自本地核心事件与 hub 帧，MCP 来源的 screenshot 事件由主进程把 pngBase64 解码为 `png: Uint8Array` 附加） | 核心活动事件、通道服务端收到 hub 帧 | 活动流水、截图墙 |
| `ipc:event.command` | `{ commandId, serial, kind: 'start' \| 'chunk' \| 'state', record?: CommandRecord, stream?: output_stream code, text?: string }` | `core.shell.run` 的开始、输出块、终态 | 终端实时输出、命令历史 |
| `ipc:event.logcat` | `{ sessionId, serial, lines: LogcatLine[], dropped: number, ended?: LogcatSession }` | `core.logcat.start` 的批次与结束 | 日志页 |
| `ipc:event.transfer` | `FileTransfer`（进行中每 200 ms 与终态） | `core.files.push / pull` 的进度 | 进度条 |
| `ipc:event.hub` | `{ port, connections, status }` | 通道服务端连接数 / 状态变化 | 设置页「在线代理数」 |

### 4.5 领域事件与集成

**领域事件表**：见 4.4.3（8 个广播通道即事件清单）；核心事件表见 `device-console-mcp.md` 4.5。

**MQ 消息结构**：不适用——无消息队列；跨进程事件为通道帧（MCP 文档 4.4.4）→ 主进程总线 → IPC 广播。

**仓储契约（配置存储）**

| 操作 | 语义 | 失败 |
|------|------|------|
| load\<T\>(file, defaults) | 读取并解析；损坏 → 改名 `.corrupt-<ts>` → 返回默认值并附 warning CFG_STORE_CORRUPT | 不可读 → CFG_WRITE_FAILED 语义之外抛 SYS_INTERNAL_ERROR |
| save(file, value) | 序列化 → 写临时文件 → 重命名 | CFG_WRITE_FAILED |
| list / upsert(item) / delete(id) / refreshPort(id)（pairedDevices） | 基于 load / save 的 CRUD；refreshPort 另调核心发现后 save | 同上 |

**关联域调用表**

| 当前域 | 关联域 | 调用 | 方向 |
|--------|-------|------|------|
| 客户端配置 | 设备控制台 | 启动时把 adbPath 传入 `core.instance.create` | 配置 → 核心 |
| 客户端配置（已配对设备） | 设备控制台 | `core.devices.connect`（连接已配对设备）；`core.wireless.discover`（刷新端口） | 配置 → 核心 |
| 设备控制台（配对流程） | 客户端配置 | 配对并连接成功后，界面编排调用 `ipc:pairedDevices.save` 自动写入 | 核心 → 配置（经界面） |
| 活动追溯 | 通道服务端 | hub 帧 → `ipc:event.activity` | 外部进程 → 界面 |
| MCP 接入 | AI 工具配置文件 | 读 / 备份 / 写 | 注册器 → 外部 |

## 5. 模块清单汇总

### 5.1 对外服务清单

| 族 | 数量 | 清单 |
|----|------|------|
| 请求通道 | 49 | env.detect、env.setAdbPath、settings.get、settings.update、app.info、devices.list、devices.detail、devices.select、devices.connect、devices.disconnect、devices.tcpip、devices.usb、pair.start、pair.prepare、wireless.discover、wireless.discoverCancel、pairedDevices.list、pairedDevices.save、pairedDevices.delete、pairedDevices.refreshPort、pairedDevices.connect、screen.capture、screen.save、input.tap、input.swipe、input.text、input.key、apps.list、apps.install、apps.uninstall、apps.start、apps.stop、apps.label、files.list、files.push、files.pull、shell.run、shell.cancel、logcat.start、logcat.updateFilters、logcat.stop、mcp.status、mcp.register、mcp.export、hub.status、dialog.openFile、dialog.openDirectory、dialog.saveFile、clipboard.write |
| 广播通道 | 8 | event.env、event.devices、event.pairing、event.activity、event.command、event.logcat、event.transfer、event.hub |
| 唯一桥 | 2 | `adbdeck.invoke(channel, payload?)`、`adbdeck.on(channel, handler)` |
| 主进程服务 | 4 | 配置存储、注册器（含 TOML 子集解析器）、通道服务端、设备跟踪（core.devices.track 的订阅方） |

### 5.2 SQL 清单

不适用：本产品无数据库（领域模型 DM-7）。

### 5.3 DDL

不适用：同上。

## 6. 更新记录

### 6.1 变更记录表

| 版本 | 日期 | 变更类型 | 章节 | 变更内容 |
|------|------|---------|------|---------|
| v1.0 | 2026-12-01 | initial | 全部 | 首次生成：1–3 章概述 / 跨聚合根 / 应用层（含注册器与通道服务端契约、TOML 子集）；4.1 桌面端聚合根 4 个；4.2 状态机 1 个；4.3 子流程 1 个；4.4.2 请求通道 47 个；4.4.3 广播通道 8 个；6.2 词汇表；6.3 版本规则 |
| v1.0 | 2026-12-01 | interface_added | 4.4.2 / 4.4.3 / 5.1 | 请求通道 47、广播通道 8 |
| v1.0 | 2026-12-01 | rule_added | 2.2 / 3.4 | 不变量 INV-08 ~ INV-12；持久化布局；TOML 子集；通道服务端规则 |
| v1.0 | 2026-12-01 | event_added | 4.4.3 | 广播事件 8 类 |
| v1.1 | 2026-12-01 | field_removed / rule_changed | 4.4.2 ipc:apps.list / 3.4.3 | /fix（Gate 2 W-08 / W-09）：移除 `ipc:apps.list` 的 `force` 字段；用户配置目录改由核心平台抽象层 `configDir()` 统一解析（桌面端不再自算，与 MCP 服务读 hub.json / settings.json 同源） |
| v1.2 | 2026-12-09 | interface_removed | 4.4.1 / 4.4.2 / 5.1 | 无线接入重组（输入 = D1 / PRD / 领域模型 v1.2）：移除 `ipc:pairings.list / save / delete` 与 `ipc:profiles.list / save / delete / connect`（7 个） |
| v1.2 | 2026-12-09 | interface_added | 1.3 I-14 ~ I-17 / 4.4.1 / 4.4.2 / 5.1 | 新增 `ipc:pairedDevices.list / save / delete / refreshPort / connect`、`ipc:wireless.discover`、`ipc:wireless.discoverCancel`、`ipc:pair.prepare`（8 个）；请求通道 47 → 48，广播仍 8 |
| v1.2 | 2026-12-09 | flow_changed / state_changed | 1.4 / 2.1 / 2.2 / 2.3 / 4.1.2 / 4.4.3 | 连接档案 + 配对记录 → 已配对设备（4.1.2；4.1.4 重编为 4.1.3）；O-6 改为连接已配对设备、新增 O-6a 刷新端口 / O-6b 二维码配对编排；INV-13 / INV-14；`ipc:event.pairing` 新增 waiting / discovering 态与 `method` |
| v1.2 | 2026-12-09 | rule_changed / enum_deprecated | 3.3 / 3.4 / 4.4.2 | 存储文件 `paired-devices.json` 取代 profiles.json / pairings.json（不迁移）；`ipc:pairedDevices.save` 为 upsert、别名不唯一；CFG_PROFILE_ALIAS_DUPLICATE、CFG_PAIRING_NOT_FOUND 退役；工具数 22 → 23 |
| v1.3 | 2026-12-09 | rule_changed | 3.4.3 / 4.4.2 / 4.4.3 | 代码阶段回写（契约缺口以实现为准修订；通道与载荷不变）：`ipc:pair.start` 的广播不带 `method`（载荷里没有配对方式）；连接成功不发终态事件（`pairing_status` 无 `device` 码位，调用方以 invoke 的返回推进）；`services` 空数组非法；`ipc:pairedDevices.save` 补地址冲突与数量上限的判定，并区分类型错误与取值错误；`refreshPort` 的新地址与另一条记录相同时合并；lastConnectedAt 写失败不影响连接结果；二维码名称不含字母 / 数字时取 adbdeck |
| v1.4 | 2026-12-09 | field_added | 4.4.2 ipc:devices.detail / 附录B.2 | 系统属性人性化（输入 = PRD v1.3、MCP 契约 v1.5 的 3.4.4）：`ipc:devices.detail` 响应的 `properties` 每项增加可缺省的 `label`（常见属性中文名）与 `group`（`property_group` 的 code），常见属性排在最前；通道名、请求载荷与既有字段不变。新增裁决 IPC-15（属性注释不在主进程或渲染层做，直接透传核心结果） |
| v1.5 | 2026-12-10 | interface_added | 4.4.2 ipc:apps.label / 3.x 资源表 / 5.1 / 附录B.2 | 应用显示名（输入 = PRD v1.5、MCP 契约 v1.8、D0 applabel）：新增 `ipc:apps.label`（serial + pkg → `{ package, name }`），请求通道 48 → 49；无新广播 |
| v1.6 | 2026-12-11 | rule_changed | 4.4.2 ipc:devices.list | 真机测试回写（输入 = MCP 契约 v1.10）：`devices.list` 响应的设备项可带 `address`（mDNS 自动连接的传输解析到的地址，可能只有主机），同一台设备只出一条；通道名、请求载荷与既有字段不变 |

### 6.2 变更类型词汇表

与 `device-console-mcp.md` 6.2 相同：`initial` / `structural` / `table_added` / `table_changed` / `field_*` / `enum_*` / `interface_*`（此处指 IPC 通道）/ `state_*` / `flow_*` / `rule_*` / `event_*`。

### 6.3 版本号规则

与 `device-console-mcp.md` 6.3 相同：删除或重命名通道、修改载荷字段的含义 → 主版本；新增通道 / 可选字段 / 事件 → 次版本；文案修订 → 修订号。

> v1.2 例外说明：本次删除了 7 个通道（按 6.3 应升主版本），但产品尚未发布、无存量调用方，且与设计文档族（BA / AA / FL / PRD / 领域模型）统一沿用 v1.2 增量编号，故不升主版本（待复核 IPC-12）。

## 附录A：Step 6 全局模板合规性检查记录

### A.1 机械自检表 M1~M5

| # | 自检项 | 核对方法 | 结果 | 证据 |
|---|--------|---------|------|------|
| M1 | 章节结构完整 | 🔒 1.x（1.1–1.5）/ 2.x（2.1–2.3）/ 4.x（4.1–4.5）/ 6.x（6.1–6.3）存在；3.x、5.x 齐备 | ✅ | 本文目录 |
| M2 | 接口路径格式 | `ipc:<资源>.<动作>` 48 个（v1.2）、`ipc:event.<名字>` 8 个，全部三段式 | ✅ | 3.1.1；脚本正则核对 |
| M3 | 枚举引用有定义 | 引用枚举均在池中（清单见 MCP 文档 3.4.1） | ✅ | 3.4.1 |
| M4 | 占位符残留 | 脚本扫描全文，无未替换的花括号占位与未完成标记 | ✅ | 附录A.1 本行即扫描结论 |
| M5 | 变更记录 | 6.1 含 v1.0 初始行、v1.2 增量 4 行、v1.3 / v1.4 各 1 行（2026-12-09）；6.2 / 6.3 齐备 | ✅ | 第 6 章 |

### A.2 逐条核查（与 MCP 文档同一口径，差异项如下）

| 条目 | 结果 | 说明 |
|------|------|------|
| CH1-005、GL-003 | ⬚ | 混合模式不适用（I-13） |
| CH1-006 ~ 012 | ✅ | 1.4 / 1.5；关联对象与 4.5 一一对应；说明列无技术词汇 |
| CH2-001 ~ 003 | ✅ | 2.1 / 2.2 / 2.3 |
| CH2-004 | ⬚ | 无 MQ；一致性由 INV-08 ~ 12 与原子写保证 |
| CH3-001 ~ 004、GL-009 | ✅ | 3.1.1 |
| CH3-002、GL-010 | ⬚ | 无 HTTP；invoke 单一形态 |
| CH3-003、GL-011 | ✅ | 3.1.2 |
| CH3-005 ~ 012、GL-012 | ⬚ | operList / 权限守卫 / 权限矩阵 / 数据权限不适用（3.3） |
| CH3-013 ~ 016、GL-021 / 022 / 026 ~ 028 | ✅ | 3.4.1 / 3.4.2 / 3.4.3 |
| CH4-001、002、005a ~ g、007、008、014 ~ 017 | ⬚ | 表结构 / 标准字段 / 冗余 / 溯源不适用：JSON 文件持久化、无跨表冗余 |
| CH4-003、004、006、009 ~ 013、018 ~ 020、021、022 | ✅ | 4.1（角色、字段、枚举来源、不变量、常量）；本域无标签池 |
| CH4-023、024 | ✅ | 4.2 |
| CH4-025 ~ 027 | ⬚ | 无审批；状态不持久化 |
| CH4-028 ~ 032 | ✅ | 4.3 |
| CH4-033 ~ 035、037、041 ~ 043、045、051 ~ 053、055、056、063、065、066、068、072、073 | ✅ | 4.4.1 ~ 4.4.3、3.4.2、4.5 |
| CH4-036、038 ~ 040、044、046 ~ 050、054、057 ~ 062、067、069 ~ 071 | ⬚ | 工作流 / 动作接口 / 分页 / 字典 / operList / options / 事务 / MQ / 标签 / 仓储（数据库）不适用 |
| CH5-001 | ✅ | 5.1 |
| CH5-002、003 | ⬚ | 对外形态为 IPC 通道 |
| CH5-004 ~ 018 | ⬚ | 无数据库 |
| CH6-001 ~ 003 | ✅ | 第 6 章 |
| GL-001a、001b、002、004、008 | ✅ | 日期一致；章节非空；5.2 / 5.3 注明不适用；1.4 ↔ 第 4 章；3.2 ↔ 4.5 |
| GL-007 | ⬚ | 状态由注册器检测驱动，无角色限制 |
| GL-029 ~ 032 | ⬚ | 无子表懒加载与字典端点 |

## 附录B：功能清单（开发者 40 菜单）→ IPC 通道映射与待复核裁决

### B.1 菜单 → 通道

| FL 菜单 | 通道 |
|---------|------|
| 环境检测 / adb 路径设置 | env.detect / env.setAdbPath |
| 设备列表 / 设备状态实时刷新 / 当前设备切换 / 设备详情 | devices.list / event.devices / devices.select / devices.detail |
| 配对码配对 / 二维码配对 / 配对后连接 | pair.start（二维码另加 pair.prepare + wireless.discover + wireless.discoverCancel）/ devices.connect（之前加 wireless.discover 取连接端口） |
| 刷新连接端口 | pairedDevices.refreshPort（内部 wireless.discover） |
| 切换到 TCP 端口 / 无线连接 / 断开无线设备 / 切回 USB | devices.tcpip / devices.connect / devices.disconnect / devices.usb |
| 截图 / 刷新截图 / 保存截图 | screen.capture / screen.save |
| 点按 / 滑动 / 输入文字 / 按键 | input.tap / swipe / text / key |
| 应用列表 / 安装 / 卸载 / 启动 / 停止 / 显示名 | apps.list / install / uninstall / start / stop / label |
| 文件浏览 / 推送 / 拉取 | files.list / push / pull |
| 命令执行 / 命令历史 | shell.run + shell.cancel + event.command / （渲染层视图，无通道） |
| 实时日志 / 日志过滤 | logcat.start + stop / logcat.updateFilters |
| 注册状态 / 一键注册 / 导出配置片段 | mcp.status / register / export（+ clipboard.write、dialog.saveFile） |
| 活动流水 / 截图墙 | event.activity（+ screen.save） |
| 已配对设备 / 连接已配对设备 | pairedDevices.list+save+delete+refreshPort / pairedDevices.connect |
| 客户端设置 | settings.get + update、hub.status、app.info |

### B.2 待复核裁决（无人值守，取合理默认）

| # | 裁决 | 说明 |
|---|------|------|
| IPC-1 | 响应信封增加可选 `warning` | 携带「已自动修复」信息（如配置损坏重建），不破坏 EC-02 的 `{ok, data\|error}` |
| IPC-2 | adb 路径变更以「重建核心实例」实现 | 核心无热切换；重建前结束会话 |
| IPC-3 | Codex TOML：仓内零依赖子集解析器（校验 + 定位）+ 文本块定点编辑 | 依赖树无 TOML 库；新增依赖须 ADR（P-10）；定点编辑保留注释与格式 |
| IPC-4 | 注册条目 command = 系统 Node 绝对路径（PATH 查找，不 spawn） | 备选方案：以打包的 Electron 可执行文件 + `ELECTRON_RUN_AS_NODE=1` 作为 command，免去用户安装 Node；需 env 字段，留待打包阶段验证后决定 |
| IPC-5 | mcp.js 路径：开发态 `{slots.mcp_bin}` 相对仓根；打包态为应用资源目录下 mcp 子目录 | 打包阶段须用 extraResources 收录 dist |
| IPC-6 | 配置文件不存在时不创建（状态 missing） | 保守写入面；用户可经导出片段手工添加 |
| IPC-7 | `ipc:apps.install` / `ipc:files.push` 多选顺序执行，第一个失败即 reject（已完成者已广播） | 简化错误语义；界面据事件展示逐个结果 |
| IPC-8 | MCP 来源的截图事件由主进程把 pngBase64 解码为 `png: Uint8Array` 再广播 | 渲染层不做 base64 解码 |
| IPC-9 | `logcat.updateFilters` 实现为核心重建参数并重启进程（会话 id 不变） | 与 PRD D2-12 一致，D3 定为重启 |
| IPC-10 | 命令历史 / 活动流水 / 截图墙 均为渲染层视图，不设查询通道 | 会话内内存态 |
| IPC-11 | 二维码材料由主进程生成（`ipc:pair.prepare`），发现用「长驻 invoke + 独立取消通道」 | 主机名只有主进程能取；Electron invoke 无内建取消（I-15 / I-16） |
| IPC-12 | v1.2 删除 7 个通道未升主版本 | 产品未发布、无存量调用方；与设计文档族的 v1.2 增量编号对齐。若在发布后做同类变更须升 v2.0 |
| IPC-13 | `ipc:pairedDevices.list` 在主进程计算 `online`（对比 `core.devices.list()`），不持久化 | ADR-003：设备状态不落盘；渲染层无需自行比对 |
| IPC-14 | 旧 `profiles.json` / `pairings.json` 不迁移、不再读取 | 无存量用户；旧配对记录存的是配对端口，迁移后也无法用于重连 |
| IPC-15 | `ipc:devices.detail` 的属性注释不在主进程或渲染层做，直接透传核心结果 | 单一核心（P-01）：中文名与分组只在 `@adbdeck/core` 标注一次；渲染层只负责置顶、分组折叠与关键字过滤（ADR-018） |
| IPC-16 | 显示名的获取与缓存：主进程透传 `core.apps.label`（与 IPC-15 同款，不在主进程或渲染层解析），显示名缓存在渲染层会话内存、不持久化；解析失败回退包名 | 单一核心（P-01）+ P-03（设备状态不入库）；全量批量获取已否决（D0 R-N1） |
