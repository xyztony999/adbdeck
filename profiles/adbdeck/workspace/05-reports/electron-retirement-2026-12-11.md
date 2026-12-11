# Electron 客户端退役报告（含 41 项菜单等价点验）

**模块**：client-winui（domain: core）
**日期**：2026-12-11
**裁决链**：2026-12-10 用户「放弃 Electron，全面改用 WinUI3」（D0 v1.1，R-C7 修订）→ 2026-12-11 用户裁决「并存实测不做，直接进入退役流程」（gate2-client-winui-b23 §12.2）→ **2026-12-11 用户「OK，退役掉」**：等价点验通过后执行退役。

## 1. 等价点验方法

- **后端通道等价**：sidecar 已按 device-console-ipc v1.5 全量迁移 49 请求 + 8 广播（node:test 86/86，Gate 2 报告 §1/§9）——Electron 主进程承载的四项职责（config-store / hub-server / discovery-registry / MCP 注册器）全部在 sidecar。
- **界面等价**：WinUI3 页面 IA 与 Electron 客户端同构（10 视图 + 已配对设备区 + 自绘标题栏），视觉按原客户端 theme.css 逐项对齐（PageSpec client-winui v1.5，真机点验三轮：四问两轮 + 小细节一轮，悬停态用户确认无问题）。
- **逐项对照**：下表将 FL（`00-architecture/function-list.md`）开发者侧 41 项菜单逐项映射到 WinUI3 实现落点；通道列为 sidecar 已迁移的 IPC 请求/广播。
- **用户验收**：用户经三轮真机点验（小米 M2102J2SC）确认主要流程，并明确指示退役。

## 2. 41 项菜单等价对照（开发者侧）

| # | FL 菜单 | 子模块 | WinUI3 落点 | 通道 | 结论 |
|---|---------|--------|-------------|------|------|
| 1 | 设备列表 | C-01-01 | DeviceListPage 列表 + 侧栏设备区（序列号/型号/传输/状态） | devices.list + event.devices | ✓ |
| 2 | 设备状态实时刷新 | C-01-02 | 广播即时刷新；未授权行内「请在设备上允许 USB 调试」提示 | event.devices | ✓ |
| 3 | 当前设备切换 | C-01-03 | 设为当前设备 + 记住上次选中（App.xaml.cs:233 lastSerial 恢复 + 设置页开关） | （内存态 + settings） | ✓ |
| 4 | 设备详情 | C-01-04 | DeviceDetailPage：常用属性置顶 + 13 组分组折叠 + 关键字过滤 | devices.detail | ✓ |
| 5 | 配对码配对 | C-02-01 | 配对向导「配对码」页（状态机 + 失败原因可重试） | pair.prepare / pair.start | ✓ |
| 6 | 二维码配对 | C-02-01 | 配对向导「二维码」页（QRCoder 渲染、等待扫码 + 剩余秒数 + 取消） | pair.start + wireless.discover | ✓ |
| 7 | 配对后连接 | C-02-02 | 向导第二步自动发现连接端口并预填、发现不到手填、成功自动保存 | wireless.discover / devices.connect / pairedDevices.save | ✓ |
| 8 | 刷新连接端口 | C-02-03 | 已配对行菜单「刷新端口」 | pairedDevices.refreshPort | ✓ |
| 9 | 切换到 TCP 端口 | C-03-01 | 配对向导「无线（TCP 端口）」方式（选 USB 设备 + 端口默认 5555） | devices.tcpip | ✓ |
| 10 | 无线连接 | C-03-02 | 向导「已知地址」+ 已配对行「连接」 | devices.connect | ✓ |
| 11 | 断开无线设备 | C-03-03 | 设备行菜单「断开」+ 设备页「断开全部无线设备」 | devices.disconnect | ✓ |
| 12 | 切回 USB | C-03-03 | 行菜单「切回 USB」+ 设备页按钮 | devices.usb | ✓ |
| 13 | 截图 / 刷新截图 | C-04-01 | 控制台页截图画布（等比、尺寸与时间标注）+ 刷新 | screen.capture | ✓ |
| 14 | 保存截图 | C-04-01 | 本地 FileSavePicker（unpackaged 绑主窗口句柄） | screen.save（客户端本地承载） | ✓ |
| 15 | 点按 | C-04-02 | 截图区单击下发坐标并显示坐标 | input.tap | ✓ |
| 16 | 滑动 | C-04-02 | 截图区拖拽（起点→终点、时长） | input.swipe | ✓ |
| 17 | 输入文字 | C-04-03 | 输入面板文本框 | input.text | ✓ |
| 18 | 按键 | C-04-03 | 常用键面板 + 自定义键码 | input.key | ✓ |
| 19 | 应用列表 | C-05-01 | 应用页第三方/全部切换 + 搜索（六列表格） | apps.list（90 s 超时） | ✓ |
| 20 | 应用显示名 | C-05-01 | 应用名列点按获取（转圈、会话缓存、失败回退包名并提示） | apps.label | ✓ |
| 21 | 安装应用 | C-05-02 | 「安装应用」→ 确认框列出 APK → 批量安装 → 结果汇总「已安装 N 个」 | apps.install | ✓ |
| 22 | 卸载应用 | C-05-02 | 行操作卸载 + 二次确认 | apps.uninstall | ✓ |
| 23 | 启动应用 | C-05-03 | 行操作启动 | apps.start | ✓ |
| 24 | 停止应用 | C-05-03 | 行操作停止 | apps.stop | ✓ |
| 25 | 文件浏览 | C-06-01 | 文件页目录导航 + 常用目录 + 类型/大小/修改时间列表 | files.list | ✓ |
| 26 | 推送文件 | C-06-02 | 工具栏推送（文件/目录）+ 传输队列进度 | files.push | ✓ |
| 27 | 拉取文件 | C-06-03 | 行操作拉取 + 传输队列进度 | files.pull | ✓ |
| 28 | 命令执行 | C-07-01 | 终端页三态流式输出 + 超时 + 飞行中取消 | shell.run / shell.cancel / event.command | ✓ |
| 29 | 命令历史 | C-07-02 | 会话历史行 + 详情对话框（本机 200 条完整输出，超出回退 payload 预览）+ 重跑 + 清空 | （会话内存） | ✓ |
| 30 | 实时日志 | C-08-01 | 日志页进入自动 start / 离开自动 stop，流式追加 + 防抖自动滚动 | logcat.start / event.logcat | ✓ |
| 31 | 日志过滤 | C-08-02 | 级别/标签/进程/关键字组合过滤（防抖 300 ms）+ 一键清屏 | logcat.updateFilters | ✓ |
| 32 | 注册状态 | S-01-01 | MCP 接入页三工具状态 + 配置文件路径 + 重新检测 | mcp.detect | ✓ |
| 33 | 一键注册 | S-01-02 | 勾选写入（时间戳备份、只增改本条、失败回滚、显示备份路径） | mcp.register | ✓ |
| 34 | 导出配置片段 | S-01-03 | 「导出片段」弹窗（JSON/TOML）复制 / 保存为文件 | mcp.export（客户端本地 Picker） | ✓ |
| 35 | 活动流水 | S-02-01 | 活动页时间线（来源/类型/设备/时间范围筛选）+ 命令事件详情 + 清空 | event.activity + activity.get | ✓ |
| 36 | 截图墙 | S-02-02 | 截图墙缩略图网格（来源+时间角标）→ 大图查看器（保存 / 删除） | （环形缓冲 200 张 / 100 MB） | ✓ |
| 37 | 环境检测 | D-01-01 | 设置页 adb 路径与版本 + 侧栏底部环境状态（event.env） | env.detect | ✓ |
| 38 | adb 路径设置 | D-01-02 | 设置页指定路径立即重探测 + 恢复自动探测 | settings.get / settings.update | ✓ |
| 39 | 已配对设备 | D-02-01 | 侧栏已配对区（别名/地址/连接方式/在线状态）+ 编辑/删除（确认文案同 FL）/刷新端口 | pairedDevices.* | ✓ |
| 40 | 连接已配对设备 | D-02-02 | 行「连接」/ 点击行 → 连接并切换当前设备，更新上次连接时间 | pairedDevices.connect | ✓ |
| 41 | 客户端设置 | D-03 | 设置页四卡：调试环境 / 通用（界面语言预设 + 记住上次设备开关）/ 同步通道（端口 + 在线代理数）/ 关于与版本 | settings.* / event.env | ✓ |

## 3. 差异与说明

- **「可勾选覆盖安装并保留数据」（FL C-05-02 备注描述）**：Electron 客户端同样未实现该勾选（AppsView 无此选项，核心 apps.install 亦无该参数）。等价基准是 Electron 的实现而非 FL 的设计愿景——**非 WinUI3 缺口**，登记为 FL 与实现的既有偏差。
- **输入文字仅 ASCII（FL 备注）**：adb 原生限制，两端一致（核心层行为）。
- **配对码不进日志与活动流水（FL 备注）**：核心层保证，两端一致。

## 4. 退役动作（2026-12-11 执行）

| 动作 | 内容 |
|------|------|
| 引擎栈退役 | `profiles/adbdeck/profile.yaml` depends 移除 `electron-vue3`（引擎规则：业务 depends 驱动栈激活，doctor D-06 为包含判定）；`profiles/electron-vue3/` 目录**冻结保留**（规约与规则作为历史参照，不再参与激活与门禁） |
| 根脚本收窄 | `package.json`：`build` / `typecheck` 移除 `adbdeck-desktop`；`test` 收窄为 `vitest run --project server`（413 条）；`build:desktop` / `test:desktop` 保留（冻结代码仍可单独构建与测试） |
| 冻结范围 | `apps/desktop/` 代码**不删除**（git 历史与回溯需要）；不再接受任何改动（含依赖升级） |
| 不变 | `packages/core`、`packages/mcp-server`、`apps/winui/**` 照常；MCP 工具与文档中心引用不受影响 |

## 5. 门禁口径变化（退役后）

- 仓根 `npm test`：678（46 文件，含 desktop 265）→ **413**（25 文件，server 项目）。
- `npm run typecheck`：三包 → **两包**（@adbdeck/core + @adbdeck/mcp-server）。
- `npm run build`：core + mcp-server（原含 desktop）。
- client-winui 门禁不变：`dotnet test` 190 + sidecar `node --test` 86。

## 6. 判定

41/41 项菜单在 WinUI3 客户端有等价实现（后端通道全量 + 界面逐项落点 + 三轮真机点验 + 用户明确指示），**等价验收通过，Electron 客户端退役生效**。PRD client-winui §8 第 2 条闭环（v1.3 回写）；ADR-021 登记。
