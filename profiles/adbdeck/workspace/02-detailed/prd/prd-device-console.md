# device-console 产品需求文档（PRD）

| 属性 | 值 |
|------|-----|
| 模块 | device-console（domain: core） |
| 版本 | v1.5 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-10 |
| 输入 | D1 三文档 `00-architecture/business-arch.md`、`application-arch.md`、`function-list.md`（v1.3）；D0 澄清报告 `{ws.reports}/d0-device-console-2026-12-01.md`、增量 D0 `{ws.reports}/d0-device-console-wireless-2026-12-01.md` 与 `{ws.reports}/d0-device-console-sysprops-2026-12-09.md`；知识库 business-concepts / design-decisions / service-pool / architecture-choices；枚举池与公共枚举；增量 D0（应用显示名）：`{ws.reports}/d0-device-console-applabel-2026-12-10.md` |
| 功能类型 | **工具**（执行型：输入参数 → 对设备执行 → 返回结果；无业务单据、无审批流、无权限矩阵） |
| 领域模型 | `domain-model.md`（同目录，本 PRD 第 3 章为其摘要） |
| 文档定位 | 说清每个功能「谁用、输入什么、怎么处理、输出什么、出错怎么办」，以及工具型产品的实际约束；接口路径、字段类型、错误码定稿、IPC 通道与 MCP 工具名在 D3 API 设计中定义，页面布局在 D4 交互设计中定义 |

## 1. 产品概述

### 1.1 业务目标（G1）

**解决的问题**：在 Windows 上用 adb 调试安卓真机时，命令分散在终端、截图要另存另看、无线接入步骤繁琐；AI 编码工具（ZCode / Cursor / Codex）无法直接触达真机，开发者只能在 IDE 与终端之间来回搬运。

**为谁解决**：

| 对象 | 诉求 |
|------|------|
| 开发者（人，Windows 桌面） | 一个窗口完成接入设备、看屏幕并触控、装卸启停应用、推拉文件、跑 shell、看 logcat；通常同时连 1~3 台设备 |
| AI 编码代理（ZCode / Cursor / Codex 会话中的系统角色） | 经 MCP 工具直接调动同一批真机：列设备、截图、触控、shell、启停应用、看日志；截图同时拿到返回值 |

**成功的标准**：一次典型调试（接入 → 截图 → 点按 → 装应用 → 看日志）不离开客户端；代理在客户端未运行时也能完成同样的设备操作；代理的每一步操作在客户端在线时都可在「活动流水」里看到。

### 1.2 功能范围（G2）

| 做什么（v1） | 不做什么 |
|------------|---------|
| 设备接入：adb 自动探测与路径配置；设备列表 / 实时状态 / 当前设备 / 设备属性；无线调试（Android 11+ 配对码）；无线 TCP（adb tcpip → connect）；配对记录；连接档案 | **实时投屏**（scrcpy 级连续帧镜像 + 画面直接操作）——二期（ADR-004） |
| 设备操控：截图（显示 / 保存 / 双投递）；点按 / 滑动；输入文字 / 按键；应用列表 / 安装 / 卸载 / 启动 / 停止；目录浏览 / 推送 / 拉取；shell 命令执行与会话内历史；logcat 实时查看与过滤 | 性能分析（systrace / perfetto）、APK 逆向分析、界面结构导出（uiautomator dump） |
| AI 工具协同：MCP 一键注册（ZCode / Cursor / Codex，备份 / 只增改 / 回滚）；配置片段导出；活动流水；截图墙 | 非 ASCII 文本输入（依赖第三方输入法）；root 提权；设备镜像 / 备份 |
| 客户端设置：adb 路径、上次设备记忆、同步通道状态、关于 | 运行时语言切换 UI（v1 预留 i18n，ADR-010）；多用户 / 权限系统（工具型产品，不适用） |

**边界依据**：产品不变量 P-01 ~ P-10（`{profile}/rules/product-rules.md`）；v1 范围不蔓延（P-08）。

### 1.3 依据与约定

| 类别 | 内容 |
|------|------|
| 架构约束 | 全部 adb 能力只有共享核心 `packages/core` 一份实现；桌面端与 MCP 服务是两个调用方；MCP 服务可在客户端离线时独立工作（ADR-001）；adb 是设备状态事实源，客户端不持久化设备状态（ADR-003）；截图与命令双投递（ADR-005）；平台差异只出现在核心抽象层（ADR-008） |
| 枚举引用 | 本文出现的枚举一律引用枚举池（`{conv.enum_pool}`）与公共枚举（`{conv.common_enums}`），写法为「池名 `code` / label」；若与池文件不一致，以池文件为准 |
| 错误码 | 本文的失败情形附「暂定错误码」（格式 `{对象}_{错误}`，与后端栈规约一致），仅用于标识触发条件；**定稿在 D3** |
| 外部命令 | 引用 `{kb.service-pool}` §1 的标识（adb-devices、adb-pair 等），不在此重复命令清单 |

## 2. 角色与使用场景（G3）

### 2.1 角色定义

| 角色 | 类型 | 入口 | 职责 / 核心操作 | 能力边界 |
|------|------|------|---------------|---------|
| 开发者 | 人 | 桌面客户端（Electron） | 管理已配对设备（一键连接 / 改地址 / 刷新端口）、配对新设备（配对码 / 二维码）、看截图并点按滑动、安装 / 启停应用、推拉文件、跑 shell、看 logcat、一键注册 MCP、在活动流水查看两端操作 | 全部功能（核心 / 支撑 / 基础三域，40 项菜单） |
| AI 编码代理 | 系统角色 | MCP 工具（被 ZCode / Cursor / Codex 作为子进程拉起，stdio） | 列设备、设备详情、两种无线接入、发现无线调试服务、截图、点按 / 滑动、输入文字 / 按键、应用装卸启停、目录浏览 / 推拉、shell、日志读取 | 仅核心业务域 20 个子模块、25 项菜单；每次调用以 serial 显式指定目标；不能注册 MCP、不能改任何配置、不能查看活动流水（它是事件的来源，不是查看方）；二维码配对需要人扫码，代理不可用 |

**权限矩阵**：不适用。本产品是单机开发工具，没有登录、组织与角色授权；「谁能做什么」由入口决定（人在桌面端、代理在 MCP 工具面），两端能力边界见 `{ws.architecture}/function-list.md` 附录B。

**外部系统（非角色，列此便于阅读）**：adb（设备状态与操作的唯一事实源）、AI 编码工具配置文件（被一键注册写入）、Node.js 运行时（MCP 服务的宿主）。

### 2.2 核心使用场景

| # | 场景 | 角色 | 路径 |
|---|------|------|------|
| S1 | 首次使用，USB 真机 | 开发者 | 设置页看到自动探测到的 adb 路径与版本 → 插线 → 侧栏出现设备 → 点选为当前设备 → 控制台截图 → 在截图上点按 → 再截图确认 |
| S2 | 无线调试（配对码） | 开发者 | 配对新设备 → 配对码 → 输入设备上显示的配对地址与六位码 → 配对成功 → 自动发现连接端口（发现不到则手填）→ 设备以无线方式上线 → 自动保存为已配对设备 |
| S2b | 无线调试（二维码） | 开发者 | 配对新设备 → 二维码 → 客户端展示二维码 → 设备上「无线调试 → 使用二维码配对设备」扫码 → 客户端发现配对服务并配对 → 自动发现连接端口 → 上线 → 自动保存为已配对设备 |
| S2c | 重连已配对设备 | 开发者 | 侧栏「已配对设备」点击 → 以保存的地址连接（在线则直接切换为当前设备）；IP / 端口变了 → 「刷新端口」或编辑地址 → 再连 |
| S3 | 无线 TCP（adb tcpip） | 开发者 | USB 接入并授权 → 切换到 TCP 端口 5555 → 等待设备重新出现 → 输入手机 IP 连接 → 拔线继续操作 |
| S4 | 日常调试闭环 | 开发者 | 应用页安装 APK → 启动 → 日志页按包名进程过滤 → 终端页跑 `dumpsys` → 命令历史重跑 |
| S5 | 代理参与调试 | AI 编码代理 + 开发者 | 开发者一键注册 MCP 到 ZCode → 代理会话列设备 → 截图（拿到 image）→ 点按 → 跑 shell → 开发者在活动流水中按来源 `mcp` 筛选看到代理的每一步与截图 |
| S6 | 多设备切换 | 开发者 | 同时连 3 台 → 侧栏切换当前设备 → 各页随之切换；日志会话随切换停止、重新订阅 |
| S7 | 异常路径 | 两者 | 设备未授权 → 列表提示「请在设备上允许 USB 调试」；设备掉线 → 运行中的命令标记失败、日志会话结束；adb 缺失 → 所有设备功能返回同一错误并引导到设置页；客户端离线 → 代理工具照常返回 |

## 3. 领域对象与关系（G4 / G5 / T1 / T1a / T2）

### 3.1 领域对象清单

与 `{kb.business-concepts}` 对象表一致（v1.0 新增 连接档案 / 配对流程 / 日志行；v1.2 增量：配对记录 + 连接档案 合并为 已配对设备，新增 mDNS 服务条目，均已回写；v1.3 增量：设备属性加派生字段 label / group，已回写）。详细分类（聚合根 / 实体 / 值对象 / 子流程）、字段与枚举见 `domain-model.md`。

| 对象 | 英文 | 业务域 | 一句话定义 | 关键字段 |
|------|------|--------|-----------|---------|
| 设备 | Device | 设备控制台 | 一台经 adb 可达的安卓设备，以序列号唯一标识；**聚合根** | serial、state、model、brand、transport、connectionMode |
| 连接方式 | ConnectionMode | 设备控制台 | 设备接入途径（USB / 无线配对 / 无线 TCP） | mode、host、port |
| 设备属性 | DeviceProperty | 设备控制台 | getprop 的键值对，附核心标注的中文名（仅常见属性）与所属分组 | key、value、label?、group |
| 应用 | AppInfo | 设备控制台 | 设备上已安装的 APK | package、name、versionName、versionCode、system、enabled |
| 文件条目 | FileEntry | 设备控制台 | 设备文件系统的一项 | path、name、size、isDir、mtime |
| 截图 | Screenshot | 设备控制台 | 一次截图的 PNG 字节与元数据 | id、serial、width、height、bytes、takenAt、source、tookMs |
| 输入事件 | InputEvent | 设备控制台 | 对设备的一次触控 / 按键 | id、type、args、serial、source |
| 文件传输 | FileTransfer | 设备控制台 | 一次 push / pull | id、serial、direction、local、remote、bytes、status |
| 命令记录 | CommandRecord | 设备控制台 | 一次 adb shell 命令的完整生命周期 | id、serial、argv、stdout、stderr、exitCode、startedAt、durationMs、status、source、truncated |
| 日志会话 | LogcatSession | 设备控制台 | 一段实时 logcat 订阅 | id、serial、filters、startedAt、endedAt、endReason、droppedLines |
| 日志行 | LogcatLine | 设备控制台 | logcat 输出的一行（值对象） | time、pid、level、tag、message |
| 配对流程 | PairingFlow | 设备控制台（子流程） | 一次无线调试配对的多步流程（配对码或二维码 → 发现端口 → 连接），独立于设备存在 | method、state、host、port、startedAt、error |
| mDNS 服务条目 | MdnsService | 设备控制台 | 一次无线服务发现得到的局域网无线调试服务（配对服务 / 连接服务）；值对象，不持久化 | name、serviceType、host、port |
| 已配对设备 | PairedDevice | 客户端配置 | 与本机配对过（或经 TCP 端口接入过）的无线设备的连接地址记录；配对并连接成功自动写入，可编辑、一键连接；凭据由 adb 保存 | id、alias、host、port、connectionMode、pairedAt?、lastConnectedAt? |
| 客户端设置 | ClientConfig | 客户端配置 | 客户端持久化设置 | adbPath、locale、lastSerial、hubPort、rememberLastDevice |
| MCP 注册 | McpRegistration | MCP 接入 | 把 MCP 服务登记到某个 AI 编码工具配置的状态与结果 | tool、configPath、command、args、backupPath、backupAt、registeredAt、status、error |
| 活动事件 | ActivityEvent | 活动追溯 | 任意来源的操作流水记录 | id、type、serial、source、at、payload |

### 3.2 对象关系

```
设备控制台（核心）                              客户端配置（独立）            支撑
┌─ 聚合：设备 Device ──────────────────┐
│  嵌入  连接方式 ConnectionMode（值） │   已配对设备 PairedDevice ──┐
│  嵌入  设备属性 DeviceProperty（值） │                              │ 输出写入
│  隶属  应用 AppInfo（实体）          │   配对流程 PairingFlow ──────┤
│  隶属  文件条目 FileEntry（值）      │   （子流程，host:port 标识， │ 输出：设备以 tcp 上线
│  隶属  截图 Screenshot（实体）───────┼──────────────────────────────┼─▶ 活动事件 ActivityEvent
│  隶属  输入事件 InputEvent（实体）───┼──────────────────────────────┼─▶ 活动追溯（截图墙）
│  隶属  文件传输 FileTransfer（实体）─┼──────────────────────────────┼─▶
│  隶属  命令记录 CommandRecord（实体）┼──────────────────────────────┼─▶ （载荷引用命令记录 id）
│  隶属  日志会话 LogcatSession（实体）│   （配对流程输出写入；       │
│         嵌入 日志行 LogcatLine（值） │     触发 无线连接 → 设备）───┘
└─────────────────────────────────────┘   客户端设置 ClientConfig（lastSerial 弱引用 设备）
                                           MCP 注册 McpRegistration（独立，不被引用）
```

| 关系 | 基数 | 说明 |
|------|------|------|
| 设备 — 截图 / 输入事件 / 文件传输 / 命令记录 / 日志会话 | 1 : N | 操作记录以 serial 从属设备；不可脱离设备创建（设备必须处于 `device` 状态）；设备从列表消失后记录仍可读（会话内）但不可再新增 |
| 设备 — 设备属性 / 连接方式 | 1 : 1（值对象） | 刷新即整体替换，不追踪个体 |
| 设备 — 应用 / 文件条目 | 1 : N（值对象式列举） | 每次列举整体替换；应用按包名去重 |
| 日志会话 — 日志行 | 1 : N（值对象） | 环形缓冲，超出丢最旧 |
| 配对流程 — 设备 | 输出 → | 配对流程以 host:port 标识，成功后产出以 `host:port` 为 serial、transport=tcp 的设备 |
| 配对流程 — 已配对设备 | 输出 → | 配对并连接成功后自动写入 / 更新一条已配对设备（按 host:port 去重；客户端配置域） |
| 已配对设备 — 设备 | 触发 → | 从已配对设备连接触发 `adb connect`，成功后设备上线；在线与否按 host:port 是否等于在线 tcp 设备的 serial 实时判定 |
| 配对流程 / 已配对设备 — mDNS 服务条目 | 读取 → | 配对后取连接端口、刷新端口时读取发现结果，不保存 |
| 活动事件 — 设备 / 操作记录 | N : 1（ID 引用） | 事件只存 serial 与记录 id（截图 id、命令记录 id），不复制内容 |
| MCP 注册 — 其他 | 无 | 叶子对象，不被任何流程引用 |
| 客户端设置 — 设备 | 弱引用 | lastSerial 记忆上次设备，不保证在线 |

### 3.3 状态机（T2）

状态与流转引用枚举池；触发条件为本节补充。

**设备连接状态** — 枚举池 `device_state`

```
absent（不在列表）──USB 插入 / connect 成功 / 授权通过──▶ device（已连接）
device ──拔出 / 断网 / 超时──▶ offline（离线）或 absent
device ──adb 重启──▶ unauthorized（未授权）──设备上点「允许」──▶ device
unauthorized ──拒绝──▶ offline
任意 ──connect / 配对 / tcpip 流程进行中（客户端态）──▶ connecting（连接中）──成功──▶ device ──失败──▶ 原状态 + 错误
device / offline ──进入 recovery 模式──▶ recovery（Recovery）
```

- 事实源 = adb（`devices -l` 与 `track-devices`）；本产品不持久化设备状态，UI 只展示查询结果（ADR-003）
- `connecting` 是客户端 / UI 态，非 adb 原生状态，只在接入流程进行中出现于 UI，不写入任何从 adb 得到的列表快照
- 进入 `offline` / `absent` / `unauthorized` 时：该设备上 running 的命令记录 → `failed`，日志会话 → 结束（endReason=device_lost）

**配对流程状态** — 枚举池 `pairing_status`；配对方式 — 枚举池 `pairing_method`

```
配对码方式：
idle（未开始）──提交配对地址 + 配对码──▶ pairing（配对中）──adb 确认──▶ paired（已配对）
pairing ──码错 / 超时 / 网段不通──▶ failed（失败，附原因）

二维码方式：
idle ──展示二维码──▶ waiting（等待扫码，监听配对服务）──发现配对服务──▶ pairing ──adb 确认──▶ paired
waiting ──超过 120 s / 用户取消──▶ idle（附提示）

两种方式共用：
paired ──自动发现──▶ discovering（发现连接端口中）──取到端口──▶ connecting（连接中）
discovering ──5 s 内未发现──▶ paired（回退手填）
paired ──手填连接地址──▶ connecting ──设备上线──▶ 终态：设备 device（流程结束，自动保存已配对设备）
connecting ──连接失败 / 超时 / 未配对──▶ failed（附原因）
failed ──重试──▶ idle（新建流程）
```

- 同一时刻只允许一个配对流程进行中；配对码 / 二维码密码只在 `waiting` / `pairing` 阶段存在于内存，不进 argv、日志、活动事件与任何持久化；二维码只在向导内展示
- `paired` 到 `connecting` 之间允许用户在设备上重新查看连接端口，不设超时；`pairing` 超时 15 s，`connecting` 超时 15 s，`discovering` 窗口 5 s，`waiting` 上限 120 s

**命令记录状态** — 枚举池 `command_status`

```
running（执行中）──exitCode = 0──▶ succeeded（成功）
running ──exitCode ≠ 0──▶ failed（失败）
running ──超过 timeoutMs 被终止──▶ timeout（超时）
running ──调用方取消──▶ cancelled（已取消）
running ──设备从列表消失 / 离线──▶ failed（失败；stderr 注明 device lost）
running ──宿主退出──▶ cancelled（已取消）
```

- 终态不可再变更；`running` 的记录在宿主退出时统一标记 `cancelled`
- 输出超过 1 MB 的部分截断并置 `truncated=true`

**MCP 注册状态** — 枚举池 `registration_status`

```
missing（未注册：配置中无本服务条目 / 配置文件不存在）
  ──一键注册成功──▶ registered（已注册：条目存在且指向当前安装）
registered ──本服务安装路径变化（升级 / 换目录）──▶ stale（需更新）
stale ──一键注册成功──▶ registered
missing / registered / stale ──写入失败并已回滚 / 配置不可读或不可解析──▶ failed（失败，附原因）
failed ──修复后重新检测 / 重新注册──▶ missing | registered | stale
```

- 状态每次进入「MCP 接入」页时重新检测，不持久化；`registeredAt` 与 `backupPath` 随成功写入更新

**活动事件类型** — 枚举池 `activity_type`（无状态流转，为事件分类）

| code | label | 触发功能 | 载荷要点（D3 定稿） |
|------|-------|---------|-------------------|
| screenshot | 截图 | 截图（两端） | screenshotId、serial、width、height、tookMs、source |
| command | 命令 | 命令执行（两端） | commandId、serial、argv、status、exitCode、durationMs、truncated |
| input | 输入事件 | 点按 / 滑动 / 输入文字 / 按键 | inputId、type（tap / swipe / text / keyevent）、args 摘要 |
| app | 应用操作 | 安装 / 卸载 / 启动 / 停止 | action、package、ok、message |
| file | 文件传输 | 推送 / 拉取 | transferId、direction（`transfer_direction`）、local、remote、bytes、status |
| connection | 连接变化 | 配对 / 无线连接 / tcpip / 断开 / 切回 USB / 已配对设备连接 | action、host、port、serial?、ok |

事件来源取枚举池 `activity_source`：`client`（客户端）/ `mcp`（MCP 代理）。

## 4. 功能需求

> 每个功能对应 D1 应用架构的子模块编码（C-/S-/D-）与功能清单的菜单；「角色」列标出谁可以使用：开发者（桌面端）/ AI 编码代理（MCP 工具）。异常路径写触发条件与用户可见结果，错误码为暂定（D3 定稿）。

### 4.1 设备接入

#### 4.1.1 环境检测（D-01-01）— 开发者

- **输入**：无参数。触发：打开设置页、保存 adb 路径后、MCP 服务启动时、任何设备功能返回 adb 不可用后的「重新检测」。
- **处理**：按顺序探测候选：客户端设置中的 adbPath（已配置时优先）→ `ANDROID_HOME/platform-tools` → `ANDROID_SDK_ROOT/platform-tools` → PATH 中的 adb；对首个存在的候选执行 `adb version` 解析版本号；首个成功者胜出。可执行名（adb.exe / adb）与路径分隔由核心平台抽象层处理（P-07）。
- **输出**：环境结果 `{ ok, path, version, source: manual | env | path, error? }`；设置页回显路径与版本。
- **异常路径**：全部候选不存在 → `ADB_ENV_NOT_FOUND`，提示「未找到 adb：请安装 Android platform-tools，或在下方指定 adb 路径」；候选存在但执行失败或版本无法解析 → `ADB_ENV_UNUSABLE`，附候选路径与原因；探测超过 5 s → `ADB_ENV_TIMEOUT`，按不可用处理。
- **规则**：只读探测，不修改环境变量、不自动安装；MCP 服务启动时经同一探测顺序——先读客户端设置里的 adbPath（经核心平台抽象层读同一份 settings.json，读到且文件存在才用），没有再走环境变量与 PATH——不可用时所有工具返回 `ADB_ENV_NOT_FOUND` 与上述建议。

#### 4.1.2 adb 路径设置（D-01-02）— 开发者

- **输入**：用户经文件对话框选择的 adb 可执行文件绝对路径；或「恢复自动探测」。
- **处理**：校验文件存在 → 写入客户端设置 adbPath → 立即触发环境检测；「恢复自动探测」清空 adbPath 并重新探测。
- **输出**：保存结果与新的环境结果。
- **异常路径**：路径不存在或不是文件 → 不保存，提示「文件不存在」；保存后检测不可用 → 保留保存值但标红「已保存，但该路径不可用」并提供「恢复自动探测」；设置写入失败 → `CONFIG_WRITE_FAILED`，内存值生效、提示未持久化。

#### 4.1.3 设备列表（C-01-01）— 开发者 / AI 编码代理

- **输入**：无参数。
- **处理**：执行 adb-devices（`adb devices -l`），跳过表头，逐行解析 serial、state、product / model / device 字段 → 设备列表；transport 推断：serial 含 `:`（形如 ip:port）→ tcp，否则 usb（模拟器 `emulator-xxxx` 归 usb 本地传输）。每次调用实时查询，不缓存。
- **输出**：设备数组 `{ serial, state（device_state）, transport, model, product }`，按 serial 排序。
- **异常路径**：adb 不可用 → `ADB_ENV_NOT_FOUND`；命令超过 5 s → `DEVICE_LIST_TIMEOUT`；无法解析的行跳过并记录警告，不影响其余设备；adb server 首次启动导致延迟计入 5 s 内。

#### 4.1.4 设备状态实时刷新（C-01-02）— 开发者

- **输入**：订阅（桌面端主进程启动时成为首个订阅者；取消订阅）。
- **处理**：核心懒启动**单个** `adb track-devices` 长驻进程（全局一个，不分设备），按帧解析（每帧 = 当前完整设备列表，帧长 4 位十六进制、负载可能跨多行，按帧长拼回后逐行取 `serial state` 事件；经典格式无帧头时逐行处理），与 adb-devices 的型号信息合并后以事件总线广播增量（added / removed / changed）；进程意外退出按退避重启（1 s、2 s、5 s、10 s、30 s 上限，连续失败 5 次暂停并广播「跟踪不可用」，环境检测通过后恢复）；最后一个订阅者离开后停止进程。生命周期与清理见 7.4。
- **输出**：设备变化事件 `{ kind: added | removed | changed, device }`；侧栏列表即时更新；未授权设备显示引导文案「请在设备上允许 USB 调试」。
- **异常路径**：adb 不可用 → 不启动，列表状态为「未跟踪」，环境恢复后自动启动；解析失败的行忽略；重启期间列表以最近一次 adb-devices 结果显示并标注「正在重连跟踪」。

#### 4.1.5 当前设备切换（C-01-03）— 开发者

- **输入**：serial。
- **处理**：serial 在列表中 → 设为当前设备（界面态）→ 若 rememberLastDevice 开启则写入客户端设置 lastSerial；控制台各页切换到该设备：前一设备的日志会话停止、命令历史切换为目标设备的会话内列表；设备非 `device` 状态时允许选中但控制台按状态禁用操作并给出提示。
- **输出**：当前设备变化事件；各页刷新。
- **异常路径**：serial 不在列表 → 忽略并提示「设备已不在线」；启动时记忆的设备不在线 → 回退为未选中，控制台显示「请选择设备」；状态为 `unauthorized` → 控制台显示引导；`offline` → 显示「设备离线，重新连接后自动刷新」。

#### 4.1.6 设备详情（C-01-04）— 开发者 / AI 编码代理

- **输入**：serial。
- **处理**：执行 adb-props（`adb -s <serial> shell getprop`），逐行解析 `[key]: [value]`（解析前归一 Windows 换行）→ 设备属性集合；由共享核心按键名给每条属性标注两项派生信息：键命中常见属性清单的附中文名 label（其余不附），每条属性按键名归入一个分组 group（先匹配者优先）；提炼常用字段：型号（ro.product.model）、品牌（ro.product.brand）、Android 版本（ro.build.version.release）、SDK 级（ro.build.version.sdk）、分辨率（`wm size` 单独一次调用）。
- **输出**：`{ 常用字段, properties: [{ key, value, label?, group }] }`；properties 里带中文名的常见属性在前（按清单顺序），其余保持设备返回顺序；MCP 工具返回时每项不带 `group`（D3）。
- **标注规则**：属性集合以设备实际返回为准，缺失的常见属性不占位；原始键与值原样保留，中文名只是附加信息、不替代键名；常见属性是一份有界清单（AOSP 通用属性 + 主流厂商的 ROM 版本属性，登记在 MCP 契约），清单外的属性不翻译；每条属性恰属一个分组，分组集合见枚举池 `property_group`；标注只在共享核心做一次：桌面端用中文名与分组，MCP 工具返回时只保留中文名（D3）。
- **异常路径**：设备离线 → `DEVICE_STATE_OFFLINE`；未授权 → `DEVICE_STATE_UNAUTHORIZED`；命令超过 5 s → `DEVICE_PROPS_TIMEOUT`；属性为空 → 返回空集合并提示「未读取到属性」。

#### 4.1.7 无线调试配对（C-02-01）— 开发者 / AI 编码代理

- **输入**：配对方式 `method`（枚举池 `pairing_method`）。配对码方式：配对地址 host:port + 六位配对码。二维码方式（仅开发者）：名称（默认电脑主机名，≤ 32 字符）；密码由客户端生成（六位数字）。
- **处理**（配对码方式）：校验地址与配对码格式 → 若已有配对流程进行中则拒绝 → 新建配对流程（`idle` → `pairing`）→ 执行 adb-pair（`adb pair <host>:<port>`，配对码经 stdin 传入）→ 解析输出：「Successfully paired to」→ `paired`；「Failed:」→ `failed` 附原因 → 发布活动事件 `connection`（action=pair）。
- **处理**（二维码方式）：生成名称与密码 → 渲染二维码 `WIFI:T:ADB;S:<名称>;P:<密码>;;`（只在向导内展示）→ 流程进入 `waiting`，同时经无线服务发现（4.1.9）监听 `_adb-tls-pairing._tcp` 服务（≤ 120 s，可取消）→ 发现首个配对服务后以其 host:port 与该密码执行 adb-pair → `paired` / `failed`；等待超时 → 回到 `idle` 并提示「未发现设备，请确认手机已扫码且与电脑在同一 Wi-Fi」。
- **输出**：配对流程 `{ method, state（pairing_status）, host, port, error? }`；二维码方式另返回二维码内容供渲染。
- **异常路径**：地址格式错误 / 配对码非六位数字 → `DEVICE_PAIR_INVALID_ARG`，不发命令；「Failed: Wrong password」或配对码错误 → `DEVICE_PAIR_CODE_INVALID`「配对码错误，请核对设备上的六位码」；超过 15 s → `DEVICE_PAIR_TIMEOUT`；连接被拒或网段不通 → `DEVICE_PAIR_UNREACHABLE`「无法连接配对地址，请确认电脑与设备在同一 Wi-Fi、设备已开启无线调试」；已有流程进行中 → `DEVICE_PAIR_BUSY`；等待扫码超时 → 不报错，回 `idle` 并附提示。配对码 / 密码不进 argv、不进日志、不进活动事件、不进任何持久化。

#### 4.1.8 配对后连接（C-02-02）— 开发者 / AI 编码代理

- **输入**：连接地址 host:port（开发者端在配对流程内可省略，由自动发现预填）；别名可选。
- **处理**：配对流程 `paired` → `discovering`：经无线服务发现（4.1.9）查找 `_adb-tls-connect._tcp` 服务（≤ 5 s），优先与配对 IP 相同者，取到则预填连接地址 → `connecting` → 执行 adb-connect（`adb connect <host>:<port>`）→ 解析「connected to」→ 等待以 `host:port` 为 serial、transport=tcp 的设备出现在列表（轮询 ≤ 5 s）→ 流程以设备 `device` 结束；开发者端：连接成功后**自动**保存已配对设备（alias 取设备型号，取不到则 host:port；host、port = 连接地址；connectionMode=wireless_pairing；pairedAt = 配对成功时间；同一 host:port 已存在则更新）→ 活动事件 `connection`（action=connect）。发现不到连接端口不失败：停在 `paired`，由用户手填地址后进入 `connecting`。
- **输出**：连接结果与设备；开发者端另返回是否已保存已配对设备。
- **异常路径**：「failed to connect」→ `DEVICE_CONNECT_FAILED`；超过 15 s → `DEVICE_CONNECT_TIMEOUT`；「failed to authenticate」（未配对）→ `DEVICE_CONNECT_UNPAIRED`「请先完成配对」；连接成功但设备 5 s 内未达 `device` 状态 → 返回成功并附提示「设备尚未上线，稍后自动刷新」；自动保存失败 → 不影响连接，提示未保存。

#### 4.1.9 无线服务发现（C-02-03）— 开发者 / AI 编码代理

- **输入**：服务类型（`pairing` 配对服务 / `connect` 连接服务，或两者）；最长等待时长（默认 5 s；二维码配对场景 ≤ 120 s）；可取消。
- **处理**：在共享核心内以 UDP 组播（`224.0.0.251:5353`，Node `dgram`）发送 mDNS PTR 查询，监听应答，解析 PTR / SRV / TXT / A 记录，按服务名去重；「等待首个」模式（二维码配对）首个结果到达即返回，「窗口」模式（取连接端口 / 刷新端口）窗口结束返回全部。不使用 `adb mdns services`（Windows 上 adb 的 mDNS 依赖 Apple Bonjour，普遍不可用）。
- **输出**：mDNS 服务条目数组 `{ name, serviceType, host, port }`。
- **异常路径**：套接字创建失败 / 组播加入失败（无网络、防火墙拦截）→ 返回空数组并附 `unavailable: true` 与提示「无法监听局域网发现服务，请手动输入地址」，不视为错误；用户取消 → 立即返回已发现的部分。
- **规则**：发现是尽力而为，任何调用方都不得把「发现不到」当作失败；结果不持久化。

#### 4.1.10 切换到 TCP 端口（C-03-01）— 开发者 / AI 编码代理

- **输入**：serial（USB 设备）；port（默认 5555，范围 1024–65535）。
- **处理**：校验设备 state=device 且 transport=usb → 执行 adb-tcpip（`adb -s <serial> tcpip <port>`）→ 等待设备从列表消失并以同一 serial 重新出现（轮询 ≤ 10 s；期间设备重启 adbd）→ 返回。中间态（切换中 / 等待重新出现）为过程数据，仅在开发者表单显示进度；终态落到设备 `device_state` → 活动事件 `connection`（action=tcpip）。
- **输出**：`{ ok, serial, port }`。
- **异常路径**：目标不是 USB 设备或不在 `device` 状态 → `DEVICE_TCPIP_NOT_USB`「只能对已授权的 USB 设备切换端口」；命令非零退出 → `DEVICE_TCPIP_FAILED` 附输出；设备 10 s 内未重新出现 → `DEVICE_TCPIP_REAPPEAR_TIMEOUT`「设备未以无线方式重新出现，请确认手机 IP 后使用无线连接」；命令超过 10 s → `DEVICE_TCPIP_FAILED`（timeout）。

#### 4.1.11 无线连接（C-03-02）— 开发者 / AI 编码代理

- **输入**：host:port。
- **处理**：执行 adb-connect → 解析结果 → 等待设备出现（≤ 5 s）；开发者端连接成功后可保存为已配对设备 → 活动事件 `connection`（action=connect）。
- **输出**：连接结果与设备。
- **异常路径**：地址格式错误 → `DEVICE_CONNECT_INVALID_ARG`；「failed to connect」→ `DEVICE_CONNECT_FAILED`；超过 15 s → `DEVICE_CONNECT_TIMEOUT`；「failed to authenticate」→ `DEVICE_CONNECT_UNPAIRED`。

#### 4.1.12 断开无线设备 / 切回 USB（C-03-03）— 开发者 / AI 编码代理

- **输入**：断开：host:port 或「全部」；切回：serial（当前为无线）。
- **处理**：断开执行 adb-disconnect（`adb disconnect [<host>:<port>]`），全部时省略参数；切回执行 adb-usb（`adb -s <serial> usb`），设备随后从列表消失并提示重新插线 → 活动事件 `connection`（action=disconnect / usb）。
- **输出**：操作结果；列表刷新。
- **异常路径**：断开未连接的地址 → adb 回复「not connected」→ 视为幂等成功；切回 USB 失败 → `DEVICE_USB_SWITCH_FAILED` 附输出。

#### 4.1.13 已配对设备（D-02-01）— 开发者

- **输入**：新建 / 编辑：id（编辑 / 删除时）、alias（可空，≤ 32 字符）、host、port（1–65535，**连接端口**）、connectionMode（枚举池 `connection_mode` 的 wireless_pairing / wireless_tcpip）；刷新端口：id。配对并连接成功后的自动写入不需要输入（见 4.1.8）。
- **处理**：校验 → 持久化到客户端配置（用户目录，单文件列表）；「刷新端口」经无线服务发现（4.1.9）查找与该设备 host 相同的 `_adb-tls-connect._tcp` 服务，取到则回写 port 并返回新端口。
- **输出**：已配对设备数组（含每台的在线状态：host:port 等于某在线 tcp 设备的 serial → 在线，否则离线；在线状态实时计算、不存储）；刷新端口结果。
- **异常路径**：host 格式或端口越界 → `PROFILE_VALIDATE_FAILED`；设备不存在（编辑 / 删除）→ `PROFILE_NOT_FOUND`，刷新列表；文件损坏 → `CONFIG_STORE_CORRUPT`，备份损坏文件后以空列表重建并提示；刷新端口未发现 → 不报错，返回 `updated: false` 并提示「未发现设备，请确认设备已开启无线调试，或手动修改端口」。
- **规则**：已配对设备是用户配置，不随设备状态变化；**只存连接地址**，配对端口与凭据永不持久化（凭据由 adb 保存，ADR-006）；别名不要求唯一，以 id 为键；删除记录只移除记录，不取消设备侧配对；同一 host:port 只保留一条（自动写入按 host:port 去重）。

#### 4.1.14 连接已配对设备（D-02-02）— 开发者

- **输入**：已配对设备 id。
- **处理**：读取记录 → 若该 host:port 已是在线设备则直接切换为当前设备、不发命令；否则执行 adb-connect → 成功后更新 lastConnectedAt → 活动事件 `connection`（action=connect）。
- **输出**：连接结果与更新后的记录。
- **异常路径**：同 4.1.11；记录不存在 → `PROFILE_NOT_FOUND` 并刷新列表；连接失败时提示「核对 IP 与端口是否变化，可刷新端口或编辑」。

### 4.2 设备操控

#### 4.2.1 截图（C-04-01）— 开发者 / AI 编码代理

- **输入**：serial。开发者另有「保存截图」：本地目标路径（文件对话框）。
- **处理**：执行 adb-screencap（`adb -s <serial> exec-out screencap -p`），以**二进制**收集 stdout → 校验 PNG 签名并从 IHDR 读宽高 → 生成截图（id、serial、width、height、bytes、takenAt、source、tookMs=核心侧耗时）→ 发布活动事件 `screenshot`。双投递（P-05）：开发者端在控制台显示并可保存；代理端以 MCP image 内容返回代理，同时经本地同步通道推送事件到客户端（在线时显示在活动流水与截图墙；离线时静默）。
- **输出**：截图（开发者：画面 + 尺寸 / 时间 / 耗时；代理：image 内容 + 元数据）。
- **异常路径**：设备离线 / 未授权 → `DEVICE_STATE_OFFLINE` / `DEVICE_STATE_UNAUTHORIZED`；超过 10 s → `SCREENSHOT_TIMEOUT`；输出不是合法 PNG（设备返回了错误文本）→ `SCREENSHOT_INVALID`，附原始前 200 字节供排查；本地保存失败（路径不可写）→ 截图已在界面显示，提示「保存失败」`SCREENSHOT_SAVE_FAILED`；同步通道不可达 → 静默，不影响返回。
- **性能**：时延目标见 7.1。

#### 4.2.2 点按 / 滑动（C-04-02）— 开发者 / AI 编码代理

- **输入**：点按 `{ x, y }`；滑动 `{ fromX, fromY, toX, toY, durationMs（默认 300，50–5000） }`；开发者端为截图画布上的像素坐标。
- **处理**：开发者端画布坐标按最近一次截图尺寸等比换算为屏幕坐标（screenX = canvasX × screenshot.width / canvas.width）→ 校验坐标在屏幕范围内 → 执行 adb-input（`input tap` / `input swipe`）→ 生成输入事件 → 活动事件 `input`。开发者端「操作后自动刷新截图」开关默认开。
- **输出**：执行结果；开发者端回显坐标。
- **异常路径**：坐标越界 → `INPUT_OUT_OF_RANGE`「坐标超出屏幕范围（宽×高）」；无截图尺寸且未取到 `wm size` → 先取 `wm size` 再校验，取不到则放行；命令非零退出 → `INPUT_FAILED`；设备离线 → 同 4.2.1。
- **规则**：坐标以屏幕物理像素为单位；滑动时长越界 → 校验失败。

#### 4.2.3 输入文字 / 按键（C-04-03）— 开发者 / AI 编码代理

- **输入**：输入文字：text（ASCII 可打印字符，≤ 1024 字符）；按键：key（公共枚举 `android_keycode` 的常用键 code，或 0–300 的数字键码）。
- **处理**：文字校验字符范围 → 转义（空格 → `%s`，shell 特殊字符加反斜杠）→ `input text '<escaped>'`；按键 `input keyevent <code>` → 输入事件 → 活动事件 `input`。
- **输出**：执行结果。
- **异常路径**：含非 ASCII 字符 → `INPUT_TEXT_ASCII_ONLY`「v1 仅支持 ASCII 文本，中文输入需设备端输入法」；空文本 → 校验失败；未知按键名 / 键码越界 → `INPUT_KEY_UNKNOWN`，列出可用键；命令非零退出 → `INPUT_FAILED`。
- **规则**：转义后的命令以参数数组传给执行器，不经宿主 shell 二次解释。

#### 4.2.4 应用列表（C-05-01）— 开发者 / AI 编码代理

- **输入**：serial；scope：third_party（默认）/ all；keyword（包名子串，可选）。
- **处理**：执行 adb-pm（`pm list packages -3` 或 `pm list packages`，系统应用判定用 `pm list packages -s` 的集合）→ 对每个包执行 `dumpsys package <pkg>` 解析 versionName / versionCode / enabled（并发 4，整体上限 20 s）→ 应用列表（name v1 取包名）；列表结果 30 s 内复用，开发者页内刷新可强制；另提供按需的单应用显示名解析（`core.apps.label`）：`pm path <pkg>` 取 base.apk → `adb pull` 到系统临时目录（用完即删）→ 解析 ZIP 中央目录与 AndroidManifest（AXML）取 label 属性——字面量直接返回，资源引用则解析 resources.arsc（默认配置，无默认取任意配置）→ 返回 `{ package, name }`（整体 30 s、APK 上限 300 MB）。
- **输出**：应用数组 `{ package, name, versionName, versionCode, system, enabled }` + `partial` 标记；按需显示名返回 `{ package, name }`。
- **异常路径**：设备离线 / 未授权 → 同上；整体超过 20 s → 返回已解析部分并 `partial=true`（`APP_LIST_PARTIAL`）；单包解析失败 → 该包版本字段为空但保留在列表；显示名：应用不存在 / 无 APK → APP_LABEL_NOT_FOUND，拉取失败 → APP_LABEL_FAILED，超上限 / 格式不合 / 解析不出 → APP_LABEL_PARSE_FAILED，超时 → APP_LABEL_TIMEOUT。
- **规则**：应用列表的 name 取包名（D2-9）；显示名改为**按需单个**解析（D2-17）——用户点按行内入口后由核心解析（拉取 + 纯 JS ZIP/AXML/ARSC，不依赖 SDK build-tools），渲染层会话缓存、不持久化，解析失败回退包名并提示；不自动批量获取（D0 R-N1）。

#### 4.2.5 安装应用 / 卸载应用（C-05-02）— 开发者 / AI 编码代理

- **输入**：安装：本地 APK 绝对路径（开发者可多选）、replace（默认 true，覆盖安装并保留数据）；卸载：package。
- **处理**：安装：校验文件存在且为 .apk → `adb -s <serial> install [-r] <apk>` → 解析「Success」/「Failure [INSTALL_FAILED_*]」；adb 不提供进度，界面显示「安装中（文件名）」进行中态与耗时；卸载：`adb -s <serial> uninstall <pkg>` → 活动事件 `app`（action=install / uninstall）。
- **输出**：`{ ok, package?, message, durationMs }`。
- **异常路径**：APK 不存在 / 不可读 / 非 .apk → `APP_INSTALL_NOT_FOUND`（本地）；`INSTALL_FAILED_UPDATE_INCOMPATIBLE` → 「签名与已安装版本不一致，请先卸载」；`INSTALL_FAILED_INSUFFICIENT_STORAGE` → 「设备存储不足」；`INSTALL_FAILED_VERSION_DOWNGRADE` → 「安装包版本低于已安装版本」；超过 120 s → `APP_INSTALL_TIMEOUT`「安装超时，设备可能仍在安装」；卸载未安装的包 / 系统应用 → `APP_UNINSTALL_FAILED` 附原因。
- **规则**：长耗时操作必须有进行中状态与结果提示（栈规约）。

#### 4.2.6 启动应用 / 停止应用（C-05-03）— 开发者 / AI 编码代理

- **输入**：启动：package，可选 component（`pkg/activity`）；停止：package。
- **处理**：启动：无 component 时解析 launcher activity（`cmd package resolve-activity --brief <pkg>` 取最后一行）→ `am start -n <component>` → 解析输出中的「Error」/「Exception」；停止：`am force-stop <pkg>` → 活动事件 `app`（action=start / stop）。
- **输出**：`{ ok, component?, message }`。
- **异常路径**：包未安装 → `APP_START_NOT_FOUND`；无 launcher activity 且未指定 component → `APP_START_NO_LAUNCHER`「该应用没有可启动的入口界面，请指定组件」；启动异常（SecurityException 等）→ `APP_START_FAILED` 附原始输出；停止不存在的包 → adb 静默成功，视为幂等。

#### 4.2.7 文件浏览（C-06-01）— 开发者 / AI 编码代理

- **输入**：serial；path（默认 `/sdcard`）。
- **处理**：执行 adb-files（`shell ls -la <path>`）→ 逐行解析权限位、大小、日期时间、名称（名称含空格取行尾剩余部分）；目录判定：权限位首字符 `d` → 文件条目数组。
- **输出**：`{ path, entries: FileEntry[] }`。
- **异常路径**：路径不存在 → `FILE_PATH_NOT_FOUND`；权限不足（需要 root）→ `FILE_PATH_PERMISSION_DENIED`「该目录需要 root 权限，v1 不提供提权」；path 是文件 → 提示「不是目录」；无法解析的行跳过。

#### 4.2.8 推送文件（C-06-02）— 开发者 / AI 编码代理

- **输入**：serial；local（文件或目录绝对路径，开发者可多选）；remoteDir（设备目录）。
- **处理**：校验本地存在 → `adb -s <serial> push <local> <remoteDir>` → 解析进度行与「pushed」结尾行 → 文件传输（direction=push、bytes、status）→ 活动事件 `file`。
- **输出**：文件传输；开发者端进度条。
- **异常路径**：本地路径不存在 → `FILE_LOCAL_NOT_FOUND`；目标目录不存在 → `FILE_PUSH_FAILED`「目标目录不存在」；存储不足 → `FILE_PUSH_FAILED`；超时（60 s + 1 s/MB）→ `FILE_TRANSFER_TIMEOUT`；设备离线 → 同上。

#### 4.2.9 拉取文件（C-06-03）— 开发者 / AI 编码代理

- **输入**：serial；remotePath；localDir。
- **处理**：`adb -s <serial> pull <remote> <localDir>` → 同上解析；direction=pull → 活动事件 `file`。
- **输出**：文件传输；开发者端进度。
- **异常路径**：远端不存在 / 权限不足 → 同 4.2.7 对应码；本地目录不可写 → `FILE_LOCAL_UNWRITABLE`；超时同上。

#### 4.2.10 命令执行（C-07-01）— 开发者 / AI 编码代理

- **输入**：serial；command（shell 命令字符串，≤ 4096 字符）；timeoutMs（默认 30 000，范围 1 000–600 000）。
- **处理**：新建命令记录（`running`）→ 执行 adb-shell（`adb -s <serial> shell <command>`，非交互、stdout / stderr 分离）→ 流式读取并在结束 / 超时 / 取消时落终态 → 发布活动事件 `command`。stdout / stderr 各保留前 1 MB，超出截断并 `truncated=true`。开发者端终端实时显示并可取消；代理端同步等待返回（超过 MCP 侧上限由调用方超时，记录仍会落终态）。
- **输出**：命令记录 `{ id, serial, argv, stdout, stderr, exitCode, startedAt, durationMs, status（command_status）, source, truncated }`。
- **异常路径**：超过 timeoutMs → 终止进程，status=`timeout`，提示「命令超过 N 秒未结束，已终止」；调用方取消 → `cancelled`；设备从列表消失 / 离线 → 终止并 status=`failed`，stderr 注明 device lost；adb 自身错误（「error: device not found」等）→ `failed` 且 stderr 含原文；命令为空 → 校验失败；每设备排队已满 → `COMMAND_QUEUE_FULL`（见 7.3）。
- **规则**：不拦截危险命令（开发者工具定位），以超时与取消兜底；命令以参数数组传递给执行器。

#### 4.2.11 命令历史（C-07-02）— 开发者

- **输入**：当前设备；操作：查看某条 / 重跑 / 清空。
- **处理**：会话内按设备保存命令记录列表（内存，每设备最多 200 条，超出丢最旧）；重跑 = 以原 argv 与 timeoutMs 新建一条记录；清空 = 删除该设备的会话内列表。
- **输出**：列表与详情。
- **异常路径**：无（纯内存）；重跑时设备离线 → 按 4.2.10 的异常处理。
- **规则**：不持久化；与活动流水中的命令事件通过命令记录 id 关联。

#### 4.2.12 实时日志（C-08-01）— 开发者（长驻订阅）/ AI 编码代理（有界读取）

- **输入**：serial；开发者：开始 / 停止；代理：maxLines（默认 200，上限 1 000）与 durationMs（默认 2 000，上限 5 000）、filters。
- **处理**：新建日志会话 → 启动 `adb -s <serial> logcat -v time` 长驻进程（tag / level / pid 作为 logcat 参数传入）→ 逐行解析为日志行 → 关键字在核心内匹配 → 批量推送（每 100 ms 或 50 行一批）并写入会话环形缓冲（默认 5 000 行）。代理端读取至 maxLines 或 durationMs 后停止进程并返回行数组。每设备 1 个活跃会话，新会话替换旧会话。背压见 7.2，生命周期见 7.4。
- **输出**：日志会话 + 日志行流（开发者）/ 日志行数组（代理）。
- **异常路径**：设备离线 → 进程退出 → 会话 endedAt 置位、endReason=device_lost；logcat 启动失败 → `LOGCAT_START_FAILED`；代理读取 0 行 → 返回空数组（非错误）；缓冲溢出 → 丢最旧并累计 droppedLines（界面显示「已丢弃 N 行」）。

#### 4.2.13 日志过滤（C-08-02）— 开发者 / AI 编码代理

- **输入**：levelMin（公共枚举 `log_level`：V / D / I / W / E / F）；tags（`tag` 或 `tag:level` 列表）；pid；keyword。
- **处理**：条件变化 → 核心重建 logcat 参数（tag / level / pid）并重启会话进程或热更新过滤（D3 定）；keyword 核心内包含匹配；清屏为纯界面操作。
- **输出**：更新后的日志会话 filters；界面行过滤生效。
- **异常路径**：非法级别 → 校验失败；keyword 为空 → 忽略；过滤后无行 → 空态「当前过滤条件下暂无日志」。

### 4.3 AI 工具协同

#### 4.3.1 注册状态（S-01-01）— 开发者

- **输入**：无（检测 ZCode / Cursor / Codex 全部三家，枚举池 `ai_tool`）。
- **处理**：按工具适配器定位配置文件（`{kb.service-pool}` §3：ZCode `~/.zcode/cli/config.json` 的 `mcp.servers.<服务名>`；Cursor `~/.cursor/mcp.json` 的 `mcpServers.<服务名>`；Codex `~/.codex/config.toml` 的 `[mcp_servers.<服务名>]`；实现前按官方文档复核 A-5）→ 读取并解析 → 查找本服务条目 → 与当前安装（`{slots.mcp_bin}` 绝对路径 + Node 可执行路径）比对 → 得出注册状态（`registration_status`）。
- **输出**：每工具一条 MCP 注册 `{ tool, configPath, exists, status, command, args, detectedAt, error? }`。
- **异常路径**：文件不存在 → `missing`（不是错误）；文件不可读 → `failed`（`MCPREG_CONFIG_UNREADABLE`）；JSON / TOML 解析失败 → `failed`（`MCPREG_CONFIG_INVALID`）并提示路径，此时禁止写入；条目存在但 command / args 与当前安装不一致 → `stale`。

#### 4.3.2 一键注册（S-01-02）— 开发者

- **输入**：tools（勾选的目标工具子集）。
- **处理**：对每个工具依次：定位系统 Node 可执行文件绝对路径（PATH 中的 `node`；Windows 下为 node.exe）→ 若配置文件存在则先生成带时间戳的备份（`<原文件名>.bak-<yyyyMMddHHmmss>`）→ 解析原文件（失败则中止该工具，不写）→ 只新增或更新本服务条目，保留其他所有内容：ZCode `{"command": "<node>", "args": ["<mcp.js 绝对路径>"]}`（只写这两个键，不写 cwd / env / timeoutMs / enabled / type，避免 schema 风险）；Cursor `mcpServers` 下同形；Codex `[mcp_servers.<服务名>]` 的 `command` / `args` → 写入前校验新内容可解析 → 原子写入（临时文件 + 替换）→ 重新解析校验 → 成功记 registered 与 backupPath；任一步失败 → 从备份回滚 → `failed`。
- **输出**：每工具结果 `{ tool, status（registration_status）, configPath, backupPath?, error? }`。
- **异常路径**：配置文件不存在（工具未安装）→ 不创建文件，状态保持 `missing`，提示「未检测到该工具的配置文件，可用导出片段手工添加」（待复核 D2-6）；未找到 Node → `MCPREG_NODE_NOT_FOUND`「未找到 Node.js，请安装 Node 22+ 后重试」；备份失败 → 中止不写 `MCPREG_BACKUP_FAILED`；写入失败（权限 / 占用）→ 回滚 `MCPREG_WRITE_FAILED`；写入后校验失败 → 回滚 `MCPREG_VALIDATION_FAILED`。
- **规则**：P-04 写前备份、只增改本服务条目、写入前校验可解析、失败回滚；重复注册为幂等覆盖（每次生成新备份）。

#### 4.3.3 导出配置片段（S-01-03）— 开发者

- **输入**：tool。
- **处理**：按工具格式生成本服务条目的片段：ZCode `{"mcp":{"servers":{"<服务名>":{"command":"<node>","args":["<mcp.js>"]}}}}`；Cursor `{"mcpServers":{"<服务名>":{…}}}`；Codex `[mcp_servers.<服务名>]\ncommand = "<node>"\nargs = ["<mcp.js>"]`；与一键注册写入内容一致。
- **输出**：片段文本（复制到剪贴板 / 保存为文件）。
- **异常路径**：未找到 Node → 片段中 command 以 `<node 路径>` 占位并提示；其余无。

#### 4.3.4 活动流水（S-02-01）— 开发者

- **输入**：事件来源：桌面端本地事件总线 + 本地同步通道收到的 MCP 事件；筛选：source（`activity_source`）、type（`activity_type`）、serial、时间范围。
- **处理**：接收活动事件 → 追加到会话内时间线（环形，默认 2 000 条）→ 渲染；点击命令类事件 → 按命令记录 id 取会话内详情，不存在则显示事件载荷摘要。
- **输出**：时间线视图、筛选结果、命令详情。
- **异常路径**：同步通道事件格式非法 → 丢弃并计数；客户端刚上线错过的事件不补发（尽力而为，ADR-012）；清空 → 清空时间线，不影响截图墙。
- **规则**：只读视图，会话内内存态，不持久化。

#### 4.3.5 截图墙（S-02-02）— 开发者

- **输入**：两端来源的截图事件。
- **处理**：每张截图以缩略图入墙（环形，默认 200 张；原图字节内存配额 100 MB，超出丢最旧）→ 点击看大图 → 保存到本地 / 删除。
- **输出**：墙视图、大图、保存结果。
- **异常路径**：配额满 → 丢最旧并提示；保存失败 → 提示。
- **规则**：不持久化；客户端离线期间的代理截图不补发。

### 4.4 客户端设置

#### 4.4.1 客户端设置（D-03）— 开发者

- **输入**：上次设备记忆开关（rememberLastDevice，默认开）；同步通道状态与关于为只读。
- **处理**：读写客户端设置（adbPath、locale、lastSerial、hubPort、rememberLastDevice）；hubPort 由桌面端启动时生成并写入用户目录的发现文件（P-09）；界面语言 v1 固定 `zh-CN`（公共枚举 `locale`，字段预留）；「在线代理数」为当前连接到本地同步通道的 MCP 服务个数。
- **输出**：设置回显；通道状态（端口、在线代理数）。
- **异常路径**：设置文件损坏 → `CONFIG_STORE_CORRUPT`，备份损坏文件后以默认值重建并提示；写入失败 → `CONFIG_WRITE_FAILED`，内存值生效并提示未持久化。
- **规则**：只持久化用户配置，不持久化设备状态（P-03）。

## 5. 对接系统与数据映射（T6 / T7 / T8）

### 5.1 对接系统（T6）

| 对接系统 | 标识（`{kb.service-pool}`） | 方向 | 方式 | 说明 |
|---------|--------------------------|------|------|------|
| adb 命令行 | adb-version / adb-devices / adb-track / adb-connect / adb-disconnect / adb-pair / adb-tcpip / adb-usb / adb-shell / adb-screencap / adb-input / adb-props / adb-pm / adb-install / adb-am / adb-files / adb-logcat | 出站 | 共享核心经执行器抽象 spawn；可注入 fake | 唯一的外部命令行依赖；二进制输出（截图、pull 的进度）与文本输出分开处理 |
| mDNS 组播（无线服务发现） | mdns-query（v1.2 新增） | 出站查询 / 入站应答 | UDP `224.0.0.251:5353`，共享核心内以 Node `dgram` 自实现，套接字可注入 fake | 不依赖 `adb mdns services`；受防火墙 / 路由器隔离影响，发现不到回退手动输入 |
| MCP stdio 传输 | mcp-stdio | 入站（AI 工具 → MCP 服务） | JSON-RPC 2.0 over stdin / stdout | stdout 只写协议流量，日志走 stderr |
| 本地同步通道 | mcp-hub | 出站（MCP 服务 → 桌面端，尽力而为） | loopback WebSocket + token | 推送活动事件；连不上即跳过 |
| AI 工具配置文件 | tool-zcode / tool-cursor / tool-codex | 读 / 写（仅一键注册） | 文件系统，写前备份 | ZCode 配置在 `mcp.servers`，schema 严格，只写 command / args |

### 5.2 数据映射规则（T7）

| 来源输出 | 目标对象 | 映射规则 |
|---------|---------|---------|
| `adb devices -l` 行：`serial state transport_id:N product:P model:M device:D` | 设备 | serial=第 1 列；state → `device_state`（adb 原生 device / offline / unauthorized / recovery 一一对应）；model=第 1 列之后 `model:` 字段；transport：serial 含 `:` → tcp，否则 usb；connectionMode：usb 设备 → usb；tcp 设备查已配对设备命中则取其 connectionMode，未命中默认 wireless_tcpip（待复核 D2-10） |
| `adb shell getprop` 行：`[key]: [value]` | 设备属性 | 正则 `^\[(.+)\]: \[(.*)\]$`，CRLF 归一后解析，值跨多行的属性从开头一行拼到以 `]` 收尾的行为止、换行原样保留（2026-12-10 代码阶段回写）；`wm size` 的 `Physical size: WxH` 作为分辨率；标注：key 命中常见属性清单 → label = 清单登记的中文名，否则无 label；group = 分组规则首个命中项的 code，都不命中为 `other`；输出顺序 = 常见属性在前（清单顺序），其余保持设备返回顺序 |
| `pm path <pkg>` + `adb pull` base.apk | 应用显示名 | ZIP 中央目录 → AndroidManifest（AXML）的 label 属性（字面量或资源引用）→ resources.arsc 按默认配置解析字符串；APK 用完即删（2026-12-10 增量） |
| `pm list packages` 行：`package:<pkg>` | 应用 | 包名集合；`-s` 集合内 → system=true；versionName / versionCode / enabled 取自 `dumpsys package <pkg>` 中 `versionName=` / `versionCode=` / `enabled=` 行；name=package（v1） |
| `ls -la` 行：`drwxrwx--x 2 root sdcard 4096 2026-12-01 10:00 Name` | 文件条目 | 按空白切分前 7 段为固定列，第 8 段起整体为名称；首字符 `d` → isDir；size 为字节数（目录为 0 记录原值） |
| `exec-out screencap -p` stdout（二进制） | 截图 | 以 Buffer 收集；校验 PNG 签名（`89 50 4E 47`）；宽高取 IHDR（偏移 16 / 20，大端 uint32）；元数据记录 tookMs |
| `input tap/swipe/text/keyevent` | 输入事件 | argv 原样存入 args；type=tap / swipe / text / keyevent |
| `adb push / pull` 输出 | 文件传输 | 结尾行 `N file(s) pushed. X bytes in Y s` / `pulled` → bytes；进度行 `[ 42%] path` 只驱动界面进度 |
| `adb shell <cmd>` stdout / stderr / exitCode | 命令记录 | 原样收集（各 ≤ 1 MB）；exitCode 0 → succeeded，非 0 → failed |
| `logcat -v time` 行：`MM-DD HH:MM:SS.mmm PID L Tag: message` | 日志行 | 正则 `^(\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+([VDIWEF])\s+(.*?)\s*: (.*)$`；level → 公共枚举 `log_level` |
| `adb pair` 输出 | 配对流程 | 含 `Successfully paired` → paired；含 `Failed` → failed（按文本细分原因码） |
| `adb connect` 输出 | 配对流程 / 设备 | 含 `connected to` → 成功；含 `failed` → 失败原因 |
| mDNS 应答（PTR / SRV / TXT / A） | mDNS 服务条目 | 服务类型 `_adb-tls-pairing._tcp` / `_adb-tls-connect._tcp` → serviceType；port 取 SRV；host 取 A 记录，缺则取应答源地址；同一服务名多次应答去重；解析失败的报文丢弃不报错 |
| `install / uninstall` 输出 | 执行结果 | `Success` → ok；`Failure [REASON]` → ok=false，REASON 映射为用户可读提示 |
| ZCode / Cursor / Codex 配置文件 | MCP 注册 | 读取：定位条目并比对 command / args；写入：见 4.3.2 |

### 5.3 幂等与重复处理策略（T8）

| 操作 | 重复调用的结果 | 策略 |
|------|--------------|------|
| 一键注册（同一工具） | 条目被相同内容覆盖；每次生成新备份；状态 registered | 幂等 |
| 无线连接 / 连接已配对设备（已连接） | adb 回复「already connected」→ 视为成功；已配对设备已在线时不发命令直接切换 | 幂等 |
| 断开（未连接） | adb 回复「not connected」→ 视为成功 | 幂等 |
| 强制停止（未运行 / 未安装） | adb 静默成功 | 幂等 |
| 安装（replace=true） | 覆盖安装，结果一致 | 幂等（数据保留） |
| 卸载（未安装） | 失败 | 非幂等，提示 |
| 截图 / 点按 / 滑动 / 输入 / 命令执行 | 每次都是新的操作记录 | 天然非幂等，不做去重 |
| 同步通道推送 | 至多一次，不重试 | 尽力而为 |
| 活动事件 | id 唯一，不去重 | — |

## 6. 查询筛选与导出（T4 / T5）

### 6.1 查询与筛选（T4）

| 列表 | 筛选维度 | 排序 / 分页 |
|------|---------|------------|
| 设备列表 | 无（显示全部在线设备） | 按 serial；不分页 |
| 系统属性（设备详情） | 关键字（客户端，即时；匹配中文名、键名、值） | 带中文名的常见属性在前（清单顺序），其余按键名分组、组内按键名升序（界面排序）；不分页（千级以内） |
| 应用列表 | scope（第三方 / 全部）、包名关键字 | 按包名；不分页（千级以内） |
| 文件浏览 | 路径 | 按名称，目录优先 |
| 命令历史 | 当前设备；会话内全部 | 按开始时间倒序；最多 200 条 |
| 活动流水 | 来源、类型、设备、时间范围 | 按时间倒序；环形 2 000 条 |
| 截图墙 | 来源（可选） | 按时间倒序；环形 200 张 |
| 日志 | levelMin、tags、pid、keyword | 按时间正序追加；环形 5 000 行 |
| 已配对设备 | 无 | 按最近连接时间倒序；不分页 |
| 注册状态 | 无（三家全列） | 按工具固定顺序 |

### 6.2 导出（T5）

| 导出项 | 格式 | 字段 | 触发 |
|-------|------|------|------|
| 配置片段 | JSON（ZCode / Cursor）、TOML（Codex） | command、args | 导出配置片段 |
| 截图 | PNG（原始字节） | — | 保存截图 / 截图墙保存 |
| 日志 / 命令输出 | **不提供导出**（v1） | — | 用户可复制选中文本 |

## 7. 非功能要求（N1）

> 本产品是本地开发工具，以下是实际的工程约束而非企业级指标。时延与吞吐数字为设计目标，实现期用真机校准后回填（待复核 D2-1）。

### 7.1 截图端到端时延

| 路径 | 度量点 | 目标（USB，1080p 设备） | 目标（无线 tcpip） |
|------|-------|------------------------|-------------------|
| 开发者：点击「截图」→ 画面更新 | 桌面端 | P50 ≤ 600 ms，P95 ≤ 1 200 ms | P95 ≤ 2 500 ms |
| 代理：工具调用 → 返回 | MCP 服务 | P50 ≤ 900 ms，P95 ≤ 1 800 ms | P95 ≤ 3 000 ms |

- 时延预算（USB）：设备侧 screencap 采集 + PNG 编码 ≈ 200–400 ms；传输 ≤ 100 ms；解码显示 / base64 编码 ≤ 100 ms；余量 200 ms
- 硬上限：单次截图 10 s 超时即失败；同步通道推送不计入时延（异步）
- 度量：核心在截图元数据记录 tookMs（核心侧耗时），实现期以真机采样校准本节

### 7.2 logcat 吞吐与背压

- 核心解析能力：单会话持续 ≥ 5 000 行 / 秒（行均 200 字节）不丢行；突发 20 000 行 / 秒允许丢弃
- 必须持续读取子进程 stdout：**禁止因界面或消费方变慢而停止读取**（管道写满会阻塞 adb，导致日志断流）
- 会话环形缓冲：默认 5 000 行，上限 50 000 行，超出丢最旧并累计 droppedLines
- 界面投递：批处理（每 100 ms 或每 50 行一批）；渲染层只渲染缓冲尾部最多 2 000 行（虚拟滚动）；界面处理不及时 → 合并批次，仍不及时 → 丢最旧并显示「已丢弃 N 行」
- 过滤先于分发：tag / level / pid 交给 logcat 参数，keyword 在核心内匹配，减少无效投递
- 代理有界读取：≤ 1 000 行且 ≤ 5 s，到达任一上限即停止并返回
- 不使用 logcat 的 `-g` / `-r` / `-c`，不改变设备日志缓冲区

### 7.3 多设备并发

- 同时在线 1–8 台（典型 1–3），各设备操作相互独立，按 serial 路由
- 每设备并发短命令上限 4，超出排队（FIFO，队列上限 32，超出拒绝 `COMMAND_QUEUE_FULL`）
- 每设备 1 个活跃日志会话（新会话替换旧会话）；全局 1 个 `track-devices` 进程
- 文件传输每设备同时 1 个，第 2 个排队
- adb server 为全局单例（adb 自管），本工具不重启 adb server
- 任一设备的失败不影响其他设备

### 7.4 长驻进程的生命周期与清理

| 进程 | 启动 | 结束条件 | 异常处理 | 清理 |
|------|------|---------|---------|------|
| `adb track-devices`（全局 1 个） | 懒启动：首个订阅者出现 | 最后一个订阅者离开；宿主退出 | 退出自动重启（退避 1 / 2 / 5 / 10 / 30 s，连续 5 次失败暂停并广播「跟踪不可用」，环境检测通过后恢复）；adb 不可用则不启动 | 宿主退出钩子显式 kill；子进程不 detached；进程句柄登记便于测试断言 |
| `adb logcat`（每会话 1 个） | 开始日志 / 代理读取 | 用户停止；切换当前设备；设备从列表消失或 state ≠ device；被新会话替换；代理达到 maxLines / durationMs；宿主退出 | 启动失败 → `LOGCAT_START_FAILED`；设备拔出时 adb 子进程通常自行退出，核心仍兜底 | 结束时 kill 并等待 ≤ 2 s，否则强杀；会话记录 endedAt / endReason；释放行缓冲 |
| 短命令（shell / install / push / pull / screencap 等） | 每次调用 | 正常结束；超时；取消 | 超时 kill → `timeout`；取消 kill → `cancelled`；设备消失时对该 serial 的全部 running 命令 kill 并标 `failed` | 进程句柄释放；记录落终态 |

- 宿主退出：遍历进程句柄表逐个 kill；running 命令统一标 `cancelled`
- 兜底：所有子进程以非 detached 方式启动并登记句柄；fake 执行器可模拟退出 / 超时 / 设备消失，便于无真机测试（P-06）

### 7.5 其他工程约束

| 项 | 约束 |
|----|------|
| 启动 | 桌面端冷启动到设备列表可见 ≤ 3 s（不含 adb server 首次启动）；MCP 服务启动到可响应 initialize ≤ 1 s |
| 内存 | 桌面端空载 ≤ 300 MB；日志缓冲满载增量 ≤ 100 MB；截图墙 ≤ 100 MB |
| 安全 | 同步通道只绑定 127.0.0.1 并校验 token（P-09）；配对码与二维码密码不落日志、二维码不落盘；mDNS 只收发 5353 组播报文、不监听任何端口；命令以参数数组传递，不经宿主 shell 二次解释；渲染层无 Node（EC-01） |
| 平台 | v1 仅验证 Windows（NSIS x64）；平台差异只在核心抽象层（P-07）；Windows 首次监听组播可能触发防火墙提示，属预期，向导给出说明 |
| 可测试性 | 全部能力可注入 fake 执行器与 fake 套接字；无真机、无网络可全绿（P-06） |
| 国际化 | 文案集中字典，v1 `zh-CN`（ADR-010） |
| 可靠性 | adb 不可用、设备掉线、配置损坏等场景不崩溃，功能降级为错误提示 |
| 依赖 | 共享核心零运行时依赖；新增运行时依赖须先落 ADR（P-10）；渲染层二维码生成新增 `qrcode-generator`（零依赖，ADR-015） |

## 8. 异常场景与降级（N2）

### 8.1 错误模型

- 三类来源：**环境**（adb 缺失 / 不可用 / 超时）、**设备**（离线 / 未授权 / 丢失 / 不存在）、**操作**（配对、安装、文件、命令、日志、注册各自的失败）
- 每个失败 = 暂定错误码（D3 定稿为 `{对象}_{错误}`）+ 用户可读消息 + 下一步建议；MCP 侧以 `isError: true` 返回，消息面向代理写清「发生了什么、建议怎么做」（MC-07）
- 设备类错误统一：`DEVICE_STATE_OFFLINE` / `DEVICE_STATE_UNAUTHORIZED` / `DEVICE_STATE_LOST`，任何功能遇到时行为一致

### 8.2 降级策略

| 场景 | 降级 |
|------|------|
| adb 不可用 | 所有设备功能返回 `ADB_ENV_NOT_FOUND` + 引导到设置页；设备列表显示「未找到 adb」；环境恢复后自动恢复跟踪 |
| 同步通道不可达 | 静默跳过推送，工具结果不受影响（P-02）；客户端显示「无在线代理」 |
| 设备掉线 / 拔出 | 该设备 running 命令 → failed；日志会话结束；列表移除；其他设备不受影响 |
| 未授权 | 列表与控制台显示引导「请在设备上允许 USB 调试」，操作按钮禁用 |
| 跟踪进程崩溃 | 退避重启；期间列表显示最近快照 + 「正在重连跟踪」 |
| 应用列表整体超时 | 返回已解析部分 + partial 标记 |
| 命令输出过大 | 截断至 1 MB 并标记 truncated |
| 日志洪峰 | 丢最旧 + 显示丢弃计数（见 7.2） |
| 配置文件损坏 | 备份损坏文件后以默认值重建并提示；一键注册遇到损坏文件拒绝写入 |
| mDNS 发现不可用（防火墙 / 路由器隔离 / 无网络） | 返回空数组 + `unavailable`，向导回退手动输入地址；已配对设备「刷新端口」提示未发现；流程不中断 |
| 二维码配对等待超时（120 s） | 回到向导起点并提示核对扫码与同一 Wi-Fi，可重试或改用配对码方式 |
| 安装超时 | 提示「设备可能仍在安装」，不自动重试 |

## 9. 业务规则与校验（N3）

### 9.1 产品不变量落点

| 规则 | 在本 PRD 的落点 |
|------|---------------|
| P-01 单一核心 | 第 5.1 节：全部 adb 调用经共享核心；两端只做参数校验 → 调核心 → 组装结果；4.1.6 属性注释（常见属性中文名、分组）只在核心实现 |
| P-02 MCP 可独立运行 | 4.2.1 / 4.2.10：同步通道推送失败静默；7.4 进程生命周期不依赖客户端 |
| P-03 adb 是事实源 | 3.3 设备状态机；4.1.3 每次实时查询；4.4.1 只持久化用户配置 |
| P-04 配置写入先备份 | 4.3.2 一键注册 |
| P-05 截图与命令双投递 | 4.2.1 / 4.2.10 / 4.3.4 / 4.3.5 |
| P-06 测试不碰真机 | 7.5 可测试性；7.4 fake 执行器；4.1.9 可注入套接字 |
| P-07 平台差异留在核心 | 4.1.1 / 7.5 平台 |
| P-08 v1 范围不蔓延 | 1.2 不做什么 |
| P-09 本地通道安全 | 7.5 安全 |
| P-10 依赖纪律 | 7.5 依赖；4.1.7 二维码生成的依赖须先落 ADR |

### 9.2 输入校验清单

| 输入 | 规则 |
|------|------|
| serial | 非空；操作前须在列表且 state=device（列表与详情类允许 offline 以外的任意状态读取） |
| host:port | IPv4 或主机名 + 端口 1–65535 |
| 配对码 | 恰好 6 位数字 |
| port（tcpip） | 1024–65535 |
| 坐标 | 0 ≤ x < width，0 ≤ y < height |
| 滑动时长 | 50–5000 ms |
| 文本 | ASCII 可打印字符，≤ 1024 字符，非空 |
| 按键 | 公共枚举 `android_keycode` 的 code 或 0–300 的数字 |
| 命令 | 非空，≤ 4096 字符；timeoutMs 1 000–600 000 |
| 本地路径 | 绝对路径；推送须存在，拉取目标目录须可写 |
| APK | 存在、可读、扩展名 .apk |
| 别名 | ≤ 32 字符，可空（空则取设备型号或 host:port）；不要求唯一 |
| 二维码名称 | ≤ 32 字符，默认电脑主机名 |
| 发现等待时长 | 1–120 s；二维码配对固定上限 120 s |
| 日志参数 | maxLines ≤ 1 000，durationMs ≤ 5 000，levelMin ∈ `log_level` |

## 10. 历史与追溯（N4）

| 数据 | 保留范围 | 持久化 | 追溯方式 |
|------|---------|--------|---------|
| 活动流水 | 会话内环形 2 000 条 | 否 | 按来源 / 类型 / 设备 / 时间筛选；命令事件可查看详情 |
| 截图墙 | 会话内环形 200 张 / 100 MB | 否 | 来源与时间标注；可保存到本地 |
| 命令历史 | 会话内每设备 200 条 | 否 | 查看 / 重跑 |
| 已配对设备 | 直到用户删除 | 是（用户目录） | 侧栏列表管理；只存连接地址 |
| MCP 注册备份 | 每次注册生成一个，不自动清理 | 是（原文件旁） | 结果中显示备份路径，可手工恢复 |
| 设备状态变化 | 仅实时 | 否 | 侧栏实时刷新（事实源 adb） |

## 11. PRD 完备性检查报告（D2-1）

**检查时间**：2026-12-01　**功能类型**：工具（执行型）　**检查对象**：本文档 v1.0

**v1.2 增量复核（2026-12-01）**：G1–G5 / T1–T9 / N1–N4 落点不变；对象数仍 17（去 配对记录 / 连接档案，增 已配对设备 / mDNS 服务条目）；状态机补 waiting / discovering 与 `pairing_method`；功能块数不变（4.1.9 由「配对记录」改为「无线服务发现」）；T6 新增 mDNS 组播对接、T7 新增 mDNS 应答映射、N2 新增两条降级、N3 别名规则放宽。结论不变：可进入 D3。

**v1.3 增量复核（2026-12-09）**：G1–G5 / T1–T9 / N1–N4 落点不变；对象数仍 17（设备属性加派生字段 label / group，不新增对象）；功能块数不变；T4 查询表新增「系统属性（设备详情）」一行，T7 映射表补属性标注规则，N3 的 P-01 落点补属性注释。结论不变：可进入 D3。

### PRD 完备性检查 — 通过

| 层级 | 通过 / 总数 | 状态 |
|------|-----------|------|
| 第一层（G1–G5） | 5 / 5 | PASS |
| 第二层（T1–T9） | 8 / 8 适用（T3 不适用） | PASS |
| 第三层（N1–N4） | 4 / 4 | INFO（加分项，全部具备） |

| # | 检查项 | 结果 | 落点 |
|---|--------|------|------|
| G1 | 业务目标 | ✅ | 1.1 |
| G2 | 功能范围 | ✅ | 1.2 做什么 / 不做什么 |
| G3 | 角色定义 | ✅ | 2.1 两个角色 + 能力边界 |
| G4 | 领域对象 | ✅ | 3.1（17 个对象，与对象模型一致） |
| G5 | 对象关系 | ✅ | 3.2 |
| T1 | 业务字段 | ✅ | 3.1 关键字段；domain-model.md 核心业务字段 |
| T1a | 被引用关系 | ✅ | 3.2（设备被全部操作记录与活动事件引用；截图 / 命令记录被活动事件载荷引用；MCP 注册为叶子） |
| T2 | 状态流转 | ✅ | 3.3（device_state / pairing_status / command_status / registration_status / activity_type，引用枚举池） |
| T3 | 审批规则 | N/A | 工具型产品无审批流 |
| T4 | 查询筛选条件 | ✅ | 6.1 |
| T5 | 导出需求 | ✅ | 6.2 |
| T6 | 对接系统 | ✅ | 5.1 |
| T7 | 数据映射 | ✅ | 5.2 |
| T8 | 幂等策略 | ✅ | 5.3 |
| T9 | 输入输出规格 | ✅ | 第 4 章每个功能的输入 / 处理 / 输出 / 异常路径 |
| N1 | 非功能性要求 | ✅ | 第 7 章（截图时延、logcat 吞吐与背压、多设备并发、长驻进程生命周期） |
| N2 | 异常场景 | ✅ | 第 4 章异常路径 + 第 8 章 |
| N3 | 业务规则细节 | ✅ | 第 9 章 |
| N4 | 历史需求 | ✅ | 第 10 章 |

> 检查方式：按 d2 分册 D2-1 清单逐项人工核对，并以机械脚本复核（章节齐全、33 个功能块均含输入 / 处理 / 输出 / 异常路径、两角色均覆盖、枚举引用均在池中、NFR 四项齐全）。

**结论**：可进入领域建模（D2-2，产物见 `domain-model.md`）与 API 设计（D3）。

## 12. 待复核裁决（无人值守，取合理默认）

| # | 裁决 | 说明 |
|---|------|------|
| D2-1 | 7.1–7.3 的时延 / 吞吐 / 并发数字为设计目标 | 实现期用真机采样校准后回填；超时与上限值可直接作为实现约束 |
| D2-2 | 命令记录 / 日志会话建模为域内实体（隶属设备）而非子流程 | 依据分册 G1：不可脱离设备创建；二者有状态机 / 生命周期但服务于设备 |
| D2-3 | 配对流程建模为子流程；端口切换流程不设独立状态枚举 | 配对流程可在设备出现前独立创建且有 pairing_status；tcpip 流程过程态为过程数据，终态落 device_state |
| D2-4 | 新增对象 连接档案 / 配对流程 / 日志行，客户端设置新增 rememberLastDevice（v1.2：连接档案已与配对记录合并为已配对设备，见 D2-15） | 已回写 `{kb.business-concepts}` |
| D2-5 | 公共枚举新增 `android_keycode`（常用键） | Android 固定键码属系统级常量，已登记到 `{conv.common_enums}` |
| D2-6 | 一键注册：配置文件不存在时不创建；条目只写 command（系统 Node 绝对路径）与 args（mcp.js 绝对路径） | 最小写入面，降低 ZCode 严格 schema 风险；Node 解析不到时提示安装 |
| D2-7 | 有界读取与截断上限：代理日志 ≤ 1 000 行 / 5 s；命令输出 1 MB；历史 200 条；流水 2 000 条；截图墙 200 张 / 100 MB | 工具型产品的内存保护，可按校准调整 |
| D2-8 | 活动流水 / 截图墙 / 命令历史均为会话内内存态，不持久化 | 与 P-03 一致；持久化留痕只有配置与注册备份 |
| D2-9 | 应用列表 name v1 取包名 | 显示名需 aapt 解析 APK，不在 v1 |
| D2-10 | 设备 transport / connectionMode 推断规则 | serial 含 `:` → tcp；tcp 设备的 connectionMode 查记录，未命中默认 wireless_tcpip |
| D2-11 | 权限矩阵不适用 | 工具型产品，以两端能力边界表替代 |
| D2-12 | 日志过滤变更的实现方式（重启进程 / 热更新）留给 D3 | 不影响本 PRD 的输入 / 输出定义 |
| D2-13 | 二维码配对按社区已验证的方式实现：PC 展示 `WIFI:T:ADB;S:<名称>;P:<密码>;;` → 设备「使用二维码配对设备」扫码 → 设备广播 `_adb-tls-pairing` → `adb pair <ip>:<port> <密码>`；未经本机真机验证 | 真机联调项（INDEX next）；若设备扫码后不广播或格式不符，降级配对码方式（已保留） |
| D2-14 | 无线服务发现取连接端口时按 IP 匹配（与配对 IP 相同者优先），多个候选取第一个 | 同网段多台设备时可能取错；D4 提供手填兜底 |
| D2-15 | 配对记录与连接档案合并为已配对设备；别名不再要求唯一（`PROFILE_ALIAS_DUPLICATE` 退役）；旧 `pairings.json` / `profiles.json` 不迁移 | 产品未发布、无存量用户；合并理由见 BA-5 撤销说明 |
| D2-16 | 设备属性的中文名与分组建模为值对象的派生字段（label / group），由共享核心的常量表（常见属性清单、分组规则）按键名标注；不新建领域对象、不落盘；`device_get_props` 不为此新增参数，返回的属性只带中文名、不带分组（体量考虑，见 D3） | 标注是按键名的纯计算结果；常见属性清单里的厂商 ROM 版本属性键只在公开代码里有引用、未在对应厂商真机上验证（Gate 1 待复核）；全量翻译不可行，只翻译有界清单 |
| D2-17 | 应用显示名按需单个解析（D0 R-N1 / R-N4）：核心拉取 base.apk 到临时目录并纯 JS 解析（不依赖 SDK build-tools），`apps.list` 不返回显示名、MCP 不新增工具，渲染层会话缓存、不持久化 | 全量解析两三百个应用首次要数分钟（用户已否决）；显示名随 APK 变化会过期（P-03 不持久化设备状态）；代理暂无需要 |

## 更新记录

| 版本 | 日期 | 更新说明 |
|------|------|---------|
| v1.0 | 2026-12-01 | 初始生成（D2，输入 = D1 三文档）：第 1–3 章目标 / 范围 / 角色 / 对象 / 状态机；第 4 章 33 个功能块（输入 / 处理 / 输出 / 异常路径）；第 5–6 章对接 / 映射 / 幂等 / 查询 / 导出；第 7 章工具型非功能约束（截图时延、logcat 背压、多设备并发、长驻进程生命周期）；第 8–10 章异常 / 规则 / 历史；第 11 章完备性检查通过；第 12 章 12 项待复核裁决 |
| v1.1 | 2026-12-01 | /fix（Gate 2 W-03）：4.1.1 规则句明确 MCP 服务启动时同样先读客户端设置的 adbPath（`rule_changed`），与处理节的探测顺序一致 |
| v1.2 | 2026-12-01 | 增量（输入 = D1 三文档 v1.2 + `{ws.reports}/d0-device-console-wireless-2026-12-01.md`）：无线接入重组为「已配对设备一键连接 / 配对新设备」——2.1 计数（开发者 40、代理 20 / 25）；2.2 场景 S2 改写、新增 S2b 二维码 / S2c 重连；3.1 配对记录 + 连接档案 → 已配对设备 PairedDevice，新增 mDNS 服务条目，配对流程加 method；3.2 关系表三行改写；3.3 配对流程状态机补 waiting / discovering 与二维码分支；4.1.7 补二维码方式、4.1.8 改为自动发现端口 + 自动保存、**4.1.9 配对记录 → 无线服务发现**、4.1.11 措辞、**4.1.13 / 4.1.14 → 已配对设备 / 连接已配对设备**；5.1 新增 mDNS 对接、5.2 新增 mDNS 应答映射并改 connectionMode 推断来源、5.3 幂等措辞；6.1 查询表；7.5 安全 / 平台 / 可测试性 / 依赖；8.2 两条降级；9.1 / 9.2 规则落点与校验；10 追溯表；11 增量复核结论；12 新增 D2-13 ~ D2-15 |
| v1.3 | 2026-12-09 | 增量（输入 = D1 三文档 v1.3 + `{ws.reports}/d0-device-console-sysprops-2026-12-09.md`）：系统属性人性化——3.1 设备属性加派生字段 label? / group；**4.1.6** 处理节补核心的属性注释（键命中常见属性清单 → label；每条属性归入 property_group 的一个分组），输出改为 `properties: [{ key, value, label?, group }]`（常见属性在前），新增标注规则句；5.2 映射表补属性标注与输出顺序；6.1 查询表新增系统属性一行；9.1 P-01 落点补属性注释；11 增量复核结论；12 新增 D2-16；2026-12-10 代码阶段回写：5.2 的 getprop 解析补「值跨多行的属性按条拼接」（`parseGetprop` 修复，联调真机全量属性实为 1219 条） |
| v1.4 | 2026-12-10 | rule_changed | 4.1.4 设备状态实时刷新的处理 | /fix 回写：track-devices 按帧解析——一帧 = 当前完整设备列表（负载跨多行时按帧长拼回），帧式与经典格式的探测与回退；MCP 契约同步为 v1.7 |
| v1.5 | 2026-12-10 | 增量（输入 = `{ws.reports}/d0-device-console-applabel-2026-12-10.md`）：应用显示名按需——4.2.4 的处理 / 输出 / 异常路径 / 规则补 `core.apps.label`（pm path → 拉取 base.apk → ZIP/AXML/ARSC 解析），5.2 补映射行，新增裁决 D2-17（D2-9 的 name 取包名不变）；MCP 契约 v1.8、IPC 契约 v1.5、PageSpec v1.8、ADR-019 |
