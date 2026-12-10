# client-winui 交互设计（PageSpec）— Windows 客户端（WinUI3 试点）

| 属性 | 值 |
|------|-----|
| 模块 | client-winui（domain: core） |
| 用户类型 | 开发者 |
| 版本 | v1.1 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-10 |
| 输入 | 通道消费契约 `{ws.api}/api-client-winui.md` v1.1（通道帧协议引用 device-console-mcp §4.4.4）、PRD `{ws.prd}/prd-client-winui.md` v1.1、ADR-020、**行为基准 = device-console PageSpec v1.8**（R-C8：同功能同交互，本文只记 WinUI3 特有差异） |
| 技术栈 | WinUI 3 / Windows App SDK（自包含打包）；MVVM（CommunityToolkit.Mvvm）—— 栈 winui3 |
| 主题 / 语言 | 暗色优先（ThemeDictionaries）；界面文案简体中文，与 Electron 客户端同语义（契约错误码 + 建议列） |

## 1. 页面结构（v1.1：与 Electron 客户端同构的 IA）

侧栏导航（NavigationView，左侧窄栏），菜单与 device-console PageSpec 的 10 视图信息架构一致：设备、截图与触控、应用、文件、终端、日志、活动流水、MCP 接入、设置；侧栏常驻「已配对设备」区。窗口 ≤ 720 px 时侧栏折叠为汉堡。标题栏显示当前设备。

**分批交付**（PRD §10）：批次 ① 交付设备 / 截图 / 系统属性 / 设置入口（§4.1–4.3 详述）；批次 ② ③ 的页面（终端 / 日志 / 应用 / 文件 / 活动流水 / MCP 接入 / 配对向导）按 device-console PageSpec v1.8 对应章节的行为基准实现，交互口径不在此重复——每批交付时如需 WinUI3 特有差异（平台控件替换），在该批的本文增量里登记。

## 2. Action 定义

| Action | 说明 | 通道 | 请求载荷 | 响应 / 事件 |
|--------|------|------|---------|------------|
| 侧栏加载设备 | 订阅广播 + 初始拉取 | `devices.list` + 订阅 `event.devices` | — | `AppListResult` 同形的设备列表；广播增 / 改 / 移除 |
| 选中当前设备 | 点设备行 | （客户端内存态） | — | 当前设备驱动截图 / 属性页 |
| 拍摄截图 | 截图页按钮 | `screen.capture` | `{ serial }` | image 内容（等比画布）；SCR_* 错误 |
| 读取系统属性 | 属性页加载 / 刷新 | `devices.detail` | `{ serial }` | properties（label / group 全量） |
| 关键字过滤属性 | 属性页输入框 | （客户端过滤） | — | 匹配中文名 / 键 / 值 |
| 读取设置 | 启动 | `settings.get` | — | adbPath / lastSerial |

## 3. 字典 Key

与 Electron 客户端同语义口径：device_state、device_transport、property_group（错误码建议列随契约透传，不建本地字典）。

## 4. 页面规格

### 4.1 设备页

| 区块 | 内容 |
|------|------|
| 设备列表 | 每行：状态点（绿 = device / 灰 = 其他）+ 型号 + serial（等宽）+ 传输方式 Tag；点行选中（高亮），当前设备驱动全局 |
| 空态 | 「未检测到设备；把手机用 USB 连接或开启无线调试」 |
| 通道断开横幅 | 顶部：「通道未连接，重试中」（重连成功自动消失） |

### 4.2 截图页

| 项 | 内容 |
|----|------|
| 工具栏 | 「拍摄截图」按钮（进行中转圈、可取消） |
| 画布 | PNG 等比缩放居中；宽度自适应窗口 |
| 失败 | 错误码文案（与 Electron 同源）+ 重试 |

### 4.3 系统属性页

| 项 | 内容 |
|----|------|
| 工具栏 | 「刷新」；过滤框（占位「按中文名、属性名或值过滤」） |
| 列表 | 常见属性区置顶（默认展开）+ 13 组分组折叠（默认全收）——呈现规则与 Electron 客户端的系统属性卡一致（ADR-018 同源数据）；行 = 中文名 + 键（次要色）+ 值（等宽可复制） |
| 空态 | 「未读取到属性」/「没有匹配的系统属性」 |

### 4.4 设置入口

试点仅展示 adb 路径（`settings.get` 的探测结果，只读）+ sidecar 日志路径链接。完整设置页试点不覆盖。

## 5. 交互确认

试点不做快捷键 / 多窗口 / 拖放；键盘可达性由 WinUI 控件默认行为承担。

## 6.1 组件与文件落点（栈 winui3）

| 类别 | 落点 |
|------|------|
| Views | DeviceListPage、ScreenshotPage、PropsPage、SettingsPage（+ Shell：NavigationView 宿主） |
| ViewModels | 对应四个 + ShellViewModel |
| Services | SidecarClient（hub 通道客户端）、SidecarHost（子进程生命周期）、SettingsService |
| Models | Device / DeviceDetail / Screenshot / AppLabel（契约载荷镜像） |

## 7. 质量清单（FX 摘要）

错误码全部透传（WC-06）；空态 / 加载态 / 失败态三态齐备；文案与 Electron 客户端同语义；色值走 ThemeDictionaries（WV-02）。

## 更新记录

| 版本 | 日期 | 更新说明 |
|------|------|---------|
| v1.0 | 2026-12-10 | initial：WinUI3 试点四页面 + Action → 通道映射（输入 = api-client-winui v1.0、PRD v1.0、ADR-020） |
| v1.1 | 2026-12-10 | 范围升级（用户指示「放弃 Electron，全面改用 WinUI3」，D0 v1.1）：IA 改为与 Electron 客户端同构（10 视图 + 已配对设备区，分批交付）；行为基准 = device-console PageSpec v1.8；输入行同步 api-client-winui v1.1 / PRD v1.1 |
| v1.2 | 2026-12-10 | copy_changed | 输入行 / §2 Action | 批次①实现回写（Gate 2）：帧协议引用勘误（device-console-mcp §4.4.4）；四页面 Action → 通道映射与批次①实现一致 |
