# business-concepts — 对象模型

## 对象表

| 对象 | 英文 | 定义 | 关键字段 |
|------|------|------|---------|
| 设备 | Device | 一台经 adb 可达的 Android 设备（真机或模拟器），以序列号唯一标识 | serial、state、model、brand、transport（usb/tcp）、connectionMode |
| 连接方式 | ConnectionMode | 设备接入途径，共三种：USB；无线调试（Android 11+ 配对码 / 二维码配对后连接）；无线 TCP（`adb tcpip` 后 connect） | mode、host、port |
| 已配对设备 | PairedDevice | 与本机配对过（或经 TCP 端口接入过）的无线设备的**连接地址**记录；配对并连接成功后自动写入，可编辑 IP / 端口 / 别名、一键连接、刷新端口；配对凭据由 adb 自身保存，配对端口与凭据永不写入；属客户端配置，持久化在用户目录 | id、alias、host、port（连接端口）、connectionMode、pairedAt?、lastConnectedAt? |
| 配对流程 | PairingFlow | 一次无线调试接入的多步流程（配对码或二维码配对 → 发现连接端口 → 连接），在设备出现之前即存在、以 host:port 标识；配对码 / 二维码密码只在内存中经 stdin 传给 adb，不进 argv、日志、活动事件与任何持久化 | method、state、host、port、startedAt、error |
| mDNS 服务条目 | MdnsService | 一次无线服务发现得到的局域网无线调试服务（配对服务 / 连接服务）；值对象，不持久化 | name、serviceType、host、port |
| 设备属性 | DeviceProperty | `getprop` 的键值对（型号、Android 版本、SDK 级、分辨率等），附中文名（仅常见属性）与所属分组两项由共享核心按键名标注的派生信息 | key、value、label?、group |
| 应用 | AppInfo | 设备上已安装的 APK；name v1 取包名（显示名需 aapt 解析 APK，不在 v1） | package、name、versionName、versionCode、system、enabled |
| 截图 | Screenshot | `screencap` 得到的 PNG 字节及元数据；不可变；双投递对象（代理拿到 image，客户端在线时同步显示） | id、serial、width、height、bytes、takenAt、source、tookMs |
| 输入事件 | InputEvent | 对设备的一次触控/按键：tap / swipe / text / keyevent；不可变记录 | id、type、args、serial、source |
| 命令记录 | CommandRecord | 一次 adb shell 命令的完整生命周期（人 or 代理发起均记录）；双投递对象 | id、serial、argv、stdout、stderr、exitCode、startedAt、durationMs、status、source、truncated |
| 文件传输 | FileTransfer | 一次 push / pull；有进行中 / 成功 / 失败状态 | id、serial、direction、local、remote、bytes、status |
| 文件条目 | FileEntry | 设备文件系统的一项 | path、name、size、isDir、mtime |
| 日志会话 | LogcatSession | 一段实时 logcat 订阅；开始 / 停止有生命周期，每设备同时只有 1 个活跃会话 | id、serial、filters（tag / level / pid / keyword）、startedAt、endedAt、endReason、droppedLines |
| 日志行 | LogcatLine | logcat 输出的一行，随日志会话环形缓冲（值对象） | time、pid、level、tag、message |
| 活动事件 | ActivityEvent | 任意来源（客户端 / MCP）的操作流水，驱动客户端「活动流水」与截图墙同步显示；不可变；只存设备 serial 与操作记录 id，不复制内容 | id、type、serial、source、at、payload |
| MCP 注册 | McpRegistration | 把 MCP 服务登记到某个 AI 工具配置的状态与结果，每个工具一条；状态每次进入页面重新检测，不持久化 | tool、configPath、command、args、backupPath、backupAt、registeredAt、status、error |
| 客户端设置 | ClientConfig | 客户端持久化设置（单例，用户目录 JSON）；只存用户配置，不存设备状态 | adbPath、locale、lastSerial、hubPort、rememberLastDevice |

## 状态机

**设备连接状态**（事实源 = adb，UI 只展示查询结果）：

```
absent ──(USB 插入 / connect 成功 / 配对后 connect)──▶ device
device ──(拔出 / 断网 / 超时)──▶ offline 或 absent
device ──(adb 重启)──▶ unauthorized ──(设备上点「允许」)──▶ device
                                   └─(拒绝)──▶ offline
```

**无线调试（配对码 / 二维码）流程**：配对码 `idle → pairing(输入 ip:配对端口 + 配对码) → paired`；二维码 `idle → waiting(展示二维码，监听配对服务) → pairing → paired`；之后共用 `paired → discovering(发现连接端口) → connecting → device`；任一步失败（码错 / 超时 / 网段不通）→ `failed(原因)`，可重试；`waiting` 超时 / 取消回 `idle`，`discovering` 超时回 `paired`（手填）。配对端口与连接端口不同，只有连接端口会写入已配对设备。

**无线 TCP 流程**：USB 设备 `device` → `adb tcpip <port>` → 等待设备以 tcp 形式重新出现 → `connect <ip>:<port>` → `device(transport=tcp)`。

**命令记录状态**：`running → succeeded | failed | timeout | cancelled`；设备从列表消失 / 离线时运行中的命令记 `failed`（stderr 注明 device lost），调用方取消记 `cancelled`。

**配对流程**对应对象 PairingFlow（枚举池 `pairing_status` / `pairing_method`）；**无线 TCP 流程**为设备上的组合操作，过程态不持久化、不设独立枚举，终态落到设备 `device_state`。

> 领域模型（聚合根 / 域内实体 / 值对象 / 子流程分类、I/O 契约、过程数据、集成模式）见 `{ws.prd}/domain-model.md`（D2，2026-12-01）：聚合根 = 设备；操作记录类对象隶属设备；客户端配置类对象（客户端设置、已配对设备）独立。

**MCP 注册状态**：`missing → registered`；写入失败或回滚 → `failed(原因)`。

## 角色

| 角色 | 说明 | 核心操作 |
|------|------|---------|
| 开发者（人） | 在桌面客户端里调试真机的开发者；通常同时连 1~3 台设备 | 管理设备连接、看截图并点按滑动、安装/启停应用、推拉文件、跑 shell、看 logcat、一键注册 MCP |
| AI 编码代理（系统角色） | ZCode / Cursor / Codex 会话里的代理，经 MCP 工具调用同一套 adb 能力 | 列设备、截图、触控、shell、启停应用、看日志；截图同时拿到返回值 |

## 功能与对象的关系（v1 范围，ADR-004）

| 功能域 | 读/写对象 | 两端提供 |
|--------|----------|---------|
| 设备管理 | Device、ConnectionMode、PairingFlow、MdnsService、DeviceProperty、PairedDevice | 客户端 + MCP（已配对设备仅客户端；二维码配对仅客户端） |
| 截图与触控 | Screenshot、InputEvent | 客户端 + MCP |
| 应用与文件 | AppInfo、FileTransfer、FileEntry | 客户端 + MCP |
| 终端与日志 | CommandRecord、LogcatSession、LogcatLine | 客户端 + MCP（命令历史仅客户端） |
| 活动流水 | ActivityEvent | 客户端展示；MCP 产出 |
| MCP 接入 | McpRegistration | 仅客户端（注册器 + 片段导出） |
| 环境与设置 | ClientConfig | 仅客户端（MCP 服务启动时经共享核心探测 adb，不读写客户端设置） |

## 更新记录

| 日期 | 变更 | 来源 |
|------|------|------|
| 2026-12-01 | 新增对象 配对流程 PairingFlow、连接档案 ConnectionProfile、日志行 LogcatLine；补字段 Pairing.id、Screenshot.tookMs、InputEvent.id/source、CommandRecord.truncated、FileTransfer.id/serial、LogcatSession.endedAt/endReason/droppedLines、ActivityEvent.id、McpRegistration.backupAt/error、ClientConfig.rememberLastDevice；状态机补命令记录设备消失规则；功能与对象关系表同步 | D2 领域建模回写（`{ws.prd}/domain-model.md`） |
| 2026-12-01 | 无线接入重组（增量 v1.2）：配对记录 Pairing + 连接档案 ConnectionProfile 合并为 已配对设备 PairedDevice（port = 连接端口）；新增 mDNS 服务条目 MdnsService；配对流程加 method 字段、状态机补 waiting / discovering 与二维码分支；连接方式补二维码；功能与对象关系表同步 | D2 增量回写（`{ws.prd}/domain-model.md` v1.2，输入 = D0 `d0-device-console-wireless-2026-12-01.md`） |
| 2026-12-09 | 系统属性人性化（增量 v1.3）：设备属性 DeviceProperty 加派生字段 label?（常见属性的中文名）与 group（枚举池 property_group）；不新增对象 | D2 增量回写（`{ws.prd}/domain-model.md` v1.3，输入 = D0 `d0-device-console-sysprops-2026-12-09.md`） |
