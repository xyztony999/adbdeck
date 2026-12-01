# device-console 交互设计（PageSpec）— 开发者

| 属性 | 值 |
|------|-----|
| 模块 | device-console（domain: core） |
| 用户类型 | 开发者（`{ws.interaction}/{usertype}/{module}/{module}.md` 的 usertype = developer） |
| 版本 | v1.0 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-01 |
| 输入 | IPC 契约 `{ws.api}/device-console-ipc.md`（47 个请求通道、8 个广播通道、桌面端聚合根类型）、核心类型 `{ws.api}/device-console-mcp.md` 4.1、PRD v1.0、功能清单 `function-list.md`（开发者 39 项菜单）、枚举池与公共枚举、桌面端栈规约 `{stack.specs}` §2 结构规约 / §4 主题与交互规约 |
| 技术栈 | Electron 45 + Vue 3.5 + ant-design-vue 4.2 + Pinia 3 + Vue Router 4（栈事实表） |
| 主题 / 语言 | 暗色优先（antd 暗色算法 + CSS 变量，无主题开关）；界面文案简体中文，集中字典文件 |
| 设计形态 | 侧栏导航 + 一屏一视图：10 个视图，页面类型按分册推断规则标注（config / hybrid / code） |
| 工具形态说明 | 分册按业务单据系统设计（operList 由后端返回、dict/batch 字典端点、saveAO / listVO、权限 key）；本项目是本地开发工具，这些概念按「工具」形态等价映射或标注「不适用 + 原因」（第 7、8 章） |

## 1. 模块元信息

### 1.1 模块编码 / App / 业务类型 / 页面类型（FX-001 ~ FX-005）

| 项 | 值 | 说明 |
|----|----|------|
| 模块编码 | device-console | 与 INDEX.md 模块名一致 |
| App | adbdeck-desktop（`{stack.frontend_root}`） | Electron 桌面端，渲染层 Vue 3 + AntD |
| 业务类型 | 工具型（执行型） | 分册三类（master_data / business_doc / application_doc）均不适用：无自管主数据、无审批流、无 MQ 单据。等价规则：设备状态由 adb 驱动，界面只展示广播；操作按钮的可见性由设备状态 + 传输方式 + 会话状态决定（见 6.2） |
| 页面类型总览 | config ×5、hybrid ×3、code ×2 + 侧栏 1 | 见 1.2 |
| 路由模式 | hash 模式（Electron 文件协议下无需服务端重写） | F3 阶段落 `src/renderer/src/router/` |

### 1.2 页面结构推断（侧栏导航 + 一屏一视图）

```
┌──────────────┬───────────────────────────────────────────────┐
│ 侧栏（280px） │ 主区：当前设备条 + 当前视图（一屏一视图）          │
│  品牌 adbdeck │ ┌───────────────────────────────────────────┐ │
│  ── 设备 ──  │ │ 当前设备条：型号 · serial · 状态 · 操作       │ │
│  设备列表     │ ├───────────────────────────────────────────┤ │
│  (常驻)      │ │                                           │ │
│  [+ 添加无线] │ │   视图（路由决定，见第 5 章）                 │ │
│  ── 控制台 ── │ │                                           │ │
│  截图与触控   │ │                                           │ │
│  应用        │ │                                           │ │
│  文件        │ │                                           │ │
│  终端        │ │                                           │ │
│  日志        │ │                                           │ │
│  ── 协同 ──  │ │                                           │ │
│  活动流水 ●N │ │                                           │ │
│  MCP 接入    │ │                                           │ │
│  ── 其他 ──  │ │                                           │ │
│  设置        │ │                                           │ │
│  ──────────  │ │                                           │ │
│  adb 环境 ●  │ └───────────────────────────────────────────┘ │
│  代理 N 在线 │                                               │
└──────────────┴───────────────────────────────────────────────┘
```

| # | 视图 | 路由 | 视图文件（`src/renderer/src/views/`） | 页面类型 | 推断依据 |
|---|------|------|--------------------------------------|---------|---------|
| 1 | 设备列表 | `/devices` | `DevicesView.vue`（整页）+ `components/DeviceSidebar.vue`（侧栏） | config | 列表型；无查询条件；侧栏常驻 + 未选设备时作为落地整页 |
| 2 | 设备详情与连接 | `/devices/:serial` | `DeviceDetailView.vue` | hybrid | 详情多区块：概要 + 属性列表 + 接入操作 + 档案 / 配对记录两张列表卡 |
| 3 | 截图与触控 | `/console` | `ConsoleView.vue` | **code** | 画布交互：截图上点按 / 拖拽，坐标换算 |
| 4 | 应用 | `/apps` | `AppsView.vue` | config | 列表 + 工具栏（安装）+ 行操作 |
| 5 | 文件 | `/files` | `FilesView.vue` | hybrid | 路径栏 + 文件列表 + 传输队列三区块 |
| 6 | 终端 | `/terminal` | `TerminalView.vue` | **code** | 实时流式输出、虚拟终端、历史导航 |
| 7 | 日志 | `/logs` | `LogsView.vue` | **code** | 高频流式日志 + 虚拟滚动 + 过滤栏 |
| 8 | 活动流水 | `/activity` | `ActivityView.vue` | hybrid | Tab 切换：流水 / 截图墙 |
| 9 | MCP 接入 | `/mcp` | `McpView.vue` | config | 固定三行列表 + 注册 / 导出 |
| 10 | 设置 | `/settings` | `SettingsView.vue` | config | 表单卡片分组（环境 / 通用 / 同步通道 / 关于） |

### 1.3 全局状态与数据流（Pinia stores，只存界面态与派生数据）

| store | 内容 | 数据来源（事件 / 通道） | 订阅生命周期 |
|-------|------|------------------------|-------------|
| `useEnvStore` | AdbEnv、hub 状态、app 信息、ClientConfig | `ipc:event.env`、`ipc:event.hub`；`ipc:env.detect`、`ipc:hub.status`、`ipc:app.info`、`ipc:settings.get` | 应用级（启动订阅，不卸载） |
| `useDevicesStore` | 设备数组（按 serial 索引）、跟踪状态、当前设备 serial | `ipc:event.devices`；`ipc:devices.list` | 应用级 |
| `useActivityStore` | 活动事件环形 2 000 条、截图墙环形 200 张（含 `png` 字节）、未读计数 | `ipc:event.activity` | 应用级 |
| `useProfilesStore` | 连接档案、配对记录 | `ipc:profiles.list`、`ipc:pairings.list` 及各自写操作 | 设备列表 / 详情页挂载时加载 |
| `useTerminalStore` | 每设备命令历史（200 条）、运行中命令的输出缓冲（按 commandId） | `ipc:event.command`；`ipc:shell.run` 结果 | 终端页挂载订阅；历史随 store 保留到会话结束 |
| `useLogcatStore` | 当前会话、行缓冲（5 000）、丢弃计数、过滤条件 | `ipc:event.logcat` | 日志页挂载订阅 |
| `useTransfersStore` | 进行中与最近的传输（按 transferId） | `ipc:event.transfer` | 文件页挂载订阅；最近 50 条保留 |
| `useMcpStore` | 三家注册状态（每次进入页面重新检测的快照） | `ipc:mcp.status` | MCP 接入页挂载时加载 |

事实源约束：设备状态以 adb 为准（ADR-003），store 只镜像广播，不自行推断或缓存「上次在线」；当前设备是界面态，记忆值经 `ipc:devices.select` 持久化。

### 1.4 全局交互约定

| 项 | 约定 |
|----|------|
| 主题 | AntD `theme.darkAlgorithm` + CSS 变量；不做第二套主题开关（栈规约 §4） |
| 文案 | 简体中文、直白、结果导向：结果用「已保存」「已断开」；错误说清「发生了什么 + 下一步」；禁 emoji、感叹号堆叠、「操作成功完成」类系统腔（ER-04 / EW-03）；全部文案集中 `src/renderer/src/locales/zh-CN.ts` |
| 反馈 | 每个 invoke 的触发控件进入 loading；长耗时操作（配对、连接、切换端口、安装、推送 / 拉取、一键注册）显示进行中面板与结果提示；结果用 `message`，需要用户处理的错误用 `notification`（栈规约 §4） |
| 实时数据 | 设备列表、日志流、命令输出、活动流水、传输进度、通道状态全部经主进程广播驱动，渲染层订阅，不轮询（栈规约 §4） |
| 设备门控 | 需要设备的页面（截图与触控 / 应用 / 文件 / 终端 / 日志）在当前设备 state ≠ device 时显示顶部横幅并禁用操作：unauthorized →「请在设备上允许 USB 调试」；offline →「设备离线，重新连接后自动刷新」；未选设备 → 重定向到 `/devices` |
| 空状态 | 每页有具体的空状态文案与一个下一步按钮（各页「空态」行） |
| 长列表 | 应用 / 文件 / 日志 / 活动流水使用虚拟滚动；设备、档案、配对记录、MCP 列表不分页（PRD 6.1） |
| 时间显示 | 当天显示 `HH:mm:ss`，跨天显示 `MM-DD HH:mm:ss`；耗时 `< 1 000` 显示 ms，否则 `N.N s` |
| 字节显示 | 1024 进制，保留 1 位小数（如 `1.4 MB`） |
| 确认框 | 破坏性操作二次确认：卸载应用、清空命令历史、清空活动流水、一键注册（列出将写入的文件） |
| 错误映射 | `error.code` → 文案表（6.3）；未知码显示 `message` 原文 + code |

## 2. Action 定义（FX-006 ~ FX-016）

一个 Action 对应 IPC 契约中的一个请求通道（一通道一行）；请求字段与响应类型照抄 `device-console-ipc.md` 4.4.2，不增不减。调用统一经 `window.adbdeck.invoke(channel, payload)`（由 `src/renderer/src/api/` 包装）。

| Action Key | 名称 | IPC 通道 | 请求字段 | 响应 data | 使用页面 / 触发 |
|-----------|------|---------|---------|----------|----------------|
| env.detect | 环境检测 | `ipc:env.detect` | 无 | `AdbEnv` | 侧栏环境指示（启动）、设置页「重新检测」 |
| env.setAdbPath | adb 路径设置 | `ipc:env.setAdbPath` | adbPath: string \| null | `{ env: AdbEnv }` | 设置页「选择 adb 路径」「恢复自动探测」 |
| settings.get | 读取设置 | `ipc:settings.get` | 无 | `ClientConfig` | 设置页加载 |
| settings.update | 更新设置 | `ipc:settings.update` | patch: { locale?, lastSerial?, hubPort?, rememberLastDevice? } | `ClientConfig` | 设置页通用卡片 |
| app.info | 关于 | `ipc:app.info` | 无 | `{ version, coreVersion, nodeVersion, electron, platform }` | 设置页关于卡片 |
| devices.list | 设备列表 | `ipc:devices.list` | 无 | `Device[]` | 侧栏首次加载、「刷新」 |
| devices.detail | 设备详情 | `ipc:devices.detail` | serial: string | `DeviceDetail` | 设备详情页加载 |
| devices.select | 设为当前设备 | `ipc:devices.select` | serial: string \| null | `{ serial }` | 侧栏点击设备；设备从列表移除时传 null |
| devices.connect | 无线连接 | `ipc:devices.connect` | host: string; port: number | `ConnectResult` | 添加无线设备向导（配对后连接 / 无线连接 / TCP 端口第二步） |
| devices.disconnect | 断开无线设备 | `ipc:devices.disconnect` | { host?, port?, all? } | `DisconnectResult` | 侧栏设备项菜单、当前设备条、详情页 |
| devices.tcpip | 切换到 TCP 端口 | `ipc:devices.tcpip` | serial: string; port?: number | `TcpipResult` | 添加无线设备向导（TCP 端口第一步）、详情页 |
| devices.usb | 切回 USB | `ipc:devices.usb` | serial: string | `UsbSwitchResult` | 侧栏设备项菜单、当前设备条、详情页 |
| pair.start | 无线调试配对 | `ipc:pair.start` | host: string; port: number; code: string | `PairResult` | 添加无线设备向导（配对码第一步） |
| pairings.list | 配对记录列表 | `ipc:pairings.list` | 无 | `Pairing[]` | 设备列表 / 详情页「配对记录」卡 |
| pairings.save | 保存配对记录 | `ipc:pairings.save` | host: string; port: number; alias?: string | `Pairing` | 向导配对成功后的「保存配对记录」（默认勾选） |
| pairings.delete | 删除配对记录 | `ipc:pairings.delete` | id: string | void | 「配对记录」卡行操作 |
| profiles.list | 连接档案列表 | `ipc:profiles.list` | 无 | `ConnectionProfile[]` | 设备列表 / 详情页「连接档案」卡 |
| profiles.save | 保存连接档案 | `ipc:profiles.save` | id?: string; alias: string; host: string; port: number; connectionMode: connection_mode code | `ConnectionProfile` | 「连接档案」卡新建 / 编辑；向导连接成功后的「保存为档案」 |
| profiles.delete | 删除连接档案 | `ipc:profiles.delete` | id: string | void | 「连接档案」卡行操作 |
| profiles.connect | 从档案连接 | `ipc:profiles.connect` | id: string | `{ result: ConnectResult; profile: ConnectionProfile }` | 「连接档案」卡行操作「连接」 |
| screen.capture | 截图 | `ipc:screen.capture` | serial: string | `Screenshot`（含 png: Uint8Array） | 截图与触控页「截图」「刷新截图」、自动刷新 |
| screen.save | 保存截图 | `ipc:screen.save` | png: Uint8Array; suggestedName?: string | `{ canceled: true } \| { canceled: false, path }` | 截图与触控页「保存」、截图墙大图「保存」 |
| input.tap | 点按 | `ipc:input.tap` | serial: string; x: integer; y: integer | `InputEvent` | 截图画布单击 |
| input.swipe | 滑动 | `ipc:input.swipe` | serial: string; fromX / fromY / toX / toY: integer; durationMs?: integer | `InputEvent` | 截图画布拖拽 |
| input.text | 输入文字 | `ipc:input.text` | serial: string; text: string | `InputEvent` | 输入面板「发送」 |
| input.key | 按键 | `ipc:input.key` | serial: string; key: string | `InputEvent` | 输入面板按键按钮 / 按键选择 |
| apps.list | 应用列表 | `ipc:apps.list` | serial: string; scope?: app_scope code; keyword?: string | `AppListResult` | 应用页加载、范围切换、搜索、「刷新」 |
| apps.install | 安装应用 | `ipc:apps.install` | serial: string; apkPaths: string[]; replace?: boolean | `AppOpResult[]` | 应用页「安装应用」确认后 |
| apps.uninstall | 卸载应用 | `ipc:apps.uninstall` | serial: string; pkg: string | `AppOpResult` | 应用页行操作「卸载」确认后 |
| apps.start | 启动应用 | `ipc:apps.start` | serial: string; pkg: string; component?: string | `AppOpResult` | 应用页行操作「启动」；无入口时在弹窗指定组件后再调 |
| apps.stop | 停止应用 | `ipc:apps.stop` | serial: string; pkg: string | `AppOpResult` | 应用页行操作「停止」 |
| files.list | 目录浏览 | `ipc:files.list` | serial: string; path?: string | `FileListResult` | 文件页路径栏「前往」、进入目录、返回上级、快捷目录 |
| files.push | 推送文件 | `ipc:files.push` | serial: string; localPaths: string[]; remoteDir: string | `FileTransfer[]` | 文件页「推送文件 / 目录」确认后 |
| files.pull | 拉取文件 | `ipc:files.pull` | serial: string; remotePath: string; localDir: string | `FileTransfer` | 文件页行操作「拉取」选择本地目录后 |
| shell.run | 执行命令 | `ipc:shell.run` | serial: string; command: string; timeoutMs?: number | `CommandRecord`（终态） | 终端页「运行」、历史「重跑」 |
| shell.cancel | 取消命令 | `ipc:shell.cancel` | commandId: string | boolean | 终端页运行中「取消」 |
| logcat.start | 开始日志 | `ipc:logcat.start` | serial: string; filters?: LogcatFilters | `LogcatSession` | 日志页进入自动开始、「开始」 |
| logcat.updateFilters | 更新过滤 | `ipc:logcat.updateFilters` | sessionId: string; filters: LogcatFilters | `LogcatSession` | 日志页过滤栏变更（防抖 300 ms） |
| logcat.stop | 停止日志 | `ipc:logcat.stop` | sessionId: string | `LogcatSession`（endReason=stopped） | 日志页「停止」、离开页面、切换设备 |
| mcp.status | 注册状态 | `ipc:mcp.status` | 无 | `McpRegistration[]` | MCP 接入页加载、「重新检测」 |
| mcp.register | 一键注册 | `ipc:mcp.register` | tools: ai_tool code[] | `{ tool, status, configPath, backupPath?, backupAt?, error? }[]` | MCP 接入页「注册所选工具」确认后 |
| mcp.export | 导出片段 | `ipc:mcp.export` | tool: ai_tool code | `{ tool, format, fragment, entry: { command, args } }` | MCP 接入页行操作「导出片段」 |
| hub.status | 通道状态 | `ipc:hub.status` | 无 | `{ port, connections, status }` | 侧栏代理数（启动）、设置页同步通道卡 |
| dialog.openFile | 选择文件 | `ipc:dialog.openFile` | multiple?: boolean; filters?: { name; extensions }[] | `{ canceled, paths }` | 应用页选 APK、文件页选推送文件、设置页选 adb |
| dialog.openDirectory | 选择目录 | `ipc:dialog.openDirectory` | 无 | `{ canceled, paths }` | 文件页选推送目录 / 拉取目标目录 |
| dialog.saveFile | 保存文本文件 | `ipc:dialog.saveFile` | defaultName?: string; content: string | `{ canceled: true } \| { canceled: false, path }` | MCP 接入页导出弹窗「保存为文件」 |
| clipboard.write | 复制到剪贴板 | `ipc:clipboard.write` | text: string | void | MCP 接入页导出弹窗「复制」 |

**事件订阅 Action（FX：实时数据）**

| 事件 Key | 广播通道 | 载荷 | 订阅方 |
|---------|---------|------|-------|
| event.env | `ipc:event.env` | `AdbEnv` | `useEnvStore`（应用级） |
| event.devices | `ipc:event.devices` | `{ kind: device_change_kind code; device?: Device; at }` | `useDevicesStore`（应用级） |
| event.pairing | `ipc:event.pairing` | `{ state: pairing_status code; host; port; error? }` | 添加无线设备向导（打开期间） |
| event.activity | `ipc:event.activity` | `ActivityEvent`（MCP 来源的 screenshot 事件附 `png: Uint8Array`） | `useActivityStore`（应用级）；截图与触控页监听其中的 screenshot 事件 |
| event.command | `ipc:event.command` | `{ commandId, serial, kind: 'start' \| 'chunk' \| 'state', record?, stream?, text? }` | `useTerminalStore`（终端页挂载期间） |
| event.logcat | `ipc:event.logcat` | `{ sessionId, serial, lines: LogcatLine[], dropped, ended?: LogcatSession }` | `useLogcatStore`（日志页挂载期间） |
| event.transfer | `ipc:event.transfer` | `FileTransfer` | `useTransfersStore`（文件页挂载期间） |
| event.hub | `ipc:event.hub` | `{ port, connections, status }` | `useEnvStore`（应用级） |

## 3. 字典 Key 清单（FX-017 ~ FX-020）

字典在构建期由枚举池 / 公共枚举生成 `src/renderer/src/constants/dict.ts`（code + label），不在界面内联定义值表（G1-07）；本项目无 `dict/batch` 端点（工具形态，不适用）。颜色列为状态标签的 AntD 预设色。

| dictKey | 枚举来源 | 使用页面 | 颜色映射（code → 预设） |
|---------|---------|---------|------------------------|
| device_state | `{conv.enum_pool}` device_state | 侧栏设备列表、当前设备条、设备详情、连接向导 | device → success；offline → default；unauthorized → warning；recovery → processing；connecting → processing |
| device_transport | `{conv.enum_pool}` device_transport | 侧栏设备列表、设备详情 | usb → default；tcp → processing（图标：USB / Wi-Fi） |
| connection_mode | `{conv.enum_pool}` connection_mode | 设备详情、连接档案卡 | usb → default；wireless_pairing → processing；wireless_tcpip → cyan |
| pairing_status | `{conv.enum_pool}` pairing_status | 添加无线设备向导进度 | idle → default；pairing → processing；paired → cyan；connecting → processing；failed → error |
| registration_status | `{conv.enum_pool}` registration_status | MCP 接入 | registered → success；missing → default；stale → warning；failed → error |
| activity_type | `{conv.enum_pool}` activity_type | 活动流水（类型标签与图标） | screenshot → cyan；command → geekblue；input → blue；app → purple；file → gold；connection → green |
| activity_source | `{conv.enum_pool}` activity_source | 活动流水、截图与触控来源标记 | client → default（本机）；mcp → purple（MCP 代理） |
| transfer_direction | `{conv.enum_pool}` transfer_direction | 文件页传输队列 | push → blue；pull → green |
| transfer_status | `{conv.enum_pool}` transfer_status | 文件页传输队列 | running → processing；succeeded → success；failed → error |
| command_status | `{conv.enum_pool}` command_status | 终端输出尾行、历史列表 | running → processing；succeeded → success；failed → error；timeout → warning；cancelled → default |
| logcat_end_reason | `{conv.enum_pool}` logcat_end_reason | 日志页会话状态 | stopped → default；replaced → processing；device_lost → warning；host_exit → default；error → error |
| app_scope | `{conv.enum_pool}` app_scope | 应用页范围切换 | 第三方 / 全部（单选） |
| adb_source | `{conv.enum_pool}` adb_source | 侧栏环境指示、设置页环境卡 | manual → cyan；env → blue；path → default |
| log_level | `{conv.common_enums}` log_level | 日志页级别过滤与级别标签 | V → default；D → blue；I → green；W → warning；E → error；F → error（加粗） |
| android_keycode | `{conv.common_enums}` android_keycode | 截图与触控页按键面板 | 常用键按钮 + 下拉 |
| ai_tool | `{conv.enum_pool}` ai_tool | MCP 接入 | zcode / cursor / codex（固定顺序） |
| config_format | `{conv.common_enums}` config_format | MCP 接入导出弹窗 | json / toml（代码块语言标签） |
| locale | `{conv.common_enums}` locale | 设置页通用卡 | zh-CN（v1 唯一可选） |
| platform | `{conv.common_enums}` platform | 设置页关于卡 | 文本 |

未在界面显示、仅作内部判断的枚举：`app_action`、`connection_action`（活动流水摘要由 code 取 label 显示）、`device_change_kind`（store 内部）、`output_stream`（终端渲染样式）、`hub_close_code`（主进程侧）。

## 4. 页面规格

通用：字段表「来源」列指 IPC 响应 data 的字段或广播事件载荷字段；操作表的「Action」为第 2 章 Action Key；文案均取自 6.3 文案表或各页明示。

### 4.1 页面：设备列表（侧栏常驻 + 整页 `/devices`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/devices` → `views/DevicesView.vue`；侧栏 `components/DeviceSidebar.vue`（同 store、紧凑布局） |
| 页面类型 | config（列表型） |
| 进入条件 | 无；未选设备时为落地页 |
| 查询条件 | 无（显示全部在线设备）；工具栏一个「刷新」 |
| 空态 | 「没有发现设备。用 USB 线连接手机并在手机上允许 USB 调试，或添加无线设备。」+ 按钮「添加无线设备」 |
| 环境异常态 | AdbEnv.ok=false 时列表上方横幅：「未找到 adb：请安装 Android platform-tools，或在设置中指定 adb 路径。」+ 按钮「打开设置」（`env.detect` / `ipc:event.env`） |

**区块 A：设备列表**

| 字段 | 来源 | 组件 | 说明 |
|------|------|------|------|
| 状态 | `Device.state`（dict device_state） | Tag（colorTag） | unauthorized 时行内附引导文案 |
| 型号 | `Device.model`（为空时取 serial） | 文本 | |
| 序列号 | `Device.serial` | 文本（等宽，可复制） | tcp 设备显示 ip:port |
| 传输方式 | `Device.transport`（dict device_transport） | 图标 + 文字 | |
| 行操作 | — | Dropdown（「…」） | 设为当前设备 / 查看详情 / 断开（仅 tcp）/ 切回 USB（仅 tcp） |

整页模式额外列：连接方式 `Device.connectionMode`（dict connection_mode）、产品名 `Device.product`。

| 操作 | 按钮 | Action | 前置 / 禁用 | 进行中 | 成功 | 失败 |
|------|------|--------|------------|--------|------|------|
| 刷新列表 | 刷新 | devices.list | 总可用 | 按钮转圈 | 列表更新（无提示） | ADB_ENV_*：横幅引导设置；DEV_LIST_TIMEOUT：「读取设备列表超时，稍后重试」 |
| 设为当前设备 | 点击行 / 菜单项 | devices.select | 行 state 任意；非 device 时允许选中但控制台禁用 | 无 | 当前设备条更新；侧栏高亮 | CFG_WRITE_FAILED：「已切换，但未能记住这次选择」 |
| 查看详情 | 菜单项 | — （路由跳转 `/devices/:serial`） | — | — | — | — |
| 断开无线设备 | 菜单项 | devices.disconnect `{ host, port }`（tcp 设备，从 serial 拆出） | transport=tcp | 菜单项转圈 | 「已断开 host:port」；行随 `event.devices` removed 消失 | DEV_DISCONNECT_FAILED：「断开失败：<message>」 |
| 切回 USB | 菜单项 | devices.usb `{ serial }` | transport=tcp | 转圈 | 「已切回 USB，请重新插线」 | DEV_USB_SWITCH_FAILED：「切回失败：<message>」 |
| 断开全部无线设备 | 工具栏菜单（整页） | devices.disconnect `{ all: true }` | 存在 tcp 设备 | 转圈 | 「已断开 N 台无线设备」 | 同上 |

**区块 B：添加无线设备（按钮 → `components/AddWirelessDialog.vue`）**

向导为 Dialog，顶部 Radio 切换三种方式；进度由 `event.pairing` 驱动（Steps 组件显示 pairing_status）。

| 方式（connection_mode） | 步骤 | 表单字段（来源：请求载荷） | Action | 成功后 |
|------------------------|------|--------------------------|--------|-------|
| 无线调试（配对码）wireless_pairing | ① 配对 | host（Input，必填，IPv4/主机名）；port（InputNumber 1–65535）；code（Input，6 位数字，密码样式） | pair.start | 进入 ②；自动勾选「保存配对记录」→ pairings.save `{ host, port, alias? }` |
| | ② 连接 | host（预填①的 host，可改）；port（空，占位「连接端口，与配对端口不同」）；alias（可选） | devices.connect | 「已连接，设备出现在列表中」；可勾选「保存为连接档案」→ profiles.save（connectionMode=wireless_pairing） |
| 无线（TCP 端口）wireless_tcpip | ① 切换端口 | USB 设备（Select：transport=usb 且 state=device）；port（InputNumber 1024–65535，默认 5555） | devices.tcpip `{ serial, port }` | 进入 ②（提示「设备会先消失再出现」） |
| | ② 连接 | host（Input）；port（预填①的 port） | devices.connect | 同上；档案 connectionMode=wireless_tcpip |
| 无线连接（已知地址） | ① 连接 | host；port | devices.connect | 「已连接」；可保存为档案 |

| 操作 | 前置 / 禁用 | 进行中 | 失败文案（code → 文案） |
|------|------------|--------|----------------------|
| 配对 | 三字段通过校验 | 步骤条 pairing，按钮「配对中…」 | DEV_PAIR_CODE_INVALID →「配对码不对。核对手机「无线调试」页面的六位数字后重试」；DEV_PAIR_TIMEOUT →「配对超时（15 秒无响应）。确认手机和电脑在同一 Wi-Fi」；DEV_PAIR_UNREACHABLE →「连不上配对地址。确认同一 Wi-Fi、手机已开启无线调试」；DEV_PAIR_BUSY →「已有一次配对正在进行，等它结束再试」；SYS_ARG_INVALID → 字段级提示 |
| 连接 | host / port 校验 | 步骤条 connecting，按钮「连接中…」 | DEV_CONNECT_FAILED →「连接失败。核对地址和端口；配对码方式需先完成配对」；DEV_CONNECT_UNPAIRED →「这台设备还没配对，先完成配对再连接」；DEV_CONNECT_TIMEOUT →「连接超时（15 秒）。确认手机 Wi-Fi 在线」 |
| 切换端口 | 所选 USB 设备 state=device | 步骤条「切换中…」，进度文案「等待设备以无线方式重新出现（最多 10 秒）」 | DEV_TCPIP_NOT_USB →「只能对已授权的 USB 设备切换端口」；DEV_TCPIP_FAILED →「切换失败：<message>」；DEV_TCPIP_REAPPEAR_TIMEOUT →「设备没有以无线方式重新出现。确认手机 IP 后用「无线连接」」 |

成功但设备未达 device（ConnectResult.message 非空）：「已发送连接请求，设备尚未上线，稍后自动刷新」。

**区块 C：连接档案（整页 / 详情页共用 `components/ProfilesCard.vue`）**

| 字段 | 来源 | 组件 |
|------|------|------|
| 别名 | `ConnectionProfile.alias` | 文本（链接） |
| 地址 | `ConnectionProfile.host` + `port` | 等宽文本 |
| 连接方式 | `ConnectionProfile.connectionMode`（dict） | Tag |
| 上次连接 | `ConnectionProfile.lastConnectedAt` | 相对时间（「从未」为空） |
| 操作 | — | 连接 / 编辑 / 删除 |

| 操作 | 按钮 | Action | 表单字段 | 反馈 |
|------|------|--------|---------|------|
| 加载 | 进入页面 / 保存后 | profiles.list | — | 表格加载态；CFG_STORE_CORRUPT 以 warning 提示 |
| 新建 / 编辑 | 新建档案 / 编辑 | profiles.save | alias（≤ 32）、host、port、connectionMode（Select：仅 wireless_pairing / wireless_tcpip）→ 字段数 4 → Dialog | 「已保存」；CFG_PROFILE_ALIAS_DUPLICATE →「别名已存在，请换一个」；CFG_PROFILE_VALIDATE_FAILED → 字段级提示 |
| 连接 | 连接 | profiles.connect `{ id }` | — | 进行中按钮转圈；成功「已连接，设备出现在列表中」并刷新 lastConnectedAt；失败同「连接」 |
| 删除 | 删除（确认：「删除档案 <alias>？不影响设备连接」） | profiles.delete | — | 「已删除」；CFG_PROFILE_NOT_FOUND → 刷新列表 |

空态：「还没有连接档案。添加无线设备时可勾选「保存为连接档案」。」

**区块 D：配对记录（共用 `components/PairingsCard.vue`）**

| 字段 | 来源 | 组件 |
|------|------|------|
| 地址 | `Pairing.host` + `port` | 等宽文本 |
| 别名 | `Pairing.alias` | 文本（空显示「—」） |
| 配对时间 | `Pairing.pairedAt` | 时间 |

| 操作 | 按钮 | Action | 反馈 |
|------|------|--------|------|
| 加载 | 进入页面 | pairings.list | 表格加载态；CFG_STORE_CORRUPT 以 warning 提示 |
| 删除 | 删除（确认：「删除这条配对记录？手机上的配对关系不会被取消」） | pairings.delete | 「已删除」；CFG_PAIRING_NOT_FOUND → 刷新列表 |

空态：「没有配对记录」。说明行（卡片底部）：「配对凭据由 adb 保存，这里只记录地址与时间。」

### 4.2 页面：设备详情与连接（`/devices/:serial`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/devices/:serial` → `views/DeviceDetailView.vue` |
| 页面类型 | hybrid（5 个区块） |
| 进入条件 | serial 在列表（不在时整页空态：「设备已不在线」+ 返回按钮） |
| 数据加载 | 进入时 `devices.detail`；状态列实时取 `useDevicesStore` |
| 查询条件 | 系统属性卡有客户端关键字过滤（Input，即时） |
| 空态 / 错误态 | detail 失败：DEV_STATE_OFFLINE →「设备离线，属性读取失败」；DEV_STATE_UNAUTHORIZED →「未授权：请在设备上允许 USB 调试」；DEV_PROPS_TIMEOUT →「读取属性超时，点「重新读取」」 |

**区块 A：设备概要（detail Card）**

| 字段 | 来源 | 组件 |
|------|------|------|
| 型号 / 品牌 | `DeviceDetail.summary.model` / `brand` | Descriptions |
| Android 版本 / SDK 级 | `summary.androidVersion` / `sdkLevel` | Descriptions |
| 分辨率 | `summary.resolution.width × height`（null →「未读取」） | Descriptions |
| 序列号 / 产品名 | `Device.serial` / `Device.product`（store） | 等宽，可复制 |
| 状态 | `Device.state`（dict） | Tag（实时） |
| 传输方式 / 连接方式 | `Device.transport` / `connectionMode`（dict） | Tag |

操作：「重新读取」（devices.detail）、「设为当前设备」（devices.select）。

**区块 B：系统属性（list Card）**

| 字段 | 来源 | 组件 |
|------|------|------|
| 属性名 | `DeviceDetail.properties[].key` | 等宽 |
| 值 | `DeviceDetail.properties[].value` | 等宽，可复制 |

虚拟滚动；关键字过滤为客户端包含匹配；空态：「未读取到属性」。

**区块 C：接入操作（Card）**

| 操作 | 显示条件 | Action | 反馈 |
|------|---------|--------|------|
| 切换到 TCP 端口… | transport=usb 且 state=device | 打开向导「无线（TCP 端口）」，预选本机 | 见 4.1 |
| 断开无线设备 | transport=tcp | devices.disconnect | 见 4.1 |
| 切回 USB | transport=tcp | devices.usb | 见 4.1 |
| 添加无线设备… | 总可用 | 打开向导 | 见 4.1 |

**区块 D：连接档案 / 区块 E：配对记录**：复用 4.1 的两张卡（同 Action）。

### 4.3 页面：截图与触控（`/console`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/console` → `views/ConsoleView.vue` |
| 页面类型 | **code**（画布点按 / 拖拽、坐标换算、MCP 来源图接管） |
| 进入条件 | 需当前设备且 state=device（否则顶部横幅并禁用操作） |
| 空态 | 「还没有截图」+ 按钮「截图」 |
| 数据来源 | 本机截图：`screen.capture` 响应；**MCP 来源截图：`event.activity` 中 type=screenshot 且 source=mcp 的事件（活动流水驱动）** |

**区块 A：截图画布（`components/ScreenshotCanvas.vue`）**

| 字段 / 元素 | 来源 | 组件 | 说明 |
|------------|------|------|------|
| 画面 | `Screenshot.png`（本机）或 `ActivityEvent.png`（MCP 来源，主进程已解码） | `<img>`（object-fit: contain） | 等比缩放；尺寸变化时保持比例 |
| 尺寸 | `Screenshot.width × height` / payload.width、height | 元信息条 | |
| 耗时 | `Screenshot.tookMs` / payload.tookMs | 元信息条 | 「320 ms」 |
| 时间 | `Screenshot.takenAt` / `ActivityEvent.at` | 元信息条 | |
| 来源 | `Screenshot.source` / `ActivityEvent.source`（dict activity_source） | Tag | 「本机」/「MCP 代理」；MCP 来源时 Tag 为紫色并显示「此图由 AI 编码代理截取」 |
| 悬停坐标 | 画布鼠标位置 → 屏幕坐标 | 浮层 | 实时换算 `x = round(clientX × width / renderedWidth)` |
| 最近一次点按 | `InputEvent.args`（tap 响应） | 浮层标记 | 画布上标记 1 秒 |

**坐标换算规则**：以图片渲染尺寸与原始尺寸的等比关系换算；`renderedWidth = min(容器宽, 容器高 × width / height)`；`screenX = round(offsetX × width / renderedWidth)`，Y 同理；四舍五入后若落在 `[0, width)` 之外则不发请求并提示「坐标超出屏幕范围」。

**MCP 来源截图的接管规则**（活动流水驱动）：

1. `useActivityStore` 收到 `event.activity`，type=screenshot：加入截图墙；同时写入 `lastScreenshotBySerial[serial]`。
2. 截图与触控页监听该映射：若事件的 serial 等于当前设备，画面切换为该图并显示「MCP 代理 · 时间」标记；本机随后点「截图」即恢复本机画面。
3. 若事件的 serial 不是当前设备，只在侧栏该设备项上显示一个小圆点，不打断当前画面。
4. 本机截图（`screen.capture`）成功后同样写入 `lastScreenshotBySerial`（source=client），两来源共用一条更新链路。

| 操作 | 触发 | Action | 前置 / 禁用 | 进行中 | 成功 | 失败 |
|------|------|--------|------------|--------|------|------|
| 截图 / 刷新截图 | 按钮「截图」、快捷键 F5 | screen.capture | state=device | 画面上覆盖半透明「正在截图…」 | 画面更新；元信息条更新 | SCR_CAPTURE_TIMEOUT →「截图超时（10 秒），设备负载高时会出现，重试」；SCR_CAPTURE_INVALID →「截图数据无效：<details.raw 摘要>」 |
| 保存截图 | 按钮「保存」 | screen.save `{ png, suggestedName: 'adbdeck-<serial>-<yyyyMMddHHmmss>.png' }` | 有画面 | 按钮转圈 | 「已保存到 <path>」；canceled 无提示 | SCR_SAVE_FAILED →「保存失败，检查目标路径」 |
| 点按 | 画布单击（按下与抬起位移 ≤ 3 px） | input.tap `{ serial, x, y }` | 有画面且 state=device | 标记点 | 自动刷新开 → 立即 screen.capture | INP_ARG_OUT_OF_RANGE →「坐标超出屏幕范围（宽×高）」；INP_EXEC_FAILED →「点按未执行：<message>」 |
| 滑动 | 画布按下拖拽后抬起 | input.swipe `{ serial, fromX, fromY, toX, toY, durationMs }`（durationMs = 实际拖拽毫秒，夹到 50–5 000） | 同上 | 拖拽轨迹线 | 自动刷新开 → screen.capture | 同上 |
| 自动刷新 | Switch（默认开） | — | — | — | — | — |

**区块 B：输入面板（`components/InputPanel.vue`）**

| 字段 | 来源 | 组件 | 校验 |
|------|------|------|------|
| 文本 | — | Input（占位「输入 ASCII 文本，回车发送」） | 非空；≤ 1 024；含非 ASCII 时行内提示「v1 只支持 ASCII，中文需在手机上用输入法输入」并禁用发送 |
| 按键 | dict android_keycode | 常用键按钮组（HOME、BACK、APP_SWITCH、POWER、VOLUME_UP、VOLUME_DOWN）+ Select「更多按键」（全部 code）+ InputNumber「键码 0–300」 | 三者任选 |

| 操作 | Action | 成功 | 失败 |
|------|--------|------|------|
| 发送文本 | input.text `{ serial, text }` | 输入框清空；自动刷新开 → screen.capture | INP_TEXT_ASCII_ONLY → 同行内提示；INP_EXEC_FAILED →「输入未执行：<message>」 |
| 发送按键 | input.key `{ serial, key }` | 按钮闪烁；自动刷新 | INP_KEY_UNKNOWN →「未知按键，用按键名或 0–300 的键码」 |

### 4.4 页面：应用（`/apps`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/apps` → `views/AppsView.vue` |
| 页面类型 | config |
| 查询条件 | 范围（Radio.Group：第三方 third_party / 全部 all，默认第三方）；关键字（Input，300 ms 防抖，按包名子串，传 keyword 并在客户端再过滤） |
| 工具栏 | 安装应用、刷新（每次向设备实读，无缓存） |
| 空态 | 「设备上没有应用」或「没有匹配的应用」 |

**区块 A：应用列表（虚拟滚动表格）**

| 列 | 来源 | 组件 | 说明 |
|----|------|------|------|
| 应用名 | `AppInfo.name` | 文本 | v1 等于包名 |
| 包名 | `AppInfo.package` | 等宽，可复制 | |
| 版本 | `AppInfo.versionName`（`versionCode`） | 文本 | 任一为空显示「—」；partial 时提示 |
| 系统 | `AppInfo.system` | Tag（「系统」/ 空） | |
| 已启用 | `AppInfo.enabled` | Tag（success / default「已停用」） | |
| 操作 | — | 启动 / 停止 / 卸载 | fixed right |

| 操作 | 按钮 | Action | 前置 / 禁用 | 进行中 | 成功 | 失败 |
|------|------|--------|------------|--------|------|------|
| 加载 / 切换范围 / 搜索 / 刷新 | — | apps.list `{ serial, scope, keyword }` | state=device | 表格加载态 | 列表更新 | APP_LIST_TIMEOUT →「读取应用列表超时，稍后重试或缩小范围」 |
| 安装应用 | 安装应用 → `dialog.openFile`（multiple，filters [{ name: 'Android 安装包', extensions: ['apk'] }]）→ 确认框 | apps.install `{ serial, apkPaths, replace }` | 已选文件 | 确认框内列表逐个显示「安装中 <文件>（已用时 N 秒）」 | 「已安装 N 个应用」；自动刷新列表 | APP_INSTALL_LOCAL_NOT_FOUND →「找不到安装包：<path>」；APP_INSTALL_FAILED → 按 details.reason：「签名与已安装版本不一致，先卸载旧版」/「设备存储不足」/「安装包版本低于已安装版本」/ 其他显示 reason；APP_INSTALL_TIMEOUT →「安装超时，设备可能仍在安装，稍后刷新查看」 |
| 启动 | 启动 | apps.start `{ serial, pkg }` | state=device | 行按钮转圈 | 「已启动 <name>」 | APP_START_NOT_FOUND →「应用未安装，刷新列表」；APP_START_NO_LAUNCHER → 弹窗「该应用没有入口界面。输入组件名（pkg/activity）启动」→ 确定后 apps.start `{ serial, pkg, component }`；APP_START_FAILED →「启动失败：<message>」 |
| 停止 | 停止 | apps.stop | state=device | 转圈 | 「已停止」 | 设备通用错误 |
| 卸载 | 卸载（确认：「卸载 <name>？应用数据会一并删除」） | apps.uninstall `{ serial, pkg }` | 非 system | 转圈 | 「已卸载」；行移除 | APP_UNINSTALL_FAILED →「卸载失败：<message>」 |

partial 提示条（`AppListResult.partial=true`）：「部分应用的版本信息未读取完整。」+「刷新」。

### 4.5 页面：文件（`/files`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/files` → `views/FilesView.vue` |
| 页面类型 | hybrid（路径栏 + 文件列表 + 传输队列） |
| 查询条件 | 路径（Input，默认 `/sdcard`；回车「前往」）；快捷目录 Radio.Group（/sdcard、/sdcard/Download、/sdcard/DCIM）；「返回上级」（路径为根时禁用） |
| 空态 | 「目录为空」或（FIL_PATH_NOT_FOUND）「目录不存在：<path>」；FIL_PATH_PERMISSION_DENIED →「该目录需要 root 权限，v1 不提供提权」；FIL_PATH_NOT_DIR →「这不是目录」 |

**区块 A：文件列表（虚拟滚动表格，目录优先、按名称）**

| 列 | 来源 | 组件 | 说明 |
|----|------|------|------|
| 名称 | `FileEntry.name`（`isDir` → 文件夹图标） | 链接（目录点击进入） | |
| 大小 | `FileEntry.size` | 文本（目录显示「—」） | 1024 进制 |
| 修改时间 | `FileEntry.mtime` | 时间 | null →「—」 |

多选（Checkbox）用于批量拉取。

**区块 B：传输队列（`components/TransferQueue.vue`）**

| 字段 | 来源 | 组件 | 说明 |
|------|------|------|------|
| 方向 | `FileTransfer.direction`（dict） | Tag | |
| 本地 ⇄ 设备 | `FileTransfer.local` → `remote` | 等宽，截断中间 | |
| 已传输 | `FileTransfer.bytes` | Progress（无总量：显示字节与进行条） | 每 200 ms 来自 `event.transfer` |
| 状态 | `FileTransfer.status`（dict） | Tag | failed 时行内显示 `message` |
| 用时 | `FileTransfer.durationMs` | 文本 | 终态显示 |

| 操作 | 按钮 | Action | 前置 | 进行中 | 成功 | 失败 |
|------|------|--------|------|--------|------|------|
| 进入 / 前往 / 返回 / 快捷 | — | files.list `{ serial, path }` | state=device | 表格加载态 | 列表与路径栏更新 | 见空态 / 错误态 |
| 推送文件 / 目录 | 推送 → `dialog.openFile`（multiple）或 `dialog.openDirectory` → 确认框（目标目录预填当前路径，可改） | files.push `{ serial, localPaths, remoteDir }` | 已选来源 | 队列行 running；进度条 | 「已推送 N 项」 | FIL_LOCAL_NOT_FOUND →「本地路径不存在」；FIL_PUSH_FAILED →「推送失败：<message>（目标目录是否存在？）」；FIL_TRANSFER_TIMEOUT →「传输超时，大文件可分批」 |
| 拉取 | 选中条目 → 拉取 → `dialog.openDirectory` | 逐项 files.pull `{ serial, remotePath: entry.path, localDir }` | 选中 ≥ 1 | 同上 | 「已拉取 N 项」 | FIL_LOCAL_UNWRITABLE →「本地目录不可写，换一个目录」；FIL_PULL_FAILED →「拉取失败：<message>」 |

说明：v1 契约没有传输取消通道，队列不提供「取消」（见第 7 章待跟进）。

### 4.6 页面：终端（`/terminal`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/terminal` → `views/TerminalView.vue` |
| 页面类型 | **code**（流式输出、虚拟终端、历史导航） |
| 布局 | 左：输出区 + 输入区；右：历史面板（可折叠） |
| 空态 | 「输入一条 shell 命令，回车运行。↑ ↓ 浏览历史。」 |

**区块 A：输出区（`components/TerminalOutput.vue`，等宽字体，虚拟滚动）**

| 元素 | 来源 | 说明 |
|------|------|------|
| 命令回显 | `event.command` kind=start 的 `record.command` | `$ <command>` |
| 输出行 | kind=chunk 的 `text`，按 `stream`（stdout 默认色 / stderr 错误色） | 每 50 ms 合并渲染 |
| 尾行 | kind=state 的 `record`（status dict command_status、exitCode、durationMs、truncated） | 「退出码 0 · 320 ms · 成功」；timeout →「超过 N 秒未结束，已终止」；cancelled →「已取消」；truncated →「输出超过 1 MB，已截断」 |
| 运行计数 | store 中本设备 running 命令数 | 「运行中 N」（上限 4） |

**区块 B：输入区**

| 字段 | 来源 | 组件 | 校验 |
|------|------|------|------|
| 命令 | — | Input（占位「shell 命令」） | 非空，≤ 4 096 |
| 超时 | — | InputNumber（秒，默认 30，1–600）→ 换算 timeoutMs | 范围校验 |

**区块 C：历史面板（本设备，会话内，200 条）**

| 列 | 来源 | 组件 |
|----|------|------|
| 命令 | `CommandRecord.command`（截断 80 字符） | 文本（点击 → 载入该条输出） |
| 状态 | `CommandRecord.status`（dict） | Tag |
| 耗时 | `CommandRecord.durationMs` | 文本 |
| 开始时间 | `CommandRecord.startedAt` | 时间 |
| 操作 | — | 重跑 |

| 操作 | 触发 | Action | 前置 / 禁用 | 进行中 | 成功 | 失败 |
|------|------|--------|------------|--------|------|------|
| 运行 | 回车 / 「运行」 | shell.run `{ serial, command, timeoutMs }` | state=device；运行中 < 4 | 输入区「运行中」；取消按钮出现 | 尾行显示终态；写入历史 | CMD_ARG_TOO_LONG →「命令超过 4096 字符，拆成多条」；CMD_ARG_TIMEOUT_RANGE →「超时须在 1–600 秒」；CMD_QUEUE_FULL →「该设备排队命令已满（32 条），等运行中的结束」；设备通用错误 |
| 取消 | 「取消」 | shell.cancel `{ commandId }` | 有运行中命令 | 按钮转圈 | 尾行「已取消」 | 不失败 |
| 重跑 | 历史行「重跑」 | shell.run（原 command 与 timeoutMs） | 同运行 | 同运行 | 同运行 | 同运行 |
| 清空历史 | 「清空」（确认：「清空本设备的命令历史？」） | — （store 本地） | — | — | 列表清空 | — |
| ↑ / ↓ | 键盘 | — | 焦点在输入框 | — | 在历史中切换填充输入框 | — |

### 4.7 页面：日志（`/logs`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/logs` → `views/LogsView.vue` |
| 页面类型 | **code**（高频流、虚拟滚动、过滤栏） |
| 进入行为 | 进入页面且 state=device 时自动 `logcat.start`（沿用上次过滤条件）；离开页面、切换设备、设备离开 device 时自动 `logcat.stop` |
| 空态 | 「等待日志…」；过滤后无行：「当前过滤条件下暂无日志」 |

**区块 A：过滤栏（`components/LogcatFilterBar.vue`）**

| 字段 | 来源 | 组件 | 说明 |
|------|------|------|------|
| 最低级别 | `LogcatFilters.levelMin`（dict log_level） | Select（V–F，默认 V） | |
| 标签 | `LogcatFilters.tags` | Select（mode=tags，自由输入 `tag` 或 `tag:level`） | |
| 进程 | `LogcatFilters.pid` | InputNumber | 提示：「进程号可在终端用 `pidof <包名>` 查询」 |
| 关键字 | `LogcatFilters.keyword` | Input（防抖） | 包含匹配 |

变更 → 防抖 300 ms → `logcat.updateFilters`（会话重启、会话 id 不变）；「清屏」为本地操作（清空渲染缓冲）。

**区块 B：会话控制与状态**

| 元素 | 来源 | 说明 |
|------|------|------|
| 开始 / 停止 | logcat.start / logcat.stop | 运行中显示「停止」 |
| 状态行 | `LogcatSession.startedAt`、store 行计数、`event.logcat.dropped` | 「运行中 · 已接收 N 行 · 已丢弃 N 行」；ended 时按 `endReason`（dict）显示：device_lost →「设备离线，日志已停止」 |
| 自动滚动 | Switch（默认开；用户向上滚动时自动关闭，滚到底部恢复） | |

**区块 C：日志表（虚拟列表，渲染缓冲尾部 2 000 行）**

| 列 | 来源 | 组件 |
|----|------|------|
| 时间 | `LogcatLine.time` | 等宽（`HH:mm:ss.mmm`） |
| 进程 | `LogcatLine.pid` | 等宽 |
| 级别 | `LogcatLine.level`（dict log_level） | Tag |
| 标签 | `LogcatLine.tag` | 等宽 |
| 内容 | `LogcatLine.message` | 等宽，自动换行 |

| 操作 | Action | 失败 |
|------|--------|------|
| 开始 | logcat.start `{ serial, filters }` | LOG_START_FAILED →「无法开始日志，确认设备在线后重试」 |
| 过滤变更 | logcat.updateFilters `{ sessionId, filters }` | LOG_ARG_INVALID → 字段级提示 |
| 停止 | logcat.stop `{ sessionId }` | 不失败 |

不提供导出（PRD 6.2）；文本可选中复制。

### 4.8 页面：活动流水（`/activity`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/activity` → `views/ActivityView.vue` |
| 页面类型 | hybrid（Tabs：流水 / 截图墙） |
| 数据来源 | 仅 `event.activity`（本机与 MCP 两来源）；环形 2 000 条事件、200 张截图 / 100 MB |
| 查询条件（流水 Tab，客户端过滤） | 来源（Select activity_source，默认全部）；类型（Select activity_type）；设备（Select 自设备列表）；时间范围（RangePicker，可选） |
| 空态 | 「还没有活动。操作设备或让 AI 编码代理调用 MCP 工具后，这里会出现记录。」 |

**区块 A：流水列表（虚拟滚动）**

| 列 | 来源 | 组件 | 摘要规则 |
|----|------|------|---------|
| 时间 | `ActivityEvent.at` | 时间 | |
| 类型 | `ActivityEvent.type`（dict） | Tag + 图标 | |
| 来源 | `ActivityEvent.source`（dict） | Tag（mcp 紫色） | |
| 设备 | `ActivityEvent.serial` → 设备型号 | 文本 | 无设备时「—」 |
| 摘要 | `ActivityEvent.payload` | 文本 / 缩略图 | screenshot：「截图 W×H · N ms」+ 缩略图；command：命令预览（≤ 256）+ 状态 Tag + 退出码 + 耗时；input：inputType + args；app：action label + package + 结果；file：direction label + remote + bytes + 状态 Tag；connection：action label + host:port + 结果 |

| 操作 | 触发 | 行为 |
|------|------|------|
| 查看命令详情 | 点击 command 行 | 抽屉：本机命令显示完整 stdout / stderr（取自 `useTerminalStore` 同 id 记录）；MCP 命令显示 payload 的 stdoutPreview / stderrPreview（各 ≤ 4 KB） |
| 查看截图 | 点击 screenshot 缩略图 | 大图查看器（`components/ImageViewer.vue`）：保存 → screen.save；删除（仅本地墙） |
| 清空 | 「清空」（确认：「清空活动流水？截图墙不受影响」） | 清空流水列表（本地） |

**区块 B：截图墙（`components/ScreenshotWall.vue`）**

| 元素 | 来源 | 说明 |
|------|------|------|
| 缩略图 | `ActivityEvent.png`（两来源） | 网格，等比；角标：来源 Tag + 时间 |
| 大图操作 | — | 保存（screen.save `{ png, suggestedName }` →「已保存到 <path>」/ SCR_SAVE_FAILED）；删除（本地） |

**失败处理**：本页除 screen.save 外没有 invoke；screen.save 失败按 6.3 文案提示，截图仍留在墙中。

**区块 C：未读角标**：侧栏「活动流水」项显示自上次进入页面以来的新事件数（最大显示 99），进入页面清零。

### 4.9 页面：MCP 接入（`/mcp`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/mcp` → `views/McpView.vue` |
| 页面类型 | config |
| 说明区（页面顶部） | 「把 adbdeck 的 MCP 服务登记到 AI 编码工具。写入前会备份配置文件，只新增或更新本服务的条目，其他内容保持不变；失败时自动恢复原文件。」 |
| 查询条件 | 无；工具栏「重新检测」 |
| 空态 | 不适用（固定三行） |

**区块 A：注册状态表（固定顺序 zcode / cursor / codex）**

| 列 | 来源 | 组件 | 说明 |
|----|------|------|------|
| 工具 | `McpRegistration.tool`（dict ai_tool） | 文本 + 图标 | |
| 状态 | `McpRegistration.status`（dict registration_status） | Tag | stale 时附「安装路径已变化，需更新」；failed 时行内显示 `error.message` |
| 配置文件 | `McpRegistration.configPath`、`exists` | 等宽 | exists=false →「未检测到配置文件」 |
| 当前条目 | `McpRegistration.command`、`args` | 等宽（折叠） | stale 时并列显示 `expectedCommand` / `expectedArgs` |
| 上次注册 | `McpRegistration.registeredAt`、`backupPath` | 时间 / 等宽 | 空 →「—」 |
| 操作 | — | 注册 / 更新 / 导出片段 | |

| 操作 | 按钮 | Action | 前置 | 进行中 | 成功 | 失败 |
|------|------|--------|------|--------|------|------|
| 加载 / 重新检测 | 重新检测 | mcp.status | 总可用 | 表格加载态 | 三行状态更新 | 不失败（failed 在行内） |
| 一键注册 | 勾选工具 → 「注册所选工具」→ 确认框（列出将写入的 configPath 与将写入的 command / args） | mcp.register `{ tools }` | 勾选 ≥ 1 | 确认框内逐行「写入中…」 | 「已注册 N 个工具」+ 每行 backupPath | MCP_NODE_NOT_FOUND →「找不到 Node.js。安装 Node 22+ 并确保在 PATH 中后重试」；MCP_CONFIG_INVALID →「配置文件解析失败，未写入：<path>。修复格式后重试」；MCP_CONFIG_UNSUPPORTED →「Codex 配置用了本工具暂不支持的 TOML 写法，未写入。可点「导出片段」手工添加」；MCP_BACKUP_FAILED →「备份失败，未写入。检查目录权限」；MCP_WRITE_FAILED →「写入失败，已恢复原文件。关闭占用该文件的程序后重试」；MCP_VALIDATION_FAILED →「写入后校验失败，已恢复原文件」；MCP_CONFIG_UNREADABLE →「配置文件不可读，检查文件权限」 |
| 导出片段 | 导出片段 → 弹窗 | mcp.export `{ tool }` | 总可用 | 弹窗加载态 | 弹窗显示片段（代码块，语言标签 = format） | MCP_TOOL_UNKNOWN →「未知工具」 |

**区块 B：导出弹窗**

| 元素 | 来源 | 说明 |
|------|------|------|
| 片段 | `fragment`（`format` dict config_format） | 代码块，只读 |
| 条目 | `entry.command`、`entry.args` | 等宽 |
| 占位提示 | 响应 warning.code = MCP_NODE_NOT_FOUND | 「未找到 Node.js，片段中 command 为占位符，请替换为本机 node 路径」 |

| 操作 | Action | 反馈 |
|------|--------|------|
| 复制 | clipboard.write `{ text: fragment }` | 「已复制」 |
| 保存为文件 | dialog.saveFile `{ defaultName: 'adbdeck-mcp.' + (format === 'toml' ? 'toml' : 'json'), content: fragment }` | 「已保存到 <path>」；SYS_WRITE_FAILED →「保存失败，检查目标路径」 |

### 4.10 页面：设置（`/settings`）

| 项 | 内容 |
|----|------|
| 路由 / 视图 | `/settings` → `views/SettingsView.vue` |
| 页面类型 | config（4 张表单卡） |
| 查询条件 | 无 |
| 空态 | 不适用：始终显示当前设置与环境结果 |
| 加载 | 进入页面：settings.get、env.detect、hub.status、app.info 并行 |
| 失败处理 | settings.get 失败 → CFG_STORE_CORRUPT 以 warning 提示「配置文件损坏，已备份并重置为默认值」；settings.update 失败 → CFG_WRITE_FAILED「未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试」（通用写盘失败文案，所有写盘场景共用；切换当前设备时若仅记忆值写盘失败，提示「已切换到该设备，但未能记住这次选择（配置文件写入失败），下次启动需要重新选择」）；其余见各卡片操作列 |

**区块 A：调试环境**

| 字段 | 来源 | 组件 | 说明 |
|------|------|------|------|
| adb 路径 | `AdbEnv.path` | 等宽（可复制） | ok=false 显示「未找到 adb」 |
| 版本 | `AdbEnv.version` | 文本 | |
| 来源 | `AdbEnv.source`（dict adb_source） | Tag | 手动指定 / 环境变量 / 系统路径 |
| 错误 | `AdbEnv.error.message` | 警告文本 | ok=false 时 |

| 操作 | 按钮 | Action | 反馈 |
|------|------|--------|------|
| 重新检测 | 重新检测 | env.detect | 结果回显 |
| 选择 adb 路径 | 选择 adb 路径 → `dialog.openFile`（filters [{ name: 'adb 可执行文件', extensions: ['exe', ''] }]） | env.setAdbPath `{ adbPath }` | 确认框：「修改 adb 路径会重启设备跟踪，并结束正在进行的日志与命令。继续？」→「已更新，正在重新检测」；随 `event.env` 回显；SYS_ARG_INVALID →「文件不可用，未保存」；CFG_WRITE_FAILED →「已切换，但未能保存」 |
| 恢复自动探测 | 恢复自动探测 | env.setAdbPath `{ adbPath: null }` | 同上 |

**区块 B：通用**

| 字段 | 来源 | 组件 | Action |
|------|------|------|--------|
| 界面语言 | `ClientConfig.locale`（dict locale） | Select（禁用，仅「简体中文」） | — （说明：「v1 预设简体中文，切换在后续版本提供」） |
| 记住上次选中的设备 | `ClientConfig.rememberLastDevice` | Switch（默认开） | settings.update `{ patch: { rememberLastDevice } }` →「已保存」 |
| 同步通道端口 | `ClientConfig.hubPort` | InputNumber（空 = 每次随机；1–65535） | settings.update `{ patch: { hubPort } }` →「已保存，下次启动生效」 |

**区块 C：同步通道**

| 字段 | 来源（`ipc:hub.status` / `event.hub`） | 说明 |
|------|------|------|
| 状态 | `status`（listening →「监听中」；stopped →「已停止」） | Tag |
| 端口 | `port` | 等宽 |
| 在线代理数 | `connections` | 数字 |

说明行：「AI 编码代理经 MCP 操作设备时，截图与命令会实时显示在活动流水。客户端未运行时代理仍可工作。」

**区块 D：关于**

| 字段 | 来源（`ipc:app.info`） |
|------|------|
| 版本 / 核心版本 | `version` / `coreVersion` |
| Node / Electron | `nodeVersion` / `electron` |
| 平台 | `platform`（dict platform） |

## 5. 路由定义（FX-122 ~ FX-125）

| path | name | 视图 | 守卫 | 侧栏导航 |
|------|------|------|------|---------|
| `/` | — | 重定向：有当前设备 → `/console`，否则 `/devices` | — | — |
| `/devices` | devices | DevicesView | 无 | 「设备」（侧栏顶部设备列表即此视图） |
| `/devices/:serial` | device-detail | DeviceDetailView | serial 不在列表 → 页内空态 | 从设备列表进入 |
| `/console` | console | ConsoleView | requiresDevice | 控制台 / 截图与触控 |
| `/apps` | apps | AppsView | requiresDevice | 控制台 / 应用 |
| `/files` | files | FilesView | requiresDevice | 控制台 / 文件 |
| `/terminal` | terminal | TerminalView | requiresDevice | 控制台 / 终端 |
| `/logs` | logs | LogsView | requiresDevice | 控制台 / 日志 |
| `/activity` | activity | ActivityView | 无 | 协同 / 活动流水（未读角标） |
| `/mcp` | mcp | McpView | 无 | 协同 / MCP 接入 |
| `/settings` | settings | SettingsView | 无 | 其他 / 设置 |
| `/:pathMatch(.*)*` | not-found | 重定向 `/devices` | — | — |

`requiresDevice` 守卫：当前设备存在且 state=device → 放行；存在但 state ≠ device → 放行并由页内横幅禁用操作；不存在 → 重定向 `/devices` 并提示「请先选择一台设备」。

## 6. 全局一致性（FX-126 ~ FX-137）

### 6.1 组件与文件落点（栈规约 §2）

| 类别 | 落点 | 清单 |
|------|------|------|
| 视图 | `src/renderer/src/views/*.vue` | DevicesView、DeviceDetailView、ConsoleView、AppsView、FilesView、TerminalView、LogsView、ActivityView、McpView、SettingsView |
| 布局 | `src/renderer/src/layouts/AppLayout.vue` | 侧栏 + 当前设备条 + `<router-view>` |
| 复用组件 | `src/renderer/src/components/*.vue` | DeviceSidebar、CurrentDeviceBar、AddWirelessDialog、ProfilesCard、PairingsCard、ScreenshotCanvas、InputPanel、TransferQueue、TerminalOutput、LogcatFilterBar、ScreenshotWall、ImageViewer、EmptyState |
| 状态 | `src/renderer/src/stores/*.ts` | env、devices、activity、profiles、terminal、logcat、transfers、mcp |
| IPC 访问层 | `src/renderer/src/api/*.ts` | 按资源分文件（devices.ts、screen.ts、input.ts、apps.ts、files.ts、shell.ts、logcat.ts、mcp.ts、settings.ts、dialog.ts）；组件不直写 `window.adbdeck`（EW-05） |
| 字典 | `src/renderer/src/constants/dict.ts` | 由枚举池生成 |
| 文案 | `src/renderer/src/locales/zh-CN.ts` | 全部用户可见文案 |
| 路由 | `src/renderer/src/router/index.ts` | 第 5 章 |

### 6.2 按钮可见性规则（operList 的工具形态等价）

前端维护完整按钮集合；可见 / 禁用由界面状态决定（无后端 operList）：

| 条件 | 影响 |
|------|------|
| 当前设备不存在 | 需设备页面重定向 |
| state=unauthorized / offline / recovery | 页内横幅；全部设备操作禁用 |
| transport=tcp | 显示「断开」「切回 USB」，隐藏「切换到 TCP 端口」 |
| transport=usb 且 state=device | 显示「切换到 TCP 端口」 |
| AppInfo.system=true | 隐藏「卸载」 |
| 运行中命令数 ≥ 4 | 禁用「运行」并提示 |
| 日志会话运行中 | 显示「停止」，隐藏「开始」 |
| 任一 invoke 进行中 | 触发控件 loading，重复触发禁用 |

### 6.3 错误码 → 文案表（全局复用）

| code | 文案 |
|------|------|
| ADB_ENV_NOT_FOUND | 未找到 adb：请安装 Android platform-tools，或在设置中指定 adb 路径 |
| ADB_ENV_UNUSABLE | adb 不可用（<path>）：请在设置中更换路径 |
| ADB_ENV_TIMEOUT | 检测 adb 超时，稍后重试 |
| DEV_LIST_TIMEOUT | 读取设备列表超时，稍后重试 |
| DEV_STATE_OFFLINE | 设备离线，重新连接后自动刷新 |
| DEV_STATE_UNAUTHORIZED | 未授权：请在设备上允许 USB 调试 |
| DEV_STATE_LOST | 设备已断开，操作未完成 |
| DEV_SERIAL_NOT_FOUND | 设备已不在线，刷新列表 |
| DEV_PROPS_TIMEOUT | 读取属性超时，点「重新读取」 |
| DEV_CONNECT_FAILED / DEV_CONNECT_TIMEOUT / DEV_CONNECT_UNPAIRED | 见 4.1 连接向导 |
| DEV_DISCONNECT_FAILED | 断开失败：<message> |
| DEV_TCPIP_NOT_USB / DEV_TCPIP_FAILED / DEV_TCPIP_REAPPEAR_TIMEOUT | 见 4.1 连接向导 |
| DEV_USB_SWITCH_FAILED | 切回 USB 失败：<message> |
| DEV_PAIR_* | 见 4.1 连接向导 |
| SCR_CAPTURE_TIMEOUT / SCR_CAPTURE_INVALID / SCR_SAVE_FAILED | 见 4.3 |
| INP_ARG_OUT_OF_RANGE / INP_TEXT_ASCII_ONLY / INP_KEY_UNKNOWN / INP_EXEC_FAILED | 见 4.3 |
| APP_* | 见 4.4 |
| FIL_* | 见 4.5 |
| CMD_ARG_EMPTY | 请输入命令 |
| CMD_ARG_TOO_LONG | 命令超过 4096 字符，拆成多条 |
| CMD_ARG_TIMEOUT_RANGE | 超时须在 1–600 秒 |
| CMD_QUEUE_FULL | 该设备排队命令已满（32 条），等运行中的结束 |
| LOG_START_FAILED / LOG_ARG_INVALID | 见 4.7 |
| CFG_STORE_CORRUPT（warning） | 配置文件损坏，已备份并重置为默认值 |
| CFG_WRITE_FAILED | 未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试 |
| CFG_WRITE_FAILED（切换当前设备，warning） | 已切换到该设备，但未能记住这次选择（配置文件写入失败），下次启动需要重新选择 |
| CFG_PROFILE_ALIAS_DUPLICATE | 别名已存在，请换一个 |
| CFG_PROFILE_VALIDATE_FAILED | 主机或端口格式不正确 |
| CFG_PROFILE_NOT_FOUND / CFG_PAIRING_NOT_FOUND | 记录已不存在，列表已刷新 |
| MCP_* | 见 4.9 |
| SYS_ARG_INVALID | <details.message>（字段级提示） |
| SYS_WRITE_FAILED | 保存失败，检查目标路径 |
| 其他 / 未知 | 操作失败：<message>（<code>） |

### 6.4 文案规范样例（ER-04）

| 场景 | 推荐 | 禁用 |
|------|------|------|
| 成功 | 「已保存」「已断开 192.168.1.8:5555」「已安装 2 个应用」 | 「操作成功完成！」「太棒了」 |
| 失败 | 「未找到 adb：请安装 platform-tools，或在设置中指定路径」 | 「发生错误」「出错了！！！」 |
| 空态 | 「没有发现设备。用 USB 线连接手机并允许 USB 调试，或添加无线设备。」 | 「暂无数据」 |
| 确认 | 「卸载 com.example.app？应用数据会一并删除」 | 「您确定要执行此操作吗？」 |

## 7. 交互确认（无人值守默认）与待复核

### 7.1 分册 7 项确认的默认取值

| # | 确认项 | 默认取值（依据） |
|---|--------|-----------------|
| 1 | 模块元信息 | 编码 device-console；App adbdeck-desktop；业务类型「工具型」（三类均不适用）；页面类型见 1.2 |
| 2 | 查询条件 | 设备 / 档案 / 配对 / MCP 无筛选（PRD 6.1）；应用 scope + keyword；文件路径；日志 levelMin / tags / pid / keyword；活动流水来源 / 类型 / 设备 / 时间（客户端过滤）；属性关键字（客户端） |
| 3 | 表格列 | 无业务编码列，不设 fixed-left 编码列；名称 → 分类 → 状态 → 数值 / 时间 → 操作（fixed right）；长列表虚拟滚动，不分页 |
| 4 | operList | 不依赖后端 operList；按钮集合由前端维护，可见 / 禁用按 6.2 的状态规则；无权限 key |
| 5 | 表单分组 | 字段 < 5 的表单用 Dialog（添加无线设备向导、连接档案、安装确认、指定组件、导出）；设置页为独立页面 4 张卡；按钮组合统一「确定 / 取消」，无「提交」 |
| 6 | 详情 Card | 设备详情 5 张卡（概要 / 系统属性 / 接入操作 / 连接档案 / 配对记录）；子表列见 4.2 |
| 7 | 页面类型覆盖 | code：截图与触控、终端、日志；hybrid：设备详情与连接、文件、活动流水；其余 config |
| 栈规约默认 | 主题 / 语言 / 反馈 | 暗色优先无开关；简体中文；长耗时操作进行中 + 结果反馈（栈规约 §4） |

### 7.2 待复核裁决

| # | 裁决 | 说明 |
|---|------|------|
| UI-1 | 侧栏即设备列表，未选设备时整页落地 `/devices` | 一屏一视图下避免重复两个设备列表页 |
| UI-2 | 添加无线设备用 Dialog 向导（三种方式 Radio 切换，两步） | 字段 ≤ 4，Dialog 足够；进度由 `event.pairing` 驱动 |
| UI-3 | 截图与触控页接管当前设备的 MCP 来源截图 | 满足「活动流水驱动」；非当前设备只打圆点不打断 |
| UI-4 | 滑动时长取实际拖拽毫秒（夹到 50–5 000） | 无独立输入框；需要精确时长可待后续版本加输入 |
| UI-5 | 终端历史 / 活动流水 / 截图墙 / 命令输出缓冲均为渲染层会话内状态 | 与 IPC 文档 I-09 / I-10 一致 |
| UI-6 | 日志页进入自动开始、离开自动停止 | 符合「每设备 1 个活跃会话」与长驻进程清理要求 |
| UI-7 | 「按应用过滤日志」v1 不做 | 需「按包名取进程号」的核心能力（契约缺口，记入待跟进，不私自发明通道）；用终端取 pid 后填入 |
| UI-8 | 文件传输不提供「取消」 | IPC 契约未定义传输取消通道（缺口，记入待跟进；若补齐建议命名 files.cancel） |
| UI-9 | 未读角标、最近输入标记、悬停坐标浮层为锦上添花项 | 可在实现期按工时裁剪，不影响功能面 |
| UI-10 | hash 路由模式 | Electron 文件协议下最简；如改 history 模式需服务端重写 |
| UI-11 | 时间 / 字节 / 耗时显示格式 | 1.4 约定，可按偏好调整 |

**契约缺口（待跟进，不私自发明通道）**：① 传输取消通道（IPC 契约未定义；补齐时建议命名 files.cancel，并需核心能力支持取消）；② 「按包名取进程号」的核心能力与通道（供日志按应用过滤）；③ 日志导出（PRD 6.2 明确不提供，非缺口，仅记录）。

## 8. 输出校验

### 8.1 机械自检表（PS-M1 ~ PS-M6）

| # | 自检项 | 核对方法 | 结果 | 证据 |
|---|--------|---------|------|------|
| PS-M1 | 章节结构完整 | 1 元信息（1.1–1.4）、2 Action 定义、3 字典 Key、4 页面规格（4.1–4.10）、5 路由、6 全局一致性（6.1–6.4）、7 交互确认与待复核、8 输出校验、9 更新记录 | ✅ | 本文目录 |
| PS-M2 | Action ↔ IPC 通道一一对齐 | 47 个请求通道各出现 1 行；请求字段名集合与 IPC 契约「请求载荷」一致；响应类型（字段名集合 / 类型名 / 是否数组）一致；PageSpec 引用的通道均在契约中 | ✅ | 脚本 d4-check 51 项全过；变异测试（故意改错 1 个字段名 / 1 个响应类型 / 1 个通道名）全部被捕获 |
| PS-M3 | 字典引用有定义 | 19 个 dictKey 均在枚举池 / 公共枚举中且标注来源池；8 个状态类字典的颜色映射覆盖全部 code | ✅ | 第 3 章；脚本核对 |
| PS-M4 | 广播订阅齐全 | 事件订阅表与契约 8 个广播通道一一对应；截图页明示承接 MCP 来源截图（活动流水驱动）、本机截图与保存 | ✅ | 第 2 章事件表、4.3；脚本核对 |
| PS-M5 | 页面要素齐全 | 10 页均有路由 / 视图 / 类型 / 空态 / 失败说明；路由表 10 个视图与 1.2 清单一一对应（12 条路由，path 无重复）；全部 47 个 Action 在页面规格中被引用 | ✅ | 脚本核对 |
| PS-M6 | 占位符 / 更新记录 | 无占位符；第 9 章含 v1.0 initial 行且日期 ≤ 文档头 | ✅ | 脚本核对 |

### 8.2 逐条核查（FX 按节 + CT 逐条）

| 清单 | 结果 | 说明 |
|------|------|------|
| FX-001 ~ 005 模块元信息 | ✅ | 1.1 |
| FX-006 ~ 016 Action 定义 | ✅ | 第 2 章：一通道一 Action，字段照抄契约，无臆造 |
| FX-017 ~ 020 字典 Key 清单 | ✅ | 第 3 章：18 个 dictKey 标注来源池与颜色 |
| FX-021 ~ 051 列表页 | ✅ / ⬚ | 查询条件、列、工具栏、行操作、空态齐备；分页 ⬚（不分页，PRD 6.1）；导出 ⬚（仅截图与片段导出） |
| FX-052 ~ 112 表单页 | ✅ / ⬚ | 表单均为 Dialog（向导 / 档案 / 安装 / 指定组件 / 导出）与设置页卡片；字段来自请求载荷；分步表单的 generate-id / step_complete_status / 多路由 ⬚（工具形态，向导为前端两步） |
| FX-113 ~ 121 详情页 | ✅ | 4.2 五张卡，数据源标注 |
| FX-122 ~ 125 路由定义 | ✅ | 第 5 章，路由 ↔ 视图 1:1，守卫规则明确 |
| FX-126 ~ 137 全局一致性 | ✅ | 6.1 落点、6.2 可见性、6.3 错误文案、6.4 文案样例 |
| FX-138 ~ 141 文档版本与变更记录 | ✅ | 头部属性表 + 第 9 章 |
| CT-001 Action 路径 ↔ IPC 通道 | ✅ | 47/47 |
| CT-002 请求 / 响应字段 ↔ 页面字段 | ✅ | 字段表「来源」列只引用契约 data / 事件字段 |
| CT-003 枚举值前后端一致 | ✅ | 字典由池生成 |
| CT-004 所有 Action 有对应接口 | ✅ | 无契约外 Action |
| CT-005 列表字段来源（listVO 等价） | ✅ | Device[] / AppInfo[] / FileEntry[] / ConnectionProfile[] / Pairing[] / McpRegistration[] |
| CT-006 表单字段来源（saveAO 等价） | ✅ | 各 Dialog 字段 = 请求载荷字段 |
| CT-007 字典 Key ↔ 枚举类型 | ✅ | 第 3 章 |
| CT-008 分步表单 generate-id / save-{business} | ⬚ | 无业务单据分步表单 |

## 9. 更新记录（FX-138 ~ FX-141）

| 版本 | 日期 | 变更类型 | 变更内容 |
|------|------|---------|---------|
| v1.0 | 2026-12-01 | initial | 首次生成：10 个视图（侧栏 + 一屏一视图）PageSpec；Action 47 个（与 IPC 请求通道一一对应）+ 事件订阅 8 个；字典 Key 18 个；路由 12 条；交互确认默认 7 项 + 栈规约默认 3 项；待复核 11 项、契约缺口 2 项 |
| v1.1 | 2026-12-01 | interface_changed / copy_changed | /fix（Gate 2 W-02 / W-08）：apps.list Action 去掉已移除的 `force` 字段，刷新按钮语义改为「每次向设备实读」；CFG_WRITE_FAILED 文案中性化，切换当前设备场景改用专属提示「已切换到该设备，但未能记住这次选择…」（6.4 错误码文案表 + 设置页失败处理） |
