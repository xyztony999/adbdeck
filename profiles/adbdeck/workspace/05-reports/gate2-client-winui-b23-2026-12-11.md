# Gate 2 验证报告 — 代码→交付门控（client-winui 批次 ②③：sidecar 全量通道 + WinUI3 全部页面）

**模块**：client-winui（domain: core）—— 全面重写分批实施第二批（批次框架 PRD §10）
**扫描路径**：`apps/winui`（sidecar + WinClient + WinClient.Tests）
**扫描时间**：2026-12-11
**检查员**：主会话按 validation skill 执行
**激活链**：node-mcp → electron-vue3 → winui3 → adbdeck
**代码阶段执行方式**：工作流模式（run `dwfrun-71903731-7def-4345-923e-dc34ac7926f1`，1h52m / 10 阶段）：sidecar 全量通道 ‖ WinUI3 批次②③ 两波并行 → 各自换人复核 → W-1 打包补齐 → 全量门禁 → publish 体积验收
**WARN 策略**（入口确认）：WARN 继续并记录

## 0. 变更面与确定性检查（主会话复跑）

| 项 | 结果 |
|----|------|
| 改动面 | 87 项（58 新增 + 29 修改）：sidecar lib 38 文件（handlers×10 / registries×3 / config-store / toml×2 / mcp 注册器族等）+ node:test 22→**74** 用例；WinClient 新增 ViewModels ×7、Views ×7、Services（DeviceGate/PickerService/QrCodeService）+ xUnit 47→**185** 条 |
| 构建 | 仓根 `npm run build` / `typecheck` 退出码 0；`dotnet build WinClient.sln` 0 警告 0 错误 |
| 测试（修复后终跑） | `npm test` **657/657**；sidecar `node --test` **74/74**；`dotnet test` **185/185** |
| 发布产物 | `apps/winui/publish` 实测 **165 MB（文件大小合计 163.3 MB）**，验收线 60 MB（见 W-2）；产物均未入库（WC-05 ✓） |

## 1. 代码阶段结果（工作流）

| 栈 | 交付 | 换人复核 |
|----|------|---------|
| sidecar 全量通道 | device-console-ipc v1.5 **全量 49 请求 + 8 广播**按契约补齐（每 handler 逐行迁移自 apps/desktop/src/main/ipc/*.ts）；Electron 四项承载职责迁入（config-store / paired-devices CRUD / DiscoveryRegistry / SessionRegistry / MCP 注册器族含零依赖 TOML 子集解析器）；host-local 五通道回结构化信封；过渡码随路由收窄移除；node:test 22→74 | 核对 19 点（49/49 通道机械抽取、shell 三态事件、logcat 生命周期、P-11 落盘 7 字段、MCP 注册/备份/回滚链）；问题 4 条，修复 2 条，2 条复核分歧上报（本文 §4 裁决） |
| WinUI3 批次② | 控制台整合（tap/swipe 手势 + 输入面板）、终端页（event.command 三态流式 + 历史 200 条 + 飞行中取消）、日志页、应用页全量（apps.label 会话缓存）、配对向导四方式（QRCoder）+ 已配对设备区 | 两波合计核对 15 点；问题均已处置或登记 |
| WinUI3 批次③ | 文件页 + 传输队列（indeterminate 进度）、活动流水 + 截图墙、MCP 接入页、设置全量 + 侧栏 IA 补全 | 同上 |
| W-1 打包 | csproj 四复制目标（core dist / ws / sidecar 依赖 / Node 运行时）+ SidecarHost 解析顺序 xUnit；全新 publish + 真实 node require 端到端可解析 | 复核确认批次①基线的 MODULE_NOT_FOUND 判断已被本批修复覆盖 |

## 2. 真机端到端（主会话验证；小米 M2102J2SC 无线，`sidecar-e2e-b23.cjs`）

**23/23 PASS**（真 sidecar 子进程 + 环回 ws + 真机，配置走临时目录、设备侧只碰 /sdcard/adbdeck-e2e 并清理）：

| 族 | 结果 |
|----|------|
| 环境与设置 | env.detect ✓（version/source）；settings.get 新配置默认值 ✓（adbPath=null —— CLI --adb-path 为启动覆盖不落盘，契约口径）；settings.update {patch:{…}} → 回读 ✓ |
| 设备 | devices.list ✓ 1 台；devices.select ✓；devices.detail ✓ 1219 条属性（带中文名 42） |
| 截图 | screen.capture ✓ 1080×2340 PNG 787 KB IEND 完整 |
| 应用 | apps.list keyword 过滤 ✓（13 条，{items,partial} 信封）；apps.label 区间读 ✓（LANDrop，第三方包） |
| 文件 | files.list /sdcard ✓；files.push + event.transfer ✓；files.pull 往返字节一致 ✓ |
| 终端 | shell.run echo 三态（start/chunk/state）✓；飞行中 shell.cancel → status=cancelled ✓（cancel.data=true） |
| 日志 | logcat 全周期 ✓ start→**4 s 内 247 批**（修复后）→updateFilters→stop endReason=stopped + ended 帧 |
| 接入 | mcp.status ✓ 3 条目；pairedDevices.list 空表 ✓；hub.status ✓（随机端口）；app.info ✓（electron=''） |
| 边界 | dialog.openFile → host-local 信封 ✓（`WINUI_CHANNEL_NOT_IMPLEMENTED` + reason='host-local-channel'，连接保持）；未知通道结构化错误 ✓ |
| O-7 | env.setAdbPath → event.env 广播 ✓ |
| 退出 | stdin 关 → 看门狗 250 ms 内退出 exit=0 ✓ |
| 广播族 | event.devices ×2 / event.command ×7 / event.logcat ×248 / event.transfer ×4 / event.env ×1 |

## 3. 发现并修复的核心缺陷（本 Gate 2 的主要产出）

**logcat 行解析与参数格式不匹配（v1 初始提交潜伏缺陷，真机 E2E 揪出）**：
- 现象：sidecar/core 的 logcat 会话 0 行广播（终端直跑 `adb logcat -v time` 秒出行）。
- 根因：`packages/core/src/logcat.ts` 的 `LINE_RE` 按 threadtime 格式（`PID L Tag: msg`）解析，而参数与契约（mcp §4.2.12 / API-7 设计注记）均为 `-v time` 格式（`L/Tag( PID): msg`）——**每行解析失败被丢弃**，任何客户端（Electron / MCP / WinUI3）日志页都收不到行。
- 修复：LINE_RE + parseLogcatLine 改按 `-v time` 提取；同步 core（logcat.test / devices.test）、mcp-server（tools-contract.test）、sidecar（test/helpers.mjs）三处假行夹具。
- 验证：定向 98/98 → 全量回归 657 + 74 + 185 全绿；真机复验 336 ms 首批 / 4 s 247 批。
- 影响面说明：共享核心修复，MCP 工具 `logcat_read_lines` 与 Electron 日志页同样受益（此前同样收不到行）。

## 4. 复核分歧裁决（主会话）

| # | 分歧点 | 裁决 |
|---|--------|------|
| 1 | `env-settings.js:24` isRegularFile 要求绝对路径（复核员主张按 Electron stat.isFile() 放宽） | **编写者立场成立**：核心 `platform.js:105`（readClientAdbPath，MCP 回读同一谓词）即 isAbsolutePath && isRegularFile；放宽会造成「保存成功但读取侧静默失效」的更差不一致。保持核心平台抽象单一来源（P-07）；Electron 侧差异登记为跟进项（Electron config-store.ts 后续反向对齐），不阻塞本批 |
| 2 | logcat endReason='stopped' 而非 'replaced'（复核员主张应回 'replaced'） | **复核员意见不成立**：契约两处已有明确口径——程序化 stop → `stopped`（IPC §4.4.2 logcat.stop「endReason=stopped」）、O-7 adb 路径重建 → `replaced`（I-07）。sidecar（session-registry shutdown 广播 replaced / handler stop 回 stopped）与 Electron 均按契约实现，无契约缺口 |
| 3 | 交付摘要与代码分歧：摘要称 host-local 五通道回 `SYS_INTERNAL_ERROR`；代码/测试/C# ErrorText 实际为 `WINUI_CHANNEL_NOT_IMPLEMENTED`（收窄保留，reason='host-local-channel'） | **以代码为准，摘要作废**；采纳代码内「收窄保留」裁决并回写契约 v1.3（§5 修订：该码不再移除，收窄为 host-local 族唯一标记；C# ErrorText 文案同步改「该操作由客户端本地处理」） |

## 5. 规则扫描（主会话脚本 `scan-gate2-b23.cjs`，12/12 PASS）

| 编号 | 结果 | 证据 |
|------|------|------|
| 通道全量 | PASS | 请求 49 / 广播 8：electron channels.ts ↔ sidecar router ↔ IPC 契约 §4.4.2/§4.4.3 三方逐一相等 |
| WC-01 单一核心 | PASS | 50 个 C# 文件剥注释后 0 adb 引用（唯一 Process.Start = SidecarHost 拉 node）；sidecar 只装配 createCore |
| WC-02 sidecar 唯一宿主 | PASS | C# 无监听类；hub 服务端只在 sidecar |
| WC-03 通道安全 | PASS | 127.0.0.1 绑定 / timingSafeEqual / 4001 断开 / hub-winui.json 于用户配置目录 |
| WC-04 测试隔离 | PASS | node:test 74 + xUnit 185：环回 ws + FakeRunner + 临时目录，无真网络/真 adb 进程/真机序列号 |
| WC-05 打包纪律 / P-02 | PASS | publish/bin/obj 均被 ignore，git 状态无产物 |
| WC-06 错误码同源 | PASS | sidecar 上层码 21 种 ⊆ 核心 77 码 + 豁免 3（`WINUI_CHANNEL_NOT_IMPLEMENTED` host-local 标记〔契约 v1.3〕/ ENOENT / EPERM 为 errno 比较）；过渡码不再用于「批次未实现」 |
| P-11 配对凭据不落盘 | PASS | config-store.js 无配对码/二维码密码/配对端口字段 |

## 6. 契约回写（批次②③实现暴露的口径，以实现为准）

| 文档 | 回写内容 |
|------|---------|
| api-client-winui **v1.3** | §2.4 host-local 通道语义改写（49 通道全路由，无「批次未实现」）；§5 例外裁决修订（`WINUI_CHANNEL_NOT_IMPLEMENTED` 收窄保留为 host-local 族标记，v1.2 的「批次③后移除」作废）；**新增 §8 承载口径**（hubPort=--port CLI 口径 + settings.hubPort 并存期不消费 / ADBDECK_MCP_BIN 打包态覆盖 / app.info.electron='' / event.app 澄清 / logcat endReason 两口径 / 截图墙入墙口径）；更新记录 v1.3 行 |
| device-console-ipc §4.4.2 | screen.save 承载注记（WinUI3 本地 FileSavePicker + 本地写文件，不经 sidecar 回环；sidecar 回 host-local 信封） |
| PageSpec client-winui **v1.3** | WinUI3 承载差异登记（配对向导页内面板 / tags 文本框 / 本地 Picker / 双 DatePicker / ContentDialog 详情 / 自绘角标 / indeterminate 传输条 / env.detect 事实源 / 会话内 timeoutMs 等）+ XAML 编译器两坑与 ref 程序集坑（后续批次避让） |
| INDEX client-winui | backend / frontend / validation / gate2 → 批次②③ complete |

## 7. 判定

**WARN（CRITICAL 违规 0 项 / 建议 4 条 + 观察 2 条）**——门禁全绿（npm 657 + sidecar 74 + dotnet 185）、真机全通道 E2E 23/23、规则扫描 12/12 干净、核心缺陷（logcat 格式）已修复并回归。按入口策略交付；遗留裁决项见 §8。

## 8. 建议项与观察

| # | 类型 | 说明 | 建议 |
|---|------|------|------|
| W-1 | 打包 | `apps/winui/node/node.exe` 未随包（publish WARN；开发机 PATH 回退；csproj CopyNodeRuntimeTarget 已就绪，node.exe 就位即随包） | 分发前提供 Node 22+ 运行时二进制或裁决分发形态（超出「只改 apps/winui/」边界） |
| W-2 | 验收口径 | 发布产物 **163.3 MB > 60 MB 验收线**（PRD §8）：自包含 WinAppSDK 为主体（Microsoft.Windows.SDK.NET.dll 23.7 + ui.xaml 14.4 + CoreLib 12.6 + WinUI 6.9 MB…），该形态下 ≤60 MB 不可达 | 需负责人裁决分发形态：framework-dependent / 裁剪 / 压缩包分发，或修订验收线——属打包策略决策，非代码缺陷 |
| W-3 | 网络条件 | 无线 exec-out 爬行（批次① W-3 顺延）：本次截图 ~787 KB 数秒内完成、logcat 流式正常，未再复现 >15 s 挂起 | 保持观察；如再劣化按批次①建议评估预算 |
| W-4 | 设备条件 | vivo 设备侧 screencap 不稳（批次① W-2 顺延，本次仅小米在线） | 设备条件，自然恢复 |
| N-1 | 观察项 | apps.label 对 monolithic 系统 APK（如 MIUI `/system_ext/priv-app/Settings/Settings.apk`）回 `APP_LABEL_NOT_FOUND`——契约 v1.9「split APK 只取 base.apk」的范围行为（单行路径不以 base.apk 结尾被过滤）；UI 已回退包名展示 | 后续增强候选：pm path 仅一行且非 split 时直接使用该路径；属 applabel 增量范围，不阻塞本批 |
| N-2 | 观察项 | core files.push 不创建远端目录（与 Electron 共享核心同款行为）：目标目录不存在时 adb push 的「末段=目标名」语义会把内容写成同名**文件** | 客户端文件页的推送目标为用户所选存在目录，正常流不触发；如需加固在通道层先 mkdir（Electron 同步跟进） |

## 9. 证据与执行记录

- **门禁复跑**（主会话，修复后终跑）：`npm test` 657/657（46 文件）；sidecar `node --test` 74/74；`dotnet test` 185/185（0 警告构建）。
- **规则扫描**：`scan-gate2-b23.cjs`（通道三方核对 / WC-01~06 / P-02 / P-11，12 项）。
- **真机 E2E**：`sidecar-e2e-b23.cjs` 23 检查点全过；分层定位脚本 `probe-settings.cjs` / `probe-label-cancel.cjs` / `probe-logcat.cjs` / `probe-core-logcat.cjs` / `probe-logcat-spawn.cjs`（草稿区）。
- **logcat 缺陷定位链**：直采 adb exec-out logcat（正常）→ node spawn 复现（正常）→ 直接 createCore（0 行）→ 源码对照（LINE_RE 与 `-v time` 格式不匹配）。
- **完整阅读**：handlers/host.js、session-registry.js、env-settings.js、files.js、logcat.ts 解析段、router.js 路由收窄段；其余以换人复核与机械核对为据。
- **未执行**：发布产物真机运行验证（W-1 node.exe 补齐后随真机点验一并做）；双客户端并存实测（Electron 与 WinUI3 同机并存，待真机点验窗口）；配对向导 QR 真机点验（unit + fake 全覆盖，现场点验留待用户）。

## 10. 补记（2026-12-11 深夜，交付后首启点验）

**发布产物首启即崩（0xc000027b，Microsoft.UI.Xaml.dll stowed exception）——已修复**：
- 现象：`Adbdeck.WinClient.exe`（publish 与 Debug 同样）在 `MainWindow.InitializeComponent()` 抛 `XamlParseException: Cannot find a Resource with the Name/Key TabViewButtonBackground [Line 27 Position 47]`，进程秒退（WER 1001 / Application Error 1000）。**此前窗口从未真正运行过**（批次①②③全部验证走环回 / fake / dotnet test），属于验证盲区。
- 根因：已知框架问题（microsoft-ui-xaml#5406）——NavigationView 的 generic.xaml 首个查找不到的资源即报错；**未打包自承载（WindowsPackageType=None + SelfContained）下 WinUI 控件主题资源未自动合入**，须在 App.xaml 显式合并 `XamlControlsResources`。
- 修复：App.xaml MergedDictionaries 首位显式加入 `<XamlControlsResources xmlns="using:Microsoft.UI.Xaml.Controls" />`（置于自定义 AppColors 之前）；顺带把 MainWindow 六个 `SymbolIcon` 改 `FontIcon` 字形（与已登记的 Symbol 枚举坑同一规避口径）；App 构造器加 `UnhandledException` 落盘钩子（%TEMP%\adbdeck-winclient-crash.log，启动期诊断口）。
- 复验：Debug 启动 ✓（无 crash log）→ 重 publish → 发布产物启动 ✓（窗口出、sidecar 拉起、发现文件写入、stdin 管道监视武装）。点验由用户继续。

## 11. 补记（2026-12-11，用户真机点验四问 + 全页对照）

用户在真机上点验后提出四问，并要求其余页面「严格对照原先的客户端样式」。以下为主会话的排查与修复记录（改动未提交，待用户验收）。

### 11.1 用户四问

| # | 现象 | 根因 | 修复 | 复验 |
|---|------|------|------|------|
| 1 | 窗口有一圈白边 | WinUI 默认的浅色系统标题栏（解包应用按系统主题） | 换 40px 自绘标题栏（品牌标 + adb\|deck 两色字标；系统控制钮透明度配色与 Electron titleBarOverlay 同参） | 截图 ✓ |
| 2 | 多了一个诡异的设备 | adb 服务（platform-tools 37.0.3，自带 openscreen mDNS）发现手机在广播 `_adb-tls-connect._tcp` 后自己经 TLS 连上，传输以服务名 `adb-0123abcd-ggPBG4._adb-tls-connect._tcp` 出现在列表；手机息屏后不再广播，`adb mdns services` 查不到地址，核心无法把它与按地址连接的同机传输并入。首轮只修了「无冒号被错标 USB」的标签，用户复验「还是有」 | 核心 `devices.list`：记住上次解析到的地址；记不住时向设备本身问一次（只读 `ip -o addr` + `getprop service.adb.tls.port`，每条传输一次）；`disconnect` 对只解析到主机的自动连接传输按主机匹配同机。WinUI：地址拿不到时显示「无线调试（地址未知）」；「断开」拿不到地址时给出原因而不是没反应 | `%TEMP%\adb.log` 时间线证实双传输并存数小时；核心单测 9 条 + 真实 sidecar 端到端 2 条（通道与广播两个口径都只剩一条）；询问命令经核心真实执行器在真机核验（235 ms）。**未能在真机上重现双传输**（手机当前不广播，唤醒屏幕后仍不广播），并入效果以脚本化 adb 的端到端为准 |
| 3 | 截图报错「通道已断开」 | 客户端接收循环把同一消息的各分片记成同一块 64 KB 接收缓冲上的偏移段，第二片起越界 → 连接循环异常 → 重连；任何大于 64 KB 的帧（截图 PNG、全量系统属性、应用列表）都会触发 | `ReceiveLoopAsync` 逐片拼进独立缓冲再解析（上限沿通道契约 8 MB） | 回归用例（300 KB 分片响应完整重组、连接不断）；真机亮屏截图完整送达并渲染（1080×2340，3.5 s）；详情页 42 条常见属性正常；追踪无连接异常 |
| 4 | 布局乱 | 多处与原客户端不一致（11.2） | 11.2 | 11.3 |

### 11.2 全页对照原 Electron 客户端的修正

- **外壳**：侧栏当前设备 / 导航激活态的样式模板里 `VisualStateManager.VisualStateGroups` 写在了内容之后，被 XAML 编译器静默丢弃（元素都在，`GoToState` 恒为 false）——移到模板根的第一个子节点后选中态恢复（品牌色弱底 + 左缘强调条）。主题字典拆成「每个文件一个带模板的样式」并在 App 启动时显式并入。
- **控制台**：右侧面板收窄到 320、小号按钮 6px 间距、「发送」为主按钮。**应用**：表格六列按原客户端比例；加载中不显示「设备上没有应用」；请求超时放宽到 90 s（真机 195 个第三方应用 20 s 出列表）。**文件**：工具栏进卡片、补「推送目录」、右侧传输队列 378。**终端**：输出井 + 底部输入行。**MCP**：引言限宽，连接后自动加载。**设置**：键值列对齐、关于信息补变更通知。**配对向导**：输入框描边、对话框自绘标题与页脚（ContentDialog 须显式 `RequestedTheme = Dark`）。
- **日志**：`ListView.ScrollIntoView` 在首帧布局前调用会卡死 UI 线程（真机 3 万行涌入时 CPU 打满）——改为防抖 `ChangeView`；「已丢弃」按核心的累计值显示。
- **流水**：时间范围筛选器被挤得只剩「年 月」（系统 DatePicker 自带展示约 260 宽、未选时的占位只有两个字、`Date` 在 C# 里不可为空）——改为同一个框 + 透明的点击目标 + 页面自绘「时间范围 / yyyy-MM-dd」+ 清除按钮，与原客户端的范围选择器同观感。
- **共享核心顺带修复**（Electron 同受益）：目录列表对符号链接目录（`/sdcard`）传尾斜杠，不再多出一行假条目。

### 11.3 复验方式与局限

- 工作站锁屏期间无法向客户端发送真实输入：经 Debug 构建自审口（`ADBDECK_DEBUG_PAGE` / `ADBDECK_DEBUG_RANGE` / `ADBDECK_TRACE`）直达页面，用 PrintWindow 截图逐页核对。悬停态、点开日期面板、配对流程这类交互仍需用户上手。
- 自审工具的一处失真已修：截图脚本在启动后不执行延时参数，此前记下的「应用页 60 / 100 秒仍在转圈」实为启动后约 3 秒的照片（页面实际 20 秒出列表）。修正后按真实延时复验：设备、详情、控制台、应用、文件、终端、日志、流水、MCP、设置十页均正常。
- 带真实延时复验时另发现并修掉：流水页时间范围（11.2）。

### 11.4 门禁

改动收尾后复跑（统一换行符、重建核心产物之后）：`dotnet test` 190/190；sidecar `node --test` 86/86；核心 + MCP `npm run test:server` 413/413（25 文件）；仓根 `npm test` 678/678（46 文件，含 Electron 既有用例——核心改动未波及）；`npm run typecheck` 三包通过；WinClient Debug / Release 构建 0 警告 0 错误（Release 仅剩 node.exe 未随包的既知提示）；发布目录重新生成（165 MB，核心产物含本轮修复），发布包启动实测正常（设备页、自绘标题栏、已配对设备表）。

### 11.5 仍待用户决定或上手

- 发布形态（163.3 MB 对 60 MB 验收线）与 node.exe 随包；双客户端并存；41 项菜单等价点验。
- 稳态内存口径：PRD 验收线「稳态内存 ≤ 150 MB」此前未实测。发布包启动后约 1 分钟（设备页空闲）实测：客户端进程私有内存 105 MB、工作集 168 MB；sidecar（node）私有 53 MB、工作集 55 MB。只算客户端私有内存达标；两进程合计（私有 158 MB / 工作集 223 MB）超线——口径待定，与发布体积一并裁决。
- 手机恢复 mDNS 广播后「诡异设备」的真机复验。
- 已配对设备记录的端口过期（`192.168.10.22:40747 · 离线`，手机当前端口是 38251）是既有设计——记录的是连接地址，行菜单「刷新端口」可更新；本次未改。

## 12. 补记（2026-12-11，真机点验第二轮：小细节四点）

用户第二轮点验后提出四个小细节（附四张截图：设备卡片芯片行、一个只有 i 图标和关闭钮的空白提示框、上偏的侧栏导航项、没有设备列表入口的「设备」分组）。以下为主会话的排查与修复记录（改动未提交，待用户验收）。

| # | 用户原话 | 看到的现象 | 根因 | 修复 | 复验 |
|---|------|------|------|------|------|
| 1 | 状态显示为啥是一个圆框？ | **用户第二轮澄清：指的是所有状态胶囊**（已配对行的「无线调试（配对）」、卡片头的「已连接」、当前设备条的「无线（TCP 端口）」——各给了放大截图）。这些弱底标签被渲染成了**椭圆**（上下整条弯曲、两端尖），不是原客户端的标准胶囊 | WinUI 对大圆角的收缩规则与 CSS 不同：`CornerRadius=999` 横向收到宽的一半、纵向收到高的一半，四个角各自画出椭圆弧 → 整个背景成蛋形；CSS `border-radius: 999px` 按比例收缩成半圆，所以原客户端是胶囊 | 圆角写实际值（Pill = MinHeight 22 的一半 11、StepChip = 高 26 的一半 13，构造函数里先设高度再取一半）；色调映射核对无误（info #4c8dff / cyan #3fc9d8 / success #3ddc84，弱底 13~14% 同色，与原客户端一致，不动） | 三处放大截图 ✓：上下直边 + 两端半圆。顺带核对：设备卡片芯片行保持描边（与原客户端 `.chip` 一致，第一轮改动有效）；芯片最小高度 22 |
| 2 | 这个没有文字的信息提示是什么？ | 顶部一个圆角框，里面只有蓝色 i 图标和关闭钮，不消失 | 三个缺陷叠加：① 提示的 `Text` 由 x:Bind 同步落地，`Visibility` 的函数绑定晚一拍——清空提示后会有一帧「可见但空白」；② InfoBar 在上一条的关闭动画期间被重开时卡进坏状态（空消息、关闭钮错位、不再自动消失）；③ 成功提示带着上一条的「提示」色调（外壳按文字变化取色调，而文字先于色调赋值）——所以成功的提示也显示 i | 弃用 InfoBar，改自绘 toast（与原客户端 message 同观感：顶部居中圆角条、4 秒自动消失、无关闭钮、不拦截鼠标）；文字 / 色调 / 显隐由代码一次写入；到期定时器带序号，旧定时器关不掉新提示；状态色调先于文字赋值（Shell / 设备列表 / 已配对设备三处） | Debug 自审口 `ADBDECK_DEBUG_NOTICE=closeopen:<毫秒>` 在第一条到期前后连发第二条，连拍两种时序（+150 / −80 ms）：第一条 → 干净 → 第二条 → 自动消失，每一帧文字与图标齐全 ✓；四种色调的图标各截图核对 ✓ |
| 3 | 控制台、协同、其它的功能按钮文字和图标有些向上偏移了 | 侧栏「控制台 / 协同 / 其他」分组下的导航项，图标和文字偏上 | NavRow 样式模板把内容包在一层 ContentControl 里，这层默认按顶对齐排布内容；它自己拉满行高后，里面的「垂直居中」没有可居中的余量 | 给这层显式 `VerticalAlignment="Center"`；下划线页签（TabUnderline）与分段按钮（Segment）的模板是同一种写法，一并修。顺带对照原客户端：导航激活项文字 = 主文字色加粗（原为品牌色），行高 30、行间不留间距（原有 2 px 间距） | 截图 ✓（侧栏导航行、流水页页签、应用页分段按钮的内容均垂直居中；激活项 = 抬升底 + 白加粗 + 左缘绿条） |
| 4 | 设备里是不是得有个进入设备列表的菜单？ | 「设备」分组头只是一个不起眼的文字链接，看不出是回设备列表的入口；进了别的页面后只能点设备行回去 | 原客户端的分组头是链接（悬停才看得出可点），WinUI3 照搬成一模一样的链接，不悬停时与普通分组标签没有区别 | 分组头降为纯标签，其下新增「设备列表」导航项（图标 E772，选中态与其它导航项一致） | 截图 ✓（设备页上「设备列表」为激活项） |

### 12.1 门禁

修复后复跑：`dotnet test` 190/190；sidecar `node --test` 86/86；核心 + MCP `npm run test:server` 413/413；仓根 `npm test` 678/678；`npm run typecheck` 三包通过；WinClient Debug / Release 构建 0 警告 0 错误；发布目录重新生成（165 MB），发布包启动实测正常。本轮只动 WinUI3 客户端，契约无变化（api-client-winui 仍为 v1.4），PageSpec 回写 v1.5。

### 12.2 四项裁决（2026-12-11，用户以选择题形式确认）

| 裁决项 | 用户选择 | 落地 |
|--------|---------|------|
| 发布体积 | **瘦身**（框架依赖，不打包 .NET 运行时） | 发布 39 MB（60 MB 线达标）：.NET 8 桌面运行时与 WinAppSDK 1.6 运行时装在机器上；WindowsAppSDKSelfContained=false（csproj 已改，随包则 94 MB / 连 .NET 165 MB）。**期间踩一个部署坑**：本机 1.6 运行时是「半截安装」——主体包（x64+x86）在而 DDLM 引导包不在，框架依赖启动时引导器报「requires Windows App Runtime 1.6」对话框（曾把错误框误判为主窗口）；经用户同意后从 NuGet 缓存 `Add-AppxPackage` 补装 DDLM.1.6.msix（微软签名、per-user），发布版与 Debug 构建均验证真窗口（标题 adbdeck），dotnet test 190/190 复跑通过 |
| node.exe | **不随包** | csproj 的 CopyNodeRuntimeTarget 目标保留（目录出现 node.exe 即自动带上），当前不放置 node.exe；目标机器需装有 Node |
| 稳态内存口径 | **两进程都算，线调到 170 MB** | PRD v1.2：稳态内存 ≤ 170 MB（客户端 + sidecar 两进程合计）；实测 158 MB 达标 |
| 双客户端并存 | **不测，直接进入退役流程** | §8 第 3 条并存实测取消（隔离机制保留）；退役前置 = 41 项菜单全量等价验收（PRD §10 批次③） |

PRD 回写 v1.2（§7 非功能 / §8 验收标准）。以上均记入更新记录；改动未提交。

### 12.3 仍待用户上手

- 真实操作触发的轻提示观感（配对成功、复制、断开等——自审只能走 Debug 自审口模拟）；「设备列表」的图标（E772）如不合意可换。
- 手机恢复 mDNS 广播后「诡异设备」的复验（§11.5 沿袭）。
- Electron 退役路径：41 项菜单全量等价点验 → 等价后退役（并存实测已裁决不做）。

## 13. 补记（2026-12-11，应用显示名自动拉取）

**用户指示**：「既然找到了一个轻量化的获取办法，那就不手动点击触发了，就自动拉取，但考虑到性能，不要直接一口气拉取完，看到多少拉取多少」（ADR-019 修订）。

**实现**（AppsViewModel + AppsPage 接线，PageSpec v1.6）：`ContainerContentChanging`（行进入实化窗口）→ `RequestLabelOnVisible` 入队 → 串行工作循环逐个 `apps.label`（区间读轻量但走 adb 带宽：不并发、不一次拉全量）；队列上限 60、满时**丢最新**；失败的应用本会话不自动重试、不弹状态文案，**点按名称 = 手动重试**（错误文案经手动路径显示）；会话缓存 / 换设备清空 / 切设备清队列语义不变；测试新增 5 条（入队即拉与缓存跳过 / 在途去重 / 失败表挡自动重试 + 手动重试 / 队列上限保视口序 / 切设备守卫），xUnit 190 → **195**。

**真机 trace 揪出一个首版缺陷**：实化是按列表序**成批**触发的（视口行 + 视口外约一屏的预实化缓冲行一次性入队，实测 76 行），首版队列上限「丢最旧」把最先入队的**视口行**挤掉了——Worker 处理到缓冲行、视口行反而永远轮不到（截图 60 秒只有 1 行有名字，trace 显示队列已跳到第 40 行）。改为「丢最新」后视口 15 行按序 ~22 s 填满（无线 ~1-2 s/条；网络抖动时 ~14 s/条，渐进策略正是为此）。

**顺带登记（既有核心解析限制，与本增量无关，点按路径同样触发）**：`com.baidu.BaiduMap` → APP_LABEL_NOT_FOUND「没有可解析的应用显示名」；`com.chinatelecom.bestpayclient` → APP_LABEL_PARSE_FAILED「AXML chunk 越界」。作为后续 /fix 候选记录。

**门禁**：dotnet 195/195；sidecar / server / typecheck 未涉及（无共享层改动）；发布目录重新生成（39 MB）并拉起实测。改动未提交。

## 14. 补记（2026-12-11，显示名持久缓存）

**用户**：「应用名和包名是否建立缓存？」→ 采纳：客户端本地持久缓存（ADR-019 修订二，PageSpec v1.7）。

**实现**：新增 `Services/AppLabelStore`（`%LOCALAPPDATA%/adbdeck/app-labels.json`，派生数据不进 sidecar 配置目录，P-07 不破）：pkg → { 显示名, 版本码, 状态 ok / unresolvable, resolvedAt }。拉取成功与失败（**负缓存**——百度地图 / 翼支付这类解析不了的应用不再每会话重拉）都落盘；列表加载即水合已缓存行（秒出名字、零请求）；版本码不匹配（应用更新）自动失效重解析；上限 5000 条满时按时间淘汰最旧；损坏文件当不存在重建；未注入 store 的构造走空实现（旧测试原行为，App 装配传真 store）。

**验证**：xUnit 195 → **202**（store 存取 / 负缓存 / 版本码失效 / 上限淘汰 / 损坏容错 + VM 水合与双向写缓存）；真机两轮：第一轮拉取 11 条落盘，第二轮（新进程）25 s 视口 15 行全有名字、已缓存 11 行零请求、仅继续拉第 12 行起未缓存的 7 条。发布 39 MB 重新生成并拉起。改动未提交。

**线上关联数据调研结论**（回答用户「GitHub / 其它平台有没有做这个关联关系的」）：有，但都不适合做事实源，只适合以后做「解析不出时的补充查询」——F-Droid 的仓库索引（开放，覆盖 F-Droid 应用）、Exodus Privacy 的公开 API（覆盖 Play / F-Droid 分析过的应用）、Kaggle / GitHub 上的 Play 商店爬取数据集（体量大但陈旧）、AndroZoo 元数据（学术）、google-play-scraper 类库（非官方抓取，Play 标题 ≠ 启动器标签）。本客户端的区间读**从设备本身取启动器标签**是权威口径（本地化、版本精确），持久缓存已消除重复拉取，线上查询暂不做。
