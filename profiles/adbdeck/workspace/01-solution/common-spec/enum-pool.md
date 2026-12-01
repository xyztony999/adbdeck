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
| wireless_pairing | 无线调试（配对码） | Android 11+：`adb pair` → `adb connect` |
| wireless_tcpip | 无线（TCP 端口） | USB 接入后 `adb tcpip <port>` → `adb connect` |

## pairing_status — 配对流程状态

| code | label | 说明 |
|------|-------|------|
| idle | 未开始 | — |
| pairing | 配对中 | 已提交 ip:port + 配对码 |
| paired | 已配对 | adb 确认配对成功 |
| connecting | 连接中 | 正在 connect |
| failed | 失败 | 附原因：码错 / 超时 / 网段不通 |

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
| connect | 连接 | adb connect（配对后连接 / 无线 TCP / 从档案连接共用） |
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

