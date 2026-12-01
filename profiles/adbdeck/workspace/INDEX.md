---
# adbdeck 工作区状态索引（schema：engine/01-pipeline-definition.md §4）
pipeline:
  - id: device-console-v1
    title: "device-console — v1 立项：设备接入 + 控制台（截图/触控/应用/文件/终端/日志）+ MCP 服务"
    path: "05-reports/d0-device-console-2026-12-01.md"
    status: complete
    next: "真机联调（USB / 无线连接、截图触控、活动流水）与打包验证；剩余文档级建议（文件传输取消通道、日志按包名过滤、工具 schema 表格化等）可经 /fix 逐项处理"
    note: "2026-12-01 D0~D4 设计产物全部归档；Gate 1 判定 WARN（0 阻断 / 建议 17 条，报告 05-reports/gate1-device-console-2026-12-01.md）；B1-B6 与 F1-F4 归档；Gate 2 第 1 次 FAIL（C-01：ipc:event.activity 从不广播）→ 修复第 1 轮（activity-bus.connectActivityBroadcast + main/index.ts 装配 + 装配级测试 6 条）→ 第 2 次 WARN（0 阻断 / 建议 12 条，报告 05-reports/gate2-device-console-2026-12-01.md）"

reference:
  - title: "需求澄清（D0）"
    path: "05-reports/d0-device-console-2026-12-01.md"
  - title: "设计决策（ADR）"
    path: "../knowledge/design-decisions/index.md"
  - title: "对象模型"
    path: "../knowledge/business-concepts/index.md"
  - title: "外部数据源与集成点"
    path: "../knowledge/service-pool/index.md"
  - title: "架构与选型"
    path: "../knowledge/architecture-choices/index.md"
  - title: "枚举池"
    path: "01-solution/common-spec/enum-pool.md"
  - title: "选择服务池"
    path: "01-solution/common-spec/select-pool.md"

modules:
  - name: device-console
    domain: core
    stages:
      requirement: { status: complete, note: "2026-12-01 D0 澄清 + D1 架构三文档 + D2 PRD/领域模型（02-detailed/prd/，v1.0，完备性检查 G5/T8/N4 通过，对象模型已回写）归档" }
      api: { status: complete, note: "2026-12-01 D3 契约归档（02-detailed/api/，v1.0）：core×28/工具×22/hub帧×8、IPC 请求×47/广播×8；错误码 73 个唯一；M1~M5 通过；枚举新登记 12 项" }
      interaction: { status: complete, note: "2026-12-01 D4 PageSpec 归档（02-detailed/interaction/developer/，v1.0）：10 视图，Action 47↔IPC 通道一一对应，事件 8；输出校验通过；待复核 11、契约缺口 2" }
      backend: { status: complete, note: "2026-12-01 B1-B6 后端编排归档（packages/core + packages/mcp-server）：核心 28 个能力全部实现——instance.create、env.detect、devices.list/track/detail/connect/disconnect/tcpip/usb、pair.start、screen.capture、input.tap/swipe/text/key、apps.list/install/uninstall/start/stop、files.list/push/pull、shell.run/cancel、logcat.start/read、events.on；Runner 接口 + spawn 默认实现 + FakeRunner、平台抽象、73 个稳定错误码（含代理自纠建议）、O-2 设备丢失清理（INV-01/06/07）；MCP 22 个工具（zod schema 单一事实源、tools/list 自动生成 JSON Schema、isError 归一 + 契约建议、tools/call 接管校验以给出 SYS_ARG_INVALID+details.field）+ stdio 入口（stdout 仅协议，日志 stderr）+ hub 客户端（读 hub.json→连接 1 s 超时→hub.hello→推帧，离线/被拒/超时/帧超限静默降级）；测试 212 个全绿：core 15 文件 170（fake runner；SpawnRunner 以 node 自身验证）、mcp-server 4 文件 42（InMemoryTransport 契约 26、hub 降级 10、stdio 子进程 + 在线/离线一致 3、scaffold 3）；门禁：仓根 build:server && test:server exit 0，typecheck -w @adbdeck/mcp-server exit 0；MC-01/02/06 grep 0 命中。偏差：① ask 列出的 uiautomator 未实现（契约 28 能力无此项；PRD §1.2、BA/FL 明确 v1 不做，P-08）② 契约外最小补充：core.dispose（宿主退出清理，桌面端 I-07 已依赖）、shell.run.onStart（携带 commandId，桌面端取消/开始广播已依赖）、env.detect 的 env 注入、timeouts/log 测试注入 ③ logcat.read 追加 -t <maxLines> 以满足「最新若干行」语义 ④ apps.install 的 package 字段为 APK 文件名（adb 不输出包名，v1 无 aapt）⑤ TcpipResult.transport 按契约字面保留 'tcp'（Gate1 W-11 待裁决）⑥ Device.brand 未加（Gate1 W-04 待裁决）；/fix 2026-12-01：核心平台抽象层新增 readClientAdbPath / clientSettingsFile，MCP 启动读取客户端 adbPath（与桌面端同口径，W-03）；core +5、mcp-server 集成 +2 用例，全仓 374 绿" }
      frontend: { status: complete, note: "2026-12-01 F1-F4 归档（apps/desktop）：10 视图（DevicesView/DeviceDetailView/ConsoleView/AppsView/FilesView/TerminalView/LogsView/ActivityView/McpView/SettingsView）+ 侧栏布局 + 16 复用组件 + 9 Pinia store + api 统一层；preload 唯一桥 invoke/on；主进程 ipcMain.handle ×47 请求通道 + 8 广播（注册表测试断言与契约一致）、config-store（原子写/损坏重建）、hub-server（127.0.0.1+随机 token+hub.json）、mcp-registrar（备份/只增改/TOML 子集解析/回滚）、activity-bus；主进程唯一核心入口 core-bridge.ts 已对接真实 @adbdeck/core createCore(source=client)。门禁：build:desktop 绿、test:desktop 14 文件 145 用例绿（desktop 110 含 scaffold 3 + core-bridge 2；desktop-ui 35）、typecheck -w adbdeck-desktop 绿；EC-01/EC-03 grep 0 命中。未点验：全部页面未在真机/真实窗口验证（测试不起窗口不连设备）；待集成：mcp.js 打包态路径（extraResources）、MCP 侧 hub 客户端须读同一配置目录 %APPDATA%/adbdeck、ipc:apps.list 的 force 核心无对应参数；/fix 2026-12-01：新增入口装配守卫测试（W-12）、platformName / configDir 经核心取（MW-03 / W-09）、CFG_WRITE_FAILED 文案中性化 + 切换设备专属提示（W-02）、apps.list 移除 force（W-08）、13 处色值改 CSS 变量（EW-01）、压力测试超时放宽；字段级对齐结论（GR-06）：IPC 47 条请求字段集与响应类型 ↔ 契约逐条一致，广播 8 ↔ 8（Gate 2 GR-05 B）" }
      validation: { status: complete, note: "2026-12-01 Gate 2 第 2 次全量扫描（修复第 1 轮后）：CRITICAL 23/23 通过（MC 7/7、EC 6/6、P 10/10）；C-01 已修复——activity-bus.ts:123-124 connectActivityBroadcast，main/index.ts:63 装配、:172 退订，新增 test/activity-wiring.test.ts 6 条通过；GR-05 对齐 MCP 22/22、IPC 47+8 四处差集空；build/test/typecheck exit 0；WARN 12 条未处理（MW-03 process.platform ×2、CFG_WRITE_FAILED 文案错配、MCP 不读客户端 adbPath、覆盖率下 stores/index.spec.ts:64 超时、13 处硬编码色值、无测试守护 index.ts 装配调用等）；MW-04/EW-06 无提交不可验证；覆盖率本轮未提供" }
    gates:
      gate1: { status: pass, note: "2026-12-01 WARN：0 阻断 / 建议 17 条，契约 47/47 对齐、无占位符；详见 05-reports/gate1-device-console-2026-12-01.md" }
      gate2: { status: pass, note: "2026-12-01（第 2 次）WARN：0 阻断 / 建议 12 条，CRITICAL 23/23 通过；第 1 次 FAIL 的 C-01 已修复并复核；详见 05-reports/gate2-device-console-2026-12-01.md" }
---
