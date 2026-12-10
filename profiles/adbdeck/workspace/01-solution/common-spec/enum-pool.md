# 枚举池（业务枚举）

> 格式统一 code + label；D3 API 文档与代码只引用本池，不内联定义（G1-07）。新增枚举先登记到这里。

## device_state — 设备连接状态

| code | label | 说明 |
|------|-------|------|
| device | 已连接 | adb 报告在线且已授权 |
| offline | 离线 | adb 已知但不可达 |
| unauthorized | 未授权 | 设备上尚未点「允许 USB 调试」 |
| recovery | Recovery | 设备处于 recovery 模式 |
| connecting | 连接中 | 客户端/UI 态：connect 或配对流程进行中（非 adb 原生状态） |

## connection_mode — 连接方式

| code | label | 说明 |
|------|-------|------|
| usb | USB | 有线 |
| wireless_pairing | 无线调试（配对） | Android 11+：配对码或二维码配对（`adb pair`）→ `adb connect`；两个端口不同，记录只存连接端口 |
| wireless_tcpip | 无线（TCP 端口） | USB 接入后 `adb tcpip <port>` → `adb connect` |

## pairing_status — 配对流程状态

| code | label | 说明 |
|------|-------|------|
| idle | 未开始 | — |
| waiting | 等待扫码 | 仅二维码方式：已展示二维码，正监听设备的配对服务；超时（120 s）/ 取消回 idle |
| pairing | 配对中 | 已提交 ip:配对端口 + 配对码（或二维码密码） |
| paired | 已配对 | adb 确认配对成功 |
| discovering | 发现端口中 | 正经 mDNS 查找连接端口（≤ 5 s）；超时回 paired，由用户手填 |
| connecting | 连接中 | 正在 connect |
| failed | 失败 | 附原因：码错 / 超时 / 网段不通 / 未配对 |

## pairing_method — 配对方式

| code | label | 说明 |
|------|-------|------|
| code | 配对码 | 设备显示配对地址与六位码，本产品输入；开发者与 AI 代理可用 |
| qr | 二维码 | 本产品展示二维码（`WIFI:T:ADB;S:名称;P:密码;;`），设备扫码后经 mDNS 取得配对地址；仅开发者 |

## mdns_service_type — 无线调试服务类型（D3 v1.2 新登记）

| code | label | 说明 |
|------|-------|------|
| pairing | 配对服务 | mDNS `_adb-tls-pairing._tcp.local.`；设备打开配对弹窗 / 扫码后广播；端口为配对端口，只用于 `adb pair` |
| connect | 连接服务 | mDNS `_adb-tls-connect._tcp.local.`；设备开启无线调试时广播；端口为连接端口，用于 `adb connect` 与已配对设备 |

## command_status — 命令记录状态

| code | label | 说明 |
|------|-------|------|
| running | 执行中 | — |
| succeeded | 成功 | exitCode = 0 |
| failed | 失败 | exitCode ≠ 0 |
| timeout | 超时 | 超过设定时长被终止 |
| cancelled | 已取消 | 用户或调用方取消 |

## activity_source — 操作来源

| code | label | 说明 |
|------|-------|------|
| client | 客户端 | 开发者在桌面端操作 |
| mcp | MCP 代理 | AI 编码代理经 MCP 工具调用 |

## activity_type — 活动事件类型

| code | label | 说明 |
|------|-------|------|
| screenshot | 截图 | 载荷含截图 id 与尺寸 |
| command | 命令 | 载荷含命令记录 id 与 argv |
| input | 输入事件 | tap / swipe / text / keyevent |
| app | 应用操作 | 安装 / 卸载 / 启动 / 停止 |
| file | 文件传输 | push / pull |
| connection | 连接变化 | connect / disconnect / pair / tcpip |

## transfer_direction — 文件传输方向

| code | label | 说明 |
|------|-------|------|
| push | 推送 | 本地 → 设备 |
| pull | 拉取 | 设备 → 本地 |

## ai_tool — AI 工具

| code | label | 说明 |
|------|-------|------|
| zcode | ZCode | 配置见 service-pool `tool-zcode` |
| cursor | Cursor | 配置见 service-pool `tool-cursor` |
| codex | Codex | 配置见 service-pool `tool-codex` |

## registration_status — MCP 注册状态

| code | label | 说明 |
|------|-------|------|
| missing | 未注册 | 配置中没有本服务条目 |
| registered | 已注册 | 条目存在且指向当前安装 |
| stale | 需更新 | 条目存在但路径/参数与当前安装不一致 |
| failed | 失败 | 写入失败或已回滚 |
## device_transport — 设备传输方式

| code | label | 说明 |
|------|-------|------|
| usb | USB | serial 不含冒号（含模拟器 emulator-xxxx，归本地传输） |
| tcp | TCP | serial 为 ip:port（无线配对 / adb tcpip 接入的设备） |

## device_change_kind — 设备列表变化事件类型

| code | label | 说明 |
|------|-------|------|
| added | 新增 | 设备出现在列表 |
| removed | 移除 | 设备从列表消失 |
| changed | 状态变化 | 设备状态或型号信息变化 |
| tracking | 跟踪中 | track-devices 进程已启动并完成首轮同步 |
| untracked | 未跟踪 | 跟踪不可用（adb 不可用或连续失败暂停），列表以最近快照显示 |

## input_type — 输入事件类型

| code | label | 说明 |
|------|-------|------|
| tap | 点按 | input tap |
| swipe | 滑动 | input swipe |
| text | 文本 | input text |
| keyevent | 按键 | input keyevent |

## app_scope — 应用列表范围

| code | label | 说明 |
|------|-------|------|
| third_party | 第三方 | 仅用户安装的应用（pm list packages -3） |
| all | 全部 | 含系统应用 |

## app_action — 应用操作类型

| code | label | 说明 |
|------|-------|------|
| install | 安装 | adb install |
| uninstall | 卸载 | adb uninstall |
| start | 启动 | am start |
| stop | 停止 | am force-stop |

## connection_action — 连接变化动作

| code | label | 说明 |
|------|-------|------|
| pair | 配对 | adb pair |
| connect | 连接 | adb connect（配对后连接 / 无线 TCP / 已配对设备连接共用） |
| disconnect | 断开 | adb disconnect |
| tcpip | 切换端口 | adb tcpip |
| usb | 切回 USB | adb usb |

## adb_source — adb 探测来源

| code | label | 说明 |
|------|-------|------|
| manual | 手动指定 | 客户端设置 adbPath |
| env | 环境变量 | ANDROID_HOME / ANDROID_SDK_ROOT 下的 platform-tools |
| path | 系统路径 | PATH 中的 adb |

## transfer_status — 文件传输状态

| code | label | 说明 |
|------|-------|------|
| running | 进行中 | 传输进行中，有进度事件 |
| succeeded | 成功 | 传输完成 |
| failed | 失败 | 含超时与取消，原因见 message |

## logcat_end_reason — 日志会话结束原因

| code | label | 说明 |
|------|-------|------|
| stopped | 用户停止 | 开发者点击停止或代理读取达到上限 |
| replaced | 被替换 | 同设备新会话替换旧会话 |
| device_lost | 设备丢失 | 设备离线或从列表消失 |
| host_exit | 宿主退出 | 桌面端 / MCP 服务退出 |
| error | 错误 | 进程异常退出或启动失败 |

## property_group — 系统属性分组（D3 v1.5 新登记）

> 顺序即界面上的分组显示顺序。每条系统属性按键名归入且只归入一个分组，匹配规则见 MCP 契约 3.4.4。分类枚举，无流转。

| code | label | 说明 |
|------|-------|------|
| build | 系统版本与构建 | Android 与各分区的版本、构建信息（`ro.build.*`、`*.build.*`） |
| hardware | 硬件平台 | SoC、芯片平台代号、CPU 架构、图形驱动 |
| product | 产品信息 | 型号、品牌、产品代号等 `ro.product.*` |
| boot | 启动与安全 | 引导参数、启动校验、Bootloader 锁、调试开关、USB / adb 配置、SELinux |
| storage | 存储与加密 | 挂载点、分区、卷、文件加密 |
| services | 系统服务状态 | init 服务的运行状态等 |
| network | 网络与通话 | 基带、SIM、运营商、Wi-Fi、蓝牙、NFC |
| media | 多媒体与外设 | 音频、相机、显示与图形、触感、传感器 |
| runtime | 运行时与兼容性 | ART / Dalvik 虚拟机、dex 编译、VNDK / Treble 兼容性 |
| debug | 调试与日志 | 调试开关、日志标签级别 |
| vendor | 厂商定制 | 厂商与 ODM 命名空间下的定制属性 |
| config | 系统配置与状态 | 持久化设置与运行时状态（`persist.sys.*`、`sys.*`、DeviceConfig 等） |
| other | 其他 | 以上规则都不命中的属性 |
