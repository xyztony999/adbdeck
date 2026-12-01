# /fix 报告 — device-console（Gate 2 遗留项批量修复）

| 属性 | 值 |
|------|-----|
| 模块 | device-console |
| 日期 | 2026-12-01 |
| 触发 | Gate 2 第 2 次 WARN 的 12 条建议中可修的 8 项 + Gate 1 的 2 条文档口径项（用户授权 `/fix`） |
| 执行轨 | 会话轨（色值替换委派一个子代理并行） |
| 报告 | `05-reports/fix-device-console-2026-12-01.md`（本文） |

## 1. 问题陈述与根因

| # | 现象 | 期望 | 根因 |
|---|------|------|------|
| F-1 | 删掉 `main/index.ts` 的活动广播装配调用，全部测试仍然绿（Gate 2 W-12） | 装配缺失时测试变红 | Electron 入口不起窗口无法行为测试，缺少源码级结构守卫 |
| F-2 | MCP 服务只用自动探测，不读客户端设置的 adbPath；用户在客户端指定了 adb 路径时两端行为不一致（Gate 2 W-03）。配置目录桌面端与 MCP 各算一份（W-09），macOS 上会分叉 | 两端同一口径：客户端已配置的 adbPath 优先（PRD 4.1.1） | `stdio.ts` 的 `createCore({ source:'mcp' })` 未传 adbPath；桌面端 `mcp-paths.resolveConfigDir(app.getPath('appData'))` 与核心 `configDir()` 是两套解析 |
| F-3 | `npm run test:coverage` exit 1：`stores/index.spec.ts` 「环形上限 2000 条 / 200 张」在插桩下 5028 ms 超过 5000 ms | 覆盖率命令可跑完 | 压力用例沿用 vitest 默认 5 s 超时 |
| F-4 | `CFG_WRITE_FAILED` 统一显示「已切换，但未能保存设置」，但该码被档案 / 配对记录 / 设置写盘共用（Gate 2 W-02） | 文案与场景一致 | 错误码 → 文案映射只有一份，按切换设备场景写死 |
| F-5 | `ipc:apps.list` 的 `force` 参数核心侧从未实现，全链路死参数（Gate 2 W-08） | 契约与实现一致 | D3 把「刷新」设计成绕过 30 s 缓存，但 P-03 规定不做缓存 |
| F-6 | 主进程两处 `process.platform`（Gate 2 MW-03 / P-07 口径） | 平台值经核心取 | 取值处直接读了全局 |
| F-7 | 渲染层 13 处硬编码色值绕过主题变量（Gate 2 EW-01） | 统一走 CSS 变量 | 新视图自写色值 |
| F-8 | INDEX frontend.note 缺字段级对齐结论（Gate 2 GR-06） | 对齐结论有记录 | 前端编排只记了通道级对齐 |
| F-9 | AA 两处探测顺序写「环境变量 → PATH → 用户路径」，与 PRD / D3「adbPath 优先」相反（Gate 1 W-01） | 文档间一致 | D1 措辞与 D2/D3 不一致 |

## 2. 变更类型与受影响面（{engine.doc.pipeline-definition} §7.3）

F-2 = `rule_*`；F-5 = `interface_*`（字段移除）；F-4 = 纯文案；F-1 / F-3 / F-6 = 纯代码缺陷；F-7 = 纯样式；F-8 / F-9 = 文档。不涉及领域划分与库表映射，无需 `doccenter`。

## 3. 改了什么

### 文档（只改受影响小节，均补更新记录）

| 文档 | 改动 |
|------|------|
| `02-detailed/api/device-console-mcp.md` v1.1 | `core.instance.create` 的 adbPath 参数说明（两端同口径）；4.4.1 #1 环境检测行；关联域调用表「读取 adbPath」行；6.1 变更记录 |
| `02-detailed/api/device-console-ipc.md` v1.1 | `ipc:apps.list` 请求载荷移除 `force`；6.1 变更记录（含配置目录统一到核心 `configDir()`） |
| `02-detailed/prd/prd-device-console.md` v1.1 | 4.1.1 规则句：MCP 启动同样先读客户端 adbPath |
| `02-detailed/interaction/developer/device-console/device-console.md` v1.1 | apps.list Action 去掉 `force`、刷新语义；设置页失败处理与错误码文案表的 `CFG_WRITE_FAILED` 两条 |
| `00-architecture/application-arch.md` v1.1 | D-01 功能说明与附录 D 的 ADR-011 复核行：探测顺序统一为「客户端已配置 adbPath 优先，否则环境变量 → PATH」 |
| `{kb.design-decisions}` ADR-011 | 口径统一后的最终表述 |
| `{ws.index}` | backend / frontend note 追加修复记录；pipeline.next 更新（status 与 gates 未改） |

### 后端（packages/）

| 文件 | 改动 |
|------|------|
| `core/src/platform.ts` | 新增 `clientSettingsFile()`、`readClientAdbPath()`：读客户端 settings.json 的 adbPath，文件不存在 / 损坏 / 未配置 / 不是存在的常规文件一律返回 null，不抛出 |
| `core/test/platform.test.ts` | +5 用例（临时 APPDATA，不碰真实用户目录） |
| `mcp-server/src/stdio.ts` | 启动时 `readClientAdbPath()`，读到才传 `adbPath`；stderr 记一行来源；`clientAdbPath` 可注入（测试） |
| `mcp-server/test/integration.test.ts` | +2 用例：经真实 `dist/bin/mcp.js` 验证「读到则用」「指向不存在文件则回退自动探测」 |

### 前端（apps/desktop/）

| 文件 | 改动 |
|------|------|
| `test/entry-wiring.test.ts`（新） | 入口装配守卫 4 条：活动广播装配先于 HubServer / CoreManager；无 `process.platform`；配置目录经核心；安全基线 |
| `src/main/core-bridge.ts` | 新增 `platformName()`、`configDir()` 转发（仍是桌面端唯一 `@adbdeck/core` 入口） |
| `src/main/index.ts` | `platformName()` 替换两处 `process.platform`；`coreConfigDir()` 替换 `resolveConfigDir(app.getPath('appData'))` |
| `src/main/mcp-paths.ts` | 删除 `resolveConfigDir` / `APP_DIR_NAME` |
| `src/main/ipc/apps.ts`、`adb-core.ts`、`shared/channels.ts`、`renderer/src/api/apps.ts`、`views/AppsView.vue`、`test/ipc-handlers.test.ts` | 移除 `force` 全链路（多余字段被忽略，有测试） |
| `renderer/src/locales/zh-CN.ts` | `CFG_WRITE_FAILED` → 中性文案；新增 `switchedButNotSaved` |
| `components/DeviceSidebar.vue`、`views/DevicesView.vue`、`views/DeviceDetailView.vue` | 切换设备的写盘失败用专属提示 |
| `components/basics.spec.ts` | 文案断言更新 |
| `renderer/src/stores/index.spec.ts` | 压力用例单独 timeout 30 s |
| `styles/theme.css` | 新增 `--adb-purple-soft`、`--adb-bg-deep` |
| 8 个 .vue（ConsoleView / McpView / LogsView / ActivityView / ImageViewer / TerminalOutput / ScreenshotWall / ScreenshotCanvas / DeviceSidebar） | 13 处色值改 CSS 变量；SVG `stroke` 改 style 绑定 |

## 4. 轻量验证（§7.4 四项）

| 项 | 命令 | 结果 |
|----|------|------|
| 编译 | `npm run build:server`、`npm run build:desktop` | exit 0 / exit 0（全量 `npm run build` exit 0） |
| 受影响的测试 | `npm test`（全仓很快，直接全跑） | 35 文件 / **374 用例**通过（修复前 363） |
| 类型检查 | `npm run typecheck` | exit 0（中途两轮修正：返回类型应为 `Platform` 联合而非 `string`；`DeviceSidebar` 仍在用 `errorText`） |
| 范围内规则扫描（改动文件的 CRITICAL 项） | MC-01 `spawn` in mcp-server/src = 0；MC-02 core 依赖 = 0；MC-06 `console.log` in mcp-server/src = 0；EC-01 渲染层 `require(`/`process.`/`node:` = 0；EC-03 main `spawn` = 0；MW-03/P-07 核心之外 `process.platform` = 0（此前 2）；EW-01 视图 / 组件硬编码色值 = 0（此前 13）；P-10 依赖集 core 0 / mcp 4 / desktop 7 未变 | 全过 |
| 契约核对（接口有变更） | `ipc:apps.list`：IPC 契约 L580 ↔ `shared/channels.ts:159` 字段集一致；MCP 契约 adbPath 口径 ↔ `stdio.ts` / `platform.ts` 实现一致 | 一致 |
| 覆盖率（顺带修复后可产出） | `npm run test:coverage` | exit 0：行 87.57%（4087/4667）、语句 84.95%、函数 80.23%、分支 74.96%；分区行覆盖：core 94.7%、mcp-server 81.5%、desktop/main 95.6%、desktop/shared 97.8%、desktop/renderer 66.2% |

## 5. 没验证什么

- 未重跑 validation skill 的全量 Gate 2（规则逐条人工复核、文案逐条审读）；本次只做了改动文件的 grep 级扫描——要升级时用 `/validate`
- 未启动 Electron 窗口、未连真机：`main/index.ts` 的改动（`platformName` / `coreConfigDir`）只有源码守卫与类型检查覆盖
- 渲染层改动（文案、色值、AppsView 刷新）未做界面点验；`desktop/renderer` 覆盖率 66.2%，新增的 `switchedButNotSaved` 只有字符串断言
- 打包态（`npm run dist:win`）未验证

## 6. 待跟进

| # | 项 | 来源 |
|---|----|------|
| 1 | 真机联调：USB / 无线连接、截图触控、活动流水；一键注册到 ZCode 后在会话里调用截图工具 | 交付报告 notCovered |
| 2 | 打包态 `mcp.js` 路径（extraResources）与 `dist:win` | 前端编排备注 |
| 3 | 文档级建议：文件传输取消 IPC 通道（Gate 1 W-05）、日志按包名取 pid（W-06）、19/22 工具 schema 表格化（W-07）、Device.brand 取舍（W-04）、`transfer_status` / `logcat_end_reason` 正式状态表（W-10） | Gate 1 |
| 4 | `desktop/renderer` 组件覆盖率偏低（函数 58%） | 覆盖率 |
| 5 | `node-resolver.ts` 与核心 `findOnPath` 的重复未处理：桌面端版本是异步 + 可注入文件系统（测试缝），改成同步核心版要重写其测试 | Gate 2 W-09 的次要部分 |
