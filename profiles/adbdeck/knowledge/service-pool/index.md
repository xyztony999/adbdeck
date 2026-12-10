# service-pool — 外部数据源与集成点

本产品无后端服务。全部外部交互只有四类：**adb 命令行**、**mDNS 组播（无线服务发现）**、**MCP stdio 传输**、**AI 工具配置文件**；外加一个内部集成点（本地同步通道）。

## 1. adb 命令行（唯一的外部命令行依赖）

| 标识 | 调用 | 用途 |
|------|------|------|
| adb-version | `adb version` | 探测 adb 可用性与版本 |
| adb-devices | `adb devices -l` | 设备列表（序列号、状态、usb/tcp 传输、型号） |
| adb-track | `adb track-devices`（长驻进程，按行解析） | 设备状态变更流（实时刷新） |
| adb-connect | `adb connect <host>:<port>` | 无线 TCP 连接（配对后 / tcpip 后） |
| adb-disconnect | `adb disconnect [<host>:<port>]` | 断开一个或全部无线设备 |
| adb-pair | `adb pair <host>:<port>`（配对码 / 二维码密码经 stdin 传入） | Android 11+ 无线调试配对；host:port 为**配对端口**（设备「使用配对码配对设备」弹窗显示，或二维码配对时经 mDNS 发现），与连接端口不同 |
| adb-mdns（不使用） | `adb mdns services` | Windows 上 adb 的 mDNS 依赖 Apple Bonjour，本机实测 `mdns daemon unavailable`；发现改走 §4 的自实现 mDNS（ADR-016） |
| adb-tcpip | `adb -s <serial> tcpip <port>` | USB 设备切到 TCP 监听（第二种无线模式） |
| adb-usb | `adb -s <serial> usb` | 切回 USB |
| adb-shell | `adb -s <serial> shell <cmd>` | 任意 shell 命令 |
| adb-screencap | `adb -s <serial> exec-out screencap -p` | 截图（stdout 为 PNG 字节，不能按文本处理） |
| adb-input | `adb -s <serial> shell input tap\|swipe\|text\|keyevent …` | 触控与按键 |
| adb-props | `adb -s <serial> shell getprop` | 系统属性（逐行 `[key]: [value]`） |
| adb-pm | `adb -s <serial> shell pm list packages [-3] [-f]`、`dumpsys package <pkg>` | 应用列表与详情 |
| adb-install | `adb -s <serial> install [-r] <apk>`、`uninstall <pkg>` | 安装 / 卸载 |
| adb-am | `adb -s <serial> shell am start -n <pkg>/<activity>`、`am force-stop <pkg>` | 启动 / 停止应用 |
| adb-files | `adb -s <serial> push <local> <remote>`、`pull <remote> <local>`、`shell ls -la <dir>` | 文件传输与目录浏览 |
| adb-logcat | `adb -s <serial> logcat -v time [--pid=<pid>] [<tag>:<level>] …`（长驻进程） | 实时日志 |
| adb-uiautomator | `adb -s <serial> shell uiautomator dump /sdcard/ui.xml` + `pull` | 界面树（辅助定位控件坐标） |

> 约束：全部经共享核心的执行器抽象调用（可注入 fake）；二进制输出（截图、pull）与文本输出分开处理；Windows 下 adb 输出可能带 `\r\n`，解析前归一。

## 2. MCP stdio 传输

| 标识 | 方向 | 说明 |
|------|------|------|
| mcp-stdio | AI 工具 → MCP 服务子进程 | JSON-RPC 2.0 over stdin/stdout；stdout 只写协议流量；日志走 stderr |
| mcp-hub | MCP 服务 → 桌面客户端（在线时） | `ws://127.0.0.1:<port>`，token 校验；推送活动事件（截图、命令记录）；连不上即跳过 |

## 3. AI 工具配置文件（一键注册的目标；实现前按各家官方文档复核路径与格式）

| 标识 | 配置文件 | 写入位置 | 格式要点 |
|------|---------|---------|---------|
| tool-zcode | `~/.zcode/cli/config.json` | `mcp.servers.<{slots.mcp_server_name}>` | JSON；schema 严格——**未知键会导致整条服务被丢弃**；允许字段 `command` / `args` / `cwd` / `env` / `timeoutMs` / `enabled` / `type`；`command` 必须是字符串；不展开 `${...}` 模板，用绝对路径 |
| tool-cursor | `~/.cursor/mcp.json` | `mcpServers.<name>` | JSON；`command` / `args` / `env` |
| tool-codex | `~/.codex/config.toml` | `[mcp_servers.<name>]` | TOML；`command` / `args` / `env` |

> 注册器通用要求（ADR-007）：写前备份（带时间戳）、只增改本服务条目、保留用户其他内容、失败回滚、写入前校验可解析。

## 4. mDNS 组播（无线服务发现，2026-12-01 增量）

| 标识 | 方向 | 说明 |
|------|------|------|
| mdns-query | 共享核心 → 局域网组播；接收应答 | UDP `224.0.0.251:5353`，Node `dgram` 自实现（ADR-016），套接字可注入 fake。查询 PTR：`_adb-tls-pairing._tcp.local.`（配对服务，设备打开配对弹窗 / 扫码后广播）与 `_adb-tls-connect._tcp.local.`（连接服务，无线调试开启时广播）；解析 PTR → SRV（port、目标主机名）→ A（IP）；host 取 A 记录，缺则取应答源地址；按服务名去重 |

> 约束：发现是尽力而为——防火墙、路由器 AP 隔离、组播被拦时返回空并附 `unavailable`，调用方回退手动输入，不视为错误；结果不持久化；配对端口只用于 `adb pair`，永不写入已配对设备。
