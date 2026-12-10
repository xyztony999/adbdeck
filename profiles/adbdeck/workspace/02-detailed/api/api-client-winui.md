# client-winui API 契约 — sidecar 宿主与 hub 通道消费

| 属性 | 值 |
|------|-----|
| 模块 | client-winui（domain: core） |
| 文档类型 | API 设计（sidecar 宿主契约 + 通道消费契约） |
| 版本 | v1.2 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-10 |
| 输入 | PRD `{ws.prd}/prd-client-winui.md` v1.1、D0 `{ws.reports}/d0-client-winui-2026-12-10.md`、ADR-020；通道帧协议与通道语义引用 `{ws.api}/device-console-ipc.md` §4.4.4（不复制，按节引用） |
| 覆盖范围 | `apps/winui/sidecar/`（Node sidecar 宿主）、WinUI3 客户端的通道客户端（Services/SidecarClient）；共享核心与 MCP 服务零改动 |

## 1. 模块设计概述

### 1.1 业务背景

WinUI3 客户端是 device-console 业务功能的第二桌面端承载（ADR-020）。业务实现仍在共享核心 `@adbdeck/core`；本模块新增的只有两块：**sidecar 宿主**（Node 子进程：装配核心 + 运行 hub 服务端）与 **hub 通道客户端**（WinUI3 内，C#）。

### 1.2 边界

- **做**（v1.1 全面重写）：sidecar 启动 / 发现 / 生命周期；**device-console-ipc 的全量通道消费（48 请求 + 8 广播）**；全部稳定错误码透传；Electron 主进程四项承载职责的迁移（设置持久化 / 已配对设备 / 发现登记 / MCP 注册器）。
- **不做**：任何核心能力的第二实现；MCP 工具（MCP 服务本身不变）；macOS / Linux。

### 1.3 设计决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| D-C1 通道协议 | 复用 device-console-mcp §4.4.4 的通道帧（信封 / 请求帧 / 事件帧 / 错误信封），不自定义第二协议 | 帧语义已在 Electron ↔ MCP 间验证；WinUI3 侧照抄帧编解码 |
| D-C2 hub 服务端宿主 | 从 Electron 主进程**整体迁入** sidecar（过渡期与 Electron 的 hub 并存，等价后 Electron 退役、职责全归 sidecar） | 用户选择 sidecar；MCP 侧找客户端的机制不变 |
| D-C3 发现文件隔离 | sidecar 写 `hub-winui.json`（用户配置目录），Electron 仍写 `hub.json`；二者端口随机互不冲突 | 并存不干扰（R-C2）；MCP 只认 `hub.json`，行为不变 |
| D-C4 sidecar 生命周期 | 客户端子进程拉起；客户端退出钩子终止；sidecar 每 5 s 检测父进程存活，父进程消失则自杀（防孤儿） | 双保险 |
| D-C5 错误语义 | hub 通道返回的稳定错误码（SCR_CAPTURE_* / DEV_* / SYS_*）原样透传到 ViewModel；文案口径与 Electron 客户端同源 | WC-06 |

## 2. sidecar 宿主契约

### 2.1 启动

- 客户端拉起：`<sidecarDir>/sidecar.js`，参数 `--port 0`（随机端口）；Node 运行时随包（`node.exe` 与包内 `node_modules` 同级解析）。
- sidecar 装配：`createCore({ adbPath })`（adbPath 来自 `settings.get` 的用户配置或环境探测——同一套核心探测逻辑）+ hub 服务端（迁移自 Electron 主进程 `hub-server.ts`：只绑 127.0.0.1、随机 token、支持 4001 拒绝与重连语义）。
- stdout / stderr：sidecar 日志只走 stderr（启动横幅含实际端口）与日志文件（用户目录 `logs/winui-sidecar.log`）；通道帧只走 WebSocket。

### 2.2 发现文件

- 路径：`%APPDATA%/adbdeck/hub-winui.json`（win32；posix 为 `~/.config/adbdeck/`）。
- 内容：`{ port, token, pid, startedAt }`；sidecar 每次启动重写；退出时删除。
- 客户端启动后轮询读取（100 ms × 50 次，启动超时 5 s）→ 建立通道。

### 2.3 生命周期

| 事件 | 行为 |
|------|------|
| 客户端启动 | 拉起 sidecar（若发现文件中的 pid 仍存活则复用——防重复启动） |
| 客户端正常退出 | 任务kill 子进程 + 删发现文件 |
| 客户端崩溃 | sidecar 的父进程存活检测（5 s 周期，`process.ppid` 变为 1 即自杀）+ 发现文件残留由下次启动覆盖 |
| sidecar 崩溃 | 客户端通道断开 → 横幅「通道未连接，重试中」+ 自动重启 sidecar（最多 3 次，间隔 2 s） |

### 2.4 通道请求 → 核心能力映射（试点）

| 通道 | sidecar 侧实现 | 备注 |
|------|----------------|------|
| **全量**（v1.1）：device-console-ipc §4.4.2 的 **49 个请求通道**（含 apps.label） 与 §4.4.3 的 **8 个广播通道**，载荷 / 响应 / 触发条件逐一引用该契约（不复制）——sidecar 把每个通道转给对应核心能力，等价于 Electron 主进程 handler 的职责迁移。**试点批次①先行**：`devices.list` / `devices.detail` / `screen.capture` / `settings.get` + 广播 `event.devices`（详见 PRD §10）。 |

**承载迁移映射（v1.1，Electron 主进程 → sidecar）**：

| Electron 主进程承载 | sidecar 对应物 | 备注 |
|--------------------|----------------|------|
| `src/main/ipc/*` 的 48 个 handler | hub 通道请求的转发（每通道一个 case） | 载荷校验（`validate.ts` 同款）随迁 |
| `services/config-store.ts`（设置 / 已配对设备持久化） | sidecar 内同一 configDir 约定 | 文件格式与路径不变（与 Electron 并存期共享读取，写入时机错开） |
| `services/hub-server.ts`（通道服务端） | sidecar 内运行（发现文件改为 hub-winui.json） | D-C3 |
| `services/discovery-registry.ts`（进行中发现取消登记） | sidecar 内随 track / 无线能力迁移 | |
| MCP 注册器（`tools-registry` 等注册逻辑） | sidecar 内（`settings.mcp_register` 通道背后） | 注册器本身在核心外，随 handler 迁移 |

**帧型（v1.2 登记，批次①实现，经 C# 客户端交叉验证）**：

- 请求帧：`{ v: 1, type: <通道名去 ipc: 前缀>, sentAt, id, payload? }`。
- 响应帧：同 type / id + `{ ok: true, data, warning? }` 或 `{ ok: false, error: { code, message, suggestion?, details? } }`（载荷信封沿 IPC 契约 3.1.2；suggestion 由核心建议列透传，C# 侧可缺省）。
- 广播帧：`{ v: 1, type: <event.通道名>, sentAt, event: <载荷> }`。
- screen.capture 的 PNG 字节：JSON 文本帧不携带字节——png 以 base64 字符串置于字段 `png`（与 hub 事件帧的 pngBase64 同约定）。
- 未实现通道（批次②③）：结构化错误信封 `WINUI_CHANNEL_NOT_IMPLEMENTED`（details.channel 携带通道名；§5 登记为过渡码，批次③完成后随路由收窄移除）。连接不断开。

### 2.5 错误

- 通道层：帧格式 / token 错误 → 断开（4001），客户端重连。
- 能力层：**核心错误码全量透传**（device-console-mcp §3.4.2 的 77 个码，含义与建议列同源）；sidecar 不新增、不改写。

## 3. WinUI3 通道客户端（Services/SidecarClient）

- 连接：`ClientWebSocket`（127.0.0.1 + token 查询参数）；收发 JSON 帧（System.Text.Json）。
- 请求：发送请求帧 + `TaskCompletionSource` 按帧 id 配对响应，超时与通道错误归一到 `SidecarException(code, message, suggestion)`。
- 事件：`event.devices` 广播 → `IObservable<DeviceChangeEvent>`（ViewModel 订阅）。
- 断线：指数退避重连（1 s 起，上限 10 s）；重连成功后重新拉取 `devices.list` 对账。

## 4. 模块清单汇总

### 4.1 对外服务清单

| sidecar 对 WinUI3：**通道 49 请求 + 8 广播**（分批消费，§2.4）；sidecar 对 MCP：无（MCP 走 Electron 的 hub.json，不受本模块影响）。 |

## 5. 错误码总表

本模块不新增设备能力错误码（透传 device-console 3.4.2 的子集：§2.5 所列 7 个）。**例外（v1.2 裁决）**：`WINUI_CHANNEL_NOT_IMPLEMENTED`——client-winui 模块命名空间的过渡码，标记批次②③尚未迁移的通道（details.channel 携带通道名），批次③完成后随路由收窄移除；现有 77 码无「批次未实现」语义，故按模块命名空间新增。

## 6. 变更记录

| 版本 | 日期 | 变更类型 | 章节 | 变更内容 |
|------|------|---------|------|---------|
| v1.0 | 2026-12-10 | initial | 全部 | 首次生成：sidecar 宿主契约（启动 / 发现文件 / 生命周期 / 通道映射 / 错误透传）+ WinUI3 通道客户端约定；决策 D-C1 ~ D-C5 |
| v1.1 | 2026-12-10 | 范围升级（用户指示「放弃 Electron，全面改用 WinUI3」，PRD v1.1）：通道消费从试点 4+1 扩为**全量 48 + 8**（引用 device-console-ipc，不复制）；新增承载迁移映射表（四项 Electron 主进程职责 → sidecar）；错误透传扩为全集；批次对齐 PRD §10 |
| v1.2 | 2026-12-10 | rule_changed / copy_changed | §2.4 帧型登记 / §2.5 前帧型与过渡码 / 帧协议引用勘误 / 通道数 48 → 49 | 批次①实现回写（Gate 2）：帧协议事实源勘误为 device-console-mcp §4.4.4（IPC 契约无 §4.4.4）；登记帧型（请求 / 响应 / 广播，经 C# 客户端交叉验证）；裁决 `WINUI_CHANNEL_NOT_IMPLEMENTED` 过渡码（模块命名空间，批次③后移除）；通道数 48 → 49（apps.label）；png 以 base64 字段传输入册 |

## 7. 词汇表

| 术语 | 定义 |
|------|------|
| sidecar 宿主 | 客户端随包分发的 Node 子进程（sidecar.js）：装配共享核心 + hub 服务端 |
| hub-winui.json | sidecar 的发现文件（端口 / token / pid），与 Electron 的 hub.json 隔离 |
