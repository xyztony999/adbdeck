# client-winui 交互设计（PageSpec）— Windows 客户端（WinUI3 试点）

| 属性 | 值 |
|------|-----|
| 模块 | client-winui（domain: core） |
| 用户类型 | 开发者 |
| 版本 | v1.7 |
| 状态 | 草稿 |
| 最后更新 | 2026-12-11 |
| 输入 | 通道消费契约 `{ws.api}/api-client-winui.md` v1.4（通道帧协议引用 device-console-mcp §4.4.4）、PRD `{ws.prd}/prd-client-winui.md` v1.1、ADR-020、**行为基准 = device-console PageSpec v1.8**（R-C8：同功能同交互，本文只记 WinUI3 特有差异） |
| 技术栈 | WinUI 3 / Windows App SDK（自包含打包）；MVVM（CommunityToolkit.Mvvm）—— 栈 winui3 |
| 主题 / 语言 | 暗色优先（ThemeDictionaries）；界面文案简体中文，与 Electron 客户端同语义（契约错误码 + 建议列） |

## 1. 页面结构（v1.1：与 Electron 客户端同构的 IA）

侧栏导航（NavigationView，左侧窄栏），菜单与 device-console PageSpec 的 10 视图信息架构一致：设备、截图与触控、应用、文件、终端、日志、活动流水、MCP 接入、设置；侧栏常驻「已配对设备」区。窗口 ≤ 720 px 时侧栏折叠为汉堡。标题栏显示当前设备。

**分批交付**（PRD §10）：批次 ① 交付设备 / 截图 / 系统属性 / 设置入口（§4.1–4.3 详述）；批次 ② ③ 的页面（终端 / 日志 / 应用 / 文件 / 活动流水 / MCP 接入 / 配对向导）按 device-console PageSpec v1.8 对应章节的行为基准实现，交互口径不在此重复——每批交付时如需 WinUI3 特有差异（平台控件替换），在该批的本文增量里登记。

**外壳细节（v1.5，对照原 Electron 客户端的 DeviceSidebar.vue / theme.css）**：

- 侧栏自上而下 = 「设备」分组（纯文字分组标签 + **「设备列表」导航项** + 设备列表）、「已配对设备」区、「控制台」分组（截图与触控 / 应用 / 文件 / 终端 / 日志）、「协同」分组（活动流水 / MCP 接入）、「其他」分组（设置）、底部环境状态。原客户端的「设备」分组头本身是回设备列表的链接（悬停才看得出可点），WinUI3 侧栏改为显式导航项。
- 导航项行高 30、行间不留间距；激活项 = 抬升底 + 左缘品牌色条 + **主文字色加粗**（只有色条是品牌色）；图标与文字在行内垂直居中。
- 轻提示（toast）= 窗口顶部居中的圆角条：标题栏下 24 px、抬升底、1 px 描边、圆角 8、左右内边距 12、14 px 文字、14 px 色调图标（成功 ✓ 绿 / 提示 i 蓝 / 警告 ! 琥珀 / 错误 ✕ 红），4 秒后自动消失，不拦截鼠标，没有关闭钮。提示的文字、色调、显隐三者由同一次代码写入同步落地（不用 InfoBar，原因见更新记录 v1.5）。
- 下划线页签、分段按钮的内容同样在控件内垂直居中。
- 设备列表卡片与设备详情页的芯片行：传输方式、连接方式、产品名都是描边芯片（不带色调），只有「当前」是品牌色弱底；设备状态（已连接 / 未授权 / 离线）是按状态着色的标签。彩色标签只出现在顶部当前设备条与已配对设备列表。芯片最小高度 22。
- 所有弱底状态标签（设备状态、连接方式、传输队列、配对步骤）都是**胶囊形**：上下直边、两端半圆——圆角必须写实际高度的一半（22 的标签写 11、26 的步骤胶囊写 13），不能像 CSS 那样写 999（见更新记录 v1.5（注））。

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
| v1.3 | 2026-12-11 | page_changed / copy_changed | 全页（WinUI3 承载差异登记，批次②③实现回写） | 配对向导为页内面板（四方式）+ ContentDialog 系；日志 tags 过滤为文本框（空格/逗号分隔 tag 或 tag:level）；dialog.*/clipboard.write/screen.save 客户端本地 Picker/剪贴板/写文件承载（unpackaged 需 InitializeWithWindow 绑主窗口句柄；SCR_SAVE_FAILED 同文案）；悬停坐标以状态行呈现（UI-9 允许裁剪）；安装确认框为单框汇总「已安装 N 个应用」（逐项用时为界面增强项）；时间范围过滤用双 DatePicker（无 RangePicker 控件）；command 详情用 ContentDialog（本机命令完整输出去 TerminalViewModel.FindRecord 会话内 200 条，超出回退 payload 预览）；未读角标为导航项内自绘计数徽标（>99 显示 99+，进页清零）；传输队列 running 用 indeterminate 细条、终态满格色条（契约无 totalBytes/取消通道）；设置页 adb 路径事实源为 env.detect/event.env（§4.10 区块 A）；「重跑」沿用会话内记忆 timeoutMs；event.command chunk 直加（输出区上限 5000 行） |
| v1.3（注） | — | — | — | WinUI3 平台坑登记：SymbolIcon 用 winmd 不存在的 Symbol 值会令 XamlCompiler 静默崩溃（用 FontIcon 字形）；bool x:Bind 函数直绑 Visibility / 嵌套调用生成非法 .g.cs（BindX 单层函数规避）；WinUI ProjectReference 走 ref 程序集（InternalsVisibleTo 不生效，事件呈现 VM 的 Apply* 为 public） |
| v1.4 | 2026-12-11 | page_changed / copy_changed | 全页视觉对照（真机点验回写） | 按原 Electron 客户端逐页对齐（用户反馈「布局乱，要严格对照原先的客户端样式」）：① 设备行——adb 自动连接的设备显示解析地址，地址拿不到时显示「无线调试（地址未知）」；侧栏当前设备 = 品牌色弱底 + 左缘强调条，导航激活项 = 抬升底 + 主色加粗 + 左缘条；行菜单悬停 / 当前 / 聚焦时出现。② 时间范围过滤改为「同一个框 + 两段文字」：透明的系统 DatePicker 只当点击目标，未选显示「时间范围」占位、已选显示 yyyy-MM-dd，右侧清除回到不限时间（替代 v1.3 的双 DatePicker——系统控件自带展示太宽，未选时占位只有「年 月」）。③ 配对向导对话框：标题与页脚自绘（左标题、右上关闭、右对齐小号「取消 / 上一步 / 主按钮」）。④ 应用 / 文件 / 终端 / 控制台 / MCP / 设置各页的间距、列宽、按钮尺寸按原客户端 theme.css 逐项对齐（应用表格六列、文件页右侧 378 的传输队列、控制台右侧 320 面板、卡片内边距 14×16 / 圆角 10）。⑤ 日志页尾部自动滚动改为防抖 ChangeView；「已丢弃」显示核心的累计值。⑥ 自绘标题栏：品牌标 + adb|deck 两色字标。⑦ 应用列表加载中不显示「设备上没有应用」；列表请求失败态与空态分开 |
| v1.4（注） | — | — | — | WinUI3 平台坑登记（续）：样式模板里的 `VisualStateManager.VisualStateGroups` 必须是模板根的第一个子节点（写在内容之后编译器静默丢弃——元素都在，但 `GoToState` 恒为 false）；一个 XAML 文件只能有一个带模板的样式（同名 VisualState 令 XamlCompiler 静默崩溃，真实错误要用 xamllog 看）；只含一条资源的 ResourceDictionary 不能在 App.xaml 里直接合并（需显式并入）；只给 XamlRoot 的 ContentDialog 按系统主题解析应用层资源（必须显式 `RequestedTheme = Dark`）；RadioButton 的选中态在名为 CheckStates 的状态组里；解包应用的中文会回退宋体——字体栈 `Noto Sans SC, Microsoft YaHei UI, Segoe UI Variable Text, Segoe UI` 经 `ContentControlThemeFontFamily` / `TextControlThemeFontFamily` 接入；通道读循环线程上的回调先 Post 回 UI 线程（跨线程改绑定属性抛 COMException）；`ListView.ScrollIntoView` 在首帧布局前调用会卡死 UI 线程。Debug 构建自审口：环境变量 `ADBDECK_DEBUG_PAGE=<路由>` 直达页面、`ADBDECK_DEBUG_RANGE=1` 预置时间范围、`ADBDECK_TRACE=<文件>` 追加诊断日志（仅 Debug 构建，不影响发布物） |
| v1.5 | 2026-12-11 | page_changed / copy_changed | §1 外壳细节（真机点验回写，第二轮：小细节四点） | ① 「设备」分组新增「设备列表」导航项——此前回设备列表的入口是不显眼的分组头链接（用户：「设备里是不是得有个进入设备列表的菜单？」）。② 导航项 / 下划线页签 / 分段按钮的图标与文字上偏——样式模板把内容包在一层 ContentControl 里，这层默认按顶对齐排布内容，自身拉满行高后里面的居中没有余量（给这层显式 `VerticalAlignment="Center"`）。③ 导航激活项的文字由品牌色改为主文字色加粗、导航项行高 30 且行间不留间距（对照原客户端 `.nav-item`）。④ 轻提示由 InfoBar 换成自绘 toast（§1）：用户看到「只有 i 图标和关闭钮、没有文字」的提示框——`Text` 的 x:Bind 同步落地，`Visibility` 的函数绑定晚一拍，清空提示后会有一帧「可见但空白」，InfoBar 又会在关闭动画期间重开时卡进坏状态（空消息、关闭钮错位、不再自动消失）；现在文字 / 色调 / 显隐由代码同步写入，到期定时器带序号防止旧定时器关掉新提示。⑤ 状态色调先于状态文字赋值：外壳按文字变化取色调，原先成功提示带着上一条留下的「提示」色调（所以成功的提示也显示 i）。⑥ 设备卡片与详情页的连接方式芯片由彩色胶囊改描边（对照原客户端 `.chip`，彩色标签只在当前设备条与已配对列表），芯片最小高度 20 → 22。**（第二轮澄清后补充）**用户所指的「圆框」实为所有弱底状态标签被渲染成椭圆：⑦ 状态胶囊的圆角由 999 改为实际高度的一半（Pill 11 / StepChip 13）——WinUI 对大圆角横、纵各自独立收缩，999 会画出椭圆弧成蛋形；CSS 的 999px 是按比例收缩成半圆，故原客户端是标准胶囊（色调映射核对无误：info #4c8dff / cyan #3fc9d8 / success #3ddc84，弱底 13~14% 同色） |
| v1.5（注） | — | — | — | WinUI3 平台坑登记（续二）：ContentControl 的隐式 presenter 默认 `VerticalContentAlignment=Top`，模板里拿它包内容时居中要写在这一层上；同一个通知驱动的多个可视状态（文字 + 显隐 + 色调）不要一半 x:Bind 一半代码，函数绑定与直接属性绑定不在同一拍落地；InfoBar 不适合做高频 toast（关闭动画期间重开会卡坏）；XAML 注释里引用带修饰类的 CSS 类名（`.nav-item--active` 这种）同样触发「连续两个连字符」的编译器静默崩；**大圆角不能写 999**——WinUI 的 CornerRadius 横向收到宽的一半、纵向收到高的一半（各自独立），宽元素会成椭圆，要写实际高度的一半成半圆端帽。Debug 自审口补充：`ADBDECK_DEBUG_NOTICE=once` / `loop` / `offthread` / `closeopen:<毫秒>`（轻提示的四种时序：单次、每 6 秒一条、后台线程触发、第一条到期后 N 毫秒再来第二条）+ `ADBDECK_DEBUG_NOTICE_TONE=success` / `info` / `warning` / `error`；`ADBDECK_DEBUG_SELECT=1` 启动后把列表里第一台设为当前设备（仅 Debug 构建，不影响发布物） |
| v1.6 | 2026-12-11 | copy_changed | §4.4 应用页显示名（用户指示「自动拉取，看到多少拉多少」，ADR-019 修订） | 应用名列由「点按获取」改**视口驱动自动拉取**：`ContainerContentChanging`（行实化）→ 入队 → 串行队列逐个 `apps.label`（区间读轻量但走 adb 带宽，不并发、不一次拉全量）；队列上限 60、满时**丢最新**（实化按列表序成批触发，先入队的是视口行——首版丢最旧会把视口行挤掉，真机 trace 定位）；失败的应用本会话不自动重试、不弹状态文案（点按名称 = 手动重试并显示错误）；会话缓存 / 换设备清空 / 切设备清队列语义不变。实化窗口含视口外约一屏的预实化缓冲行（一并拉取，滚动前就绪）。真机核验：视口 15 行按序 ~22 s 填满（无线 ~1-2 s/条，网络抖动时 ~14 s/条） |
| v1.7 | 2026-12-11 | copy_changed | §4.4 应用页显示名持久缓存（用户「应用名和包名是否建立缓存」→ 采纳，ADR-019 修订二） | 新增 `AppLabelStore`（客户端本地持久缓存，`%LOCALAPPDATA%/adbdeck/app-labels.json`，派生数据不进 sidecar 配置目录）：pkg → { 显示名, 版本码, 状态 ok / unresolvable, 时间 }；拉取成功与失败（负缓存）都落盘，**已缓存行列表加载即显示、零拉取**（真机两轮验证：第二轮 25 s 视口 15 行全有名字、已缓存行 0 请求）；版本码不匹配（应用更新）自动失效重解析；上限 5000 条满时按时间淘汰最旧；损坏文件当不存在重建。未注入 store 的构造保持原行为（App 装配传真 store） |
