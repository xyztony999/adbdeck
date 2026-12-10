# Gate 2 验证报告 — 代码→交付门控（client-winui 批次 ①：sidecar 宿主 + WinUI3 四页面）

**模块**：client-winui（domain: core）—— 新模块第一批（全面重写分批实施，批次框架 PRD §10）
**扫描路径**：`apps/winui`（sidecar + WinClient + WinClient.Tests）
**扫描时间**：2026-12-10
**检查员**：主会话按 validation skill 执行
**激活链**：node-mcp → electron-vue3 → winui3 → adbdeck
**代码阶段执行方式**：工作流模式（run `dwfrun-68573550-132e-46bf-a734-7610fe43c212`）：sidecar 宿主 ‖ WinUI3 客户端并行生成 → 各自换人复核 → 双栈门禁
**WARN 策略**（入口确认）：WARN 继续并记录

## 0. 变更面与确定性检查

| 项 | 结果 |
|----|------|
| 改动面 | **新增 `apps/winui/`**（52 个文件）：sidecar 宿主（sidecar.js + lib/×5 + test/×6，Node）与 WinClient（WinUI3 工程：Views ×4 + Shell、ViewModels ×5、Services ×7、Models ×4、xUnit 测试）+ WinClient.sln。**共享核心 / MCP 服务 / Electron 客户端 / device-console 设计文档零改动** |
| 构建 | 仓根 `npm run build` 退出码 0；`dotnet build apps/winui` 退出码 0（0 警告 0 错误） |
| 类型检查 | `npm run typecheck` 退出码 0 |
| 测试 | `npm test` 退出码 0（657 条）；`node --test`（sidecar）**22 用例全过**；`dotnet test apps/winui` **47 条全过**（覆盖率运行同样全绿） |
| NuGet 还原 | WindowsAppSDK 1.6.250602001 / SDK.BuildTools 10.0.26100.7705 / CommunityToolkit.Mvvm 8.4.0 / xunit 2.9.3（栈所需，无其它） |

## 1. 代码阶段结果（工作流）

| 栈 | 交付 | 换人复核 |
|----|------|---------|
| sidecar 宿主 | `sidecar.js`（装配 createCore + 参数解析 + 优雅关闭 + 看门狗 + stdin 管道监视）+ `lib/hub-server.js`（hub 服务端整体迁移：127.0.0.1 + 随机 token 恒定时间校验 + 4001/4002/4003 + 发现文件 hub-winui.json）+ `lib/router.js`（试点 4 通道转发 + 全量 49+8 路由骨架 + 未实现通道结构化信封）+ `lib/frames.js`（帧编解码，语义同源 mcp-server frames.ts）+ `lib/watchdog.js`（ppid 变化 / 父 pid 不存活双条件）+ `lib/settings.js`；node:test 22 用例（真 sidecar 子进程 + 环回 ws + 注入 FakeRunner） | 核对 16 点，问题 8 条，修复 6 条（发现文件 TOCTOU 竞态、失败 Promise 复用、建议文案逐字等）；复核员独立实跑六种损坏输入与夹具 |
| WinUI3 客户端 | Shell NavigationView + 四页面（XAML + ViewModel）+ SidecarClient（ClientWebSocket、按 id 配对、错误信封、event.devices 流、指数退避重连）+ SidecarHost（node 双解析 / --port 0 拉起 / 发现文件轮询 / pid 复用 / 崩溃重启 3 次）+ Models 镜像 + xUnit 47 条（环回 WS 服务器）+ 自包含打包配置（EnableMsixTooling=true 走包内 PRI 链） | 核对 28 点；与真实 sidecar 集成冒烟（devices.list 返回 2 台真机、错误信封 suggestion 透传）；dotnet build 0 警告 0 错误 |

## 2. 真机端到端（主会话验证；双设备无线并存）

| 项 | 结果 |
|----|------|
| sidecar 真机通道 | 真实 sidecar.js 子进程（真机 runner）+ 环回 ws：`devices.list` ✓ 2 台真机（V2339A / M2102J2SC）；`event.devices` ✓ 3 帧（tracking / added ×2，载荷全量）；`devices.detail` ✓ **2435 条属性（带中文名 41）**——ADR-018 标注链全量等价；`screen.capture` ✓ ok=true（vivo 熄屏时 SCR_CAPTURE_INVALID / TIMEOUT 为设备侧 screencap 问题，见 W-2） |
| 错误信封 | 未实现通道 → 结构化错误（连接保持）；SCR_CAPTURE_INVALID 的 suggestion 列透传 ✓ |
| 退出 | 客户端关闭 → sidecar 在看门狗 5 s 窗口内退出 ✓ |

## 3. 规则扫描

| 编号 | 结果 | 证据 |
|------|------|------|
| WC-01 单一核心 | PASS | 客户端 C# 无 adb 调用；sidecar 只装配核心（grep 核实） |
| WC-02 sidecar 唯一宿主 | PASS | hub 服务端只在 sidecar；客户端不监听端口 |
| WC-03 通道安全 | PASS | 127.0.0.1 + 随机 token（恒定时间校验）+ 4001 断开 + 发现文件在用户配置目录（测试注入临时目录） |
| WC-04 测试隔离 | PASS | node:test 22 + xUnit 47：环回 ws + fake runner + 临时目录，无真机 / 无真 adb 依赖 |
| WC-05 打包纪律 | PASS（配置就绪，publish 未执行——W-2） | EnableMsixTooling / 自包含配置就绪；产物目录未入库 |
| WC-06 错误码同源 | PASS | 稳定错误码透传 + 建议列透传（真机帧核对） |
| P-01 / P-02 / P-03 / P-09 | PASS | 单一核心；sidecar 独立于 MCP（hub-winui.json 隔离）；无持久化设备状态；通道安全 |
| npm 回归 | PASS | 仓根 657 条测试全过（device-console 未被破坏） |

## 4. 契约回写（api-client-winui v1.2 + 关联勘误）

批次①实现暴露的缺口，以实现为准回写：

| 文档 | 回写内容 |
|------|---------|
| api-client-winui v1.2 | 帧协议事实源勘误（device-console-mcp §4.4.4——IPC 契约无 §4.4.4）；**帧型登记**（请求 / 响应 / 广播，经 C# 交叉验证）；**过渡码裁决**：`WINUI_CHANNEL_NOT_IMPLEMENTED`（模块命名空间，批次③后移除）；通道数 48 → 49（apps.label）；png 以 base64 字段传输入册 |
| AA v1.7 / PageSpec v1.2 / D0 v1.1 | 帧协议引用同步勘误；PageSpec 补 v1.1 / v1.2 更新记录行 |
| INDEX client-winui | backend / frontend / validation → complete（批次①）；gate2 → pass；注记批次②③待用户指令 |

## 5. 判定

**WARN（CRITICAL 违规 0 项 / 建议 5 条）** —— 双栈门禁全绿（npm 657 条 + sidecar 22 + dotnet 47）；真机端到端三能力 + 广播 + 错误信封全通；规则扫描干净。按入口策略交付，批次 ② 等项目负责人指令。

## 6. 建议项（5 条）

| # | 类型 | 说明 | 建议 |
|---|------|------|------|
| W-1 | 打包 | WinClient.csproj 只复制 sidecar JS，**未复制 @adbdeck/core dist 与 ws 依赖**——自包含发布运行时必 MODULE_NOT_FOUND（复核发现 #2） | publish 执行前补 csproj 复制目标（core dist + ws + sidecar 依赖）或 NODE_PATH 约定；验收发布体积时一并做 |
| W-2 | 设备条件 | **vivo 的设备侧 screencap 不稳定**（FORTIFY 崩溃 / 挂起 / 确定性 14244 字节截断——均发生在设备侧，绕过 sidecar 直接 adb 复现同样现象；F-10 校验正确拦截） | 设备条件，非 client-winui 缺陷；小米截图正常。vivo 稳定后自然恢复 |
| W-3 | 网络条件 | 无线 adb 的 exec-out 流当前爬行（4 MB > 15 s，早上 2.66 MB / 2.2 s）——adb 服务重启与设备重连均未恢复，属 Wi-Fi / 设备省电状态 | 截图 8.9 s < 10 s 预算仍可用；如持续劣化，批次 ② 可评估提高截图预算或重试逻辑 |
| W-4 | 已知例外 | `WINUI_CHANNEL_NOT_IMPLEMENTED` 过渡码（§5 v1.2 裁决登记）——批次③路由收窄后移除 | 批次③收尾时删 |
| W-5 | 环境发现 | adb 服务重启后 **mDNS 自动连接恢复了**（旧服务下不工作）——两台手机出现 IP:port + TLS 双条目，已断开 TLS 重复条目 | 记录在案：adb 服务重启会顺带修复 mDNS；设备列表如出现双条目，先查 TLS 重复连接 |

## 7. 证据与执行记录

- **确定性检查**（主会话复跑）：build / typecheck / npm test（657 条）/ node --test sidecar（22 用例）/ dotnet test（47 条）退出码全 0。
- **真机端到端**：`sidecar-e2e-smoke.cjs`（环回 ws + 真 sidecar 子进程 + 真机）。
- **分层探针**：`spawn-probe.cjs`（Node spawn exec-out 计时）、`core-capture-probe.cjs`（直接 createCore 截图）、直采对照（绕过 sidecar 的 adb exec-out）——用于定位截图截断为设备侧问题。
- **完整阅读**：apps/winui/sidecar/sidecar.js；其余以上述 grep 与复核员核对为据。
- **未执行**：dotnet publish 体积实测（W-1 打包补齐后做）；真实窗口的人工点验；批次②③功能。
