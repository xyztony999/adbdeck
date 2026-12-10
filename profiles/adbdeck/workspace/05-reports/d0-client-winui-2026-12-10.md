# D0 需求澄清报告 — 新模块：client-winui（Windows 客户端壳层，WinUI3 试点）

| 属性 | 值 |
|------|-----|
| 模块 | **client-winui（新增模块条目）**——Windows 客户端壳层（WinUI3 试点） |
| 需求类型 | **新增**（新增模块 + 新前端栈；业务域无新增——复用 device-console 的全部业务架构与共享核心） |
| 启动模式 | 新模块冷启动（INDEX 现有模块 device-console 各阶段 complete，断点干净） |
| 变更类型（pipeline-definition §7.3） | `module_added`（新模块 client-winui）、`stack_added`（项目栈 winui3：profiles/winui3/）、`rule_added`（winui3 栈规则集 + ADR-020） |
| 澄清日期 | 2026-12-10 |
| 澄清方式 | /pipeline 入口三问（立项走法 / 核心消费 / 重写范围），其余为默认假设裁决（§5） |
| 需求原文 | 「我觉得 electron 还是太臃肿了，Windows 客户端用 WinUI3 写，MacOS 和 Linux 客户端另行讨论下」 |
| 本轮约定 | 先方案设计（2026-12-10 完成）；**同日范围升级（用户指示）：放弃 Electron，全面改用 WinUI3**——D0 升 v1.1，裁决 R-C3 / R-C7 修订，设计文档全面改口径 |

## 1. 需求原文与动机

用户认为 Electron 客户端臃肿（安装包 ~100 MB 级、内存占用高），要求 Windows 客户端改用 WinUI3；macOS / Linux 客户端另行讨论。经 /pipeline 入口三问确认：

| # | 问题 | 用户选择 |
|---|------|---------|
| 1 | 立项走法 | **先方案设计**——本轮只产出设计文档、WinUI3 栈登记与 ADR，代码计划另行决定 |
| 2 | 核心消费方式 | **sidecar 复用 Node 核心**——WinUI3 客户端把现有 @adbdeck/core 作为 Node 子进程运行，经 hub 同步通道通信 |
| 3 | 重写范围 | ~~试点闭环~~ → **全面重写（v1.1 修订）**：全部业务功能的等价物，分批实施、每批可用，等价后 Electron 退役 |

## 2. 业务概念匹配（D0 §0.2）

| 概念 | 匹配结果 | 说明 |
|------|---------|------|
| 设备列表 / 状态跟踪 / 截图 / 设备属性查看 | **完全匹配** | device-console 的既有 L4（C-01-01 / C-01-02 / C-04-01 / 设备属性查看）——业务架构不变，WinUI3 客户端是这些功能的**第二桌面端承载** |
| 共享核心 / hub 同步通道 | **完全匹配** | @adbdeck/core 与 hub 协议（device-console-mcp §4.4.4 通道帧）原样复用 |
| sidecar 宿主 | **新增** | 新的小型 Node 宿主程序：加载核心 + 运行 hub 服务端（从 Electron 主进程迁移此职责），对 WinUI3 客户端提供与现有 hub 协议一致的通道 |
| WinUI3 客户端 UI | **新增** | 全部业务视图的 WinUI3 / XAML 实现（新前端栈 winui3；分批实施，R-C9） |
| macOS / Linux 客户端 | **范围外** | 需求原文明确「另行讨论」；本轮只登记为待跟进，不做设计 |

## 3. 用户类型与边界

- **用户类型**：开发者（与 device-console 相同）。
- **做**（试点闭环）：设备列表（devices -l 实时跟踪 + 型号合并）、设备详情的系统属性（label / group 全量等价）、截图（exec-out + 双投递语义的客户端侧）、设置文件里的 adb 路径探测；sidecar 宿主与 hub 通道；WinUI3 打包（自包含 exe，含 Node 运行时与 sidecar）。
- **不做**：控制台（终端 / 日志 / 应用 / 文件）、配对向导、MCP 接入页、活动流水、主题切换；macOS / Linux；Electron 客户端的移除（试点验收前两者并存，Electron 仍是功能完整的默认客户端）；核心能力的任何改动。

## 4. 集成关系

| 关系 | 方式 |
|------|------|
| WinUI3 客户端 ↔ sidecar | hub 同步通道协议（127.0.0.1 WebSocket + 随机 token + 发现文件，协议帧与 device-console-mcp §4.4.4 一致） |
| sidecar ↔ adb | 共享核心 `@adbdeck/core`（Node 子进程内运行，ADR-001 单一核心不变） |
| MCP 工具 ↔ 客户端 | 不变（sidecar 化后 hub 服务端宿主从 Electron 主进程移到 sidecar，MCP 侧协议与客户端发现机制不变——这是本模块最大的架构风险点，D3 专项设计） |

## 5. 默认假设裁决（待复核）

| # | 裁决 | 理由 |
|---|------|------|
| R-C1 | 新模块 **client-winui**（Windows 客户端壳层）；device-console 的业务架构（L2/L3/L4）不复制、不改动——client-winui 的 PRD/契约引用既有 L4 与核心能力 | 业务架构单一事实源；WinUI3 只是第二承载 |
| R-C2 | sidecar 复用 Node 核心 + hub 协议；**hub 服务端从 Electron 主进程迁入 sidecar**（Electron 试点期继续运行自己的 hub，二者端口/发现文件隔离或并存的细节在 D3 裁决） | 用户选择 sidecar；hub 协议与 MCP 双投递（P-05）已验证 |
| R-C3 | ~~试点四项~~ → **全面重写（v1.1）**：device-console 的全部业务功能等价物 + sidecar + 打包，分批实施（批次框架见 PRD §10） | 2026-12-10 用户指示「放弃 Electron，全面改用 WinUI3」 |
| R-C4 | v1 目标平台 = Windows 10 1809+ / Windows 11（Windows App SDK）；macOS / Linux 登记待跟进 | 用户原文 |
| R-C5 | 新项目栈 **winui3**（profiles/winui3/：yaml + rules + specs + 编排 agent），链内直选模式（与 electron-vue3 同款，不动引擎仓） | 引擎随发栈没有 .NET 栈；electron-vue3 的先例 |
| R-C6 | 技术选型备选（Tauri、Avalonia、.NET MAUI）在 ADR-020 的「考虑过但不选」栏记录理由；WinUI3 为已定方向 | 用户原文指定 |
| R-C7 | ~~并存不冻结~~ → **Electron 等价后退役**（v1.1）：WinUI3 通过全量等价验收（PRD §8）后，Electron 客户端从仓移除（git 保留）、栈 electron-vue3 同步 forget | 2026-12-10 用户指示 |
| R-C9 | 分批实施框架（v1.1）：批次 ①设备与系统属性（列表 / 跟踪 / 截图 / 属性 / 设置）→ 批次 ②控制台（终端 / 日志 / 应用 / 配对向导）→ 批次 ③文件 / 活动流水 / MCP 接入；每批结束可用并真机点验 | 全面重写以周计，分批降风险 |
| R-C8 | 交互规格独立成 PageSpec（client-winui 自己的 D4）；**行为基准 = device-console PageSpec v1.8**（同功能同交互，本文只记 WinUI3 特有差异与映射，v1.1） | 栈不同；同功能不应有两份交互口径 |

## 6. 非功能与风险

- **N1 量级**：sidecar 宿主 < 300 行 Node；WinUI3 试点四视图 + 通道客户端（C#）预估 2–4 千行。
- **N2 风险（本模块最大的两个）**：① **hub 服务端迁移**——MCP 侧经发现文件（hub.json）找客户端通道，宿主换人后发现文件的写入方、端口冲突、Electron 并存时的行为都要在 D3 定死；② **WinUI3 打包**——自包含 exe 需要带 Node 运行时 + core/mcp-server 的 dist，体积与启动路径要实测。
- **N3**：WinUI3 客户端不持久化设备状态（P-03 同款）；配对凭据不落盘（P-11 同款，试点不涉及配对）。
- **D-14 / 系统属性等核心侧成果全部自动继承**（label / group 由核心标注，客户端只是消费）。

## 7. 影响面预估（v1.1 修订）

| 层 | 变更 |
|----|------|
| 项目栈 | 新建 `profiles/winui3/`（yaml + rules + specs + 编排 agent）；profile.yaml depends + ACTIVE_STACKS + 重新挂载 |
| 设计文档 | BA/AA/FL v1.5 增量（客户端壳层承载 + sidecar 部署视图，不新增 L2/L3/L4）；ADR-020；新模块四份文档（prd-client-winui、api-client-winui、PageSpec）；INDEX 新 module 条目 |
| 共享核心 | **零改动** |
| MCP 服务 | hub 服务端宿主迁移的设计（D3）；服务端代码本身在 device-console 侧的改动待实现阶段 |
| Electron 客户端 | 试点期并存；全量等价验收后从仓移除（R-C7 v1.1），栈 electron-vue3 同步 forget |
