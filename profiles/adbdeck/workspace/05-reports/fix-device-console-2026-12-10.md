# /fix 修复报告 — device-console（2026-12-10）

**模块**：device-console（domain: core）
**问题来源**：用户真机测试反馈（两台设备同时在线：vivo V2339A @ 192.168.20.14:39201 + 小米 M2102J2SC @ 192.168.20.22:37051）
**执行方式**：会话轨（/fix，一道选择题确认计划后连续执行）
**关联文档**：MCP 契约 v1.7、PRD v1.4、INDEX note

## 问题 1：设备列表出现 `0036192.168.20.14:39201`（帧头残留进序列号）

**问题陈述**：设备侧栏出现两条序列号带 4 位十六进制前缀的脏条目（`0036…`、`0037…`），同一台设备另有干净条目。期望：序列号始终是 adb 的真实序列号。

**根因**：`adb track-devices` 的协议是**每帧 = 当前完整设备列表**（经典 `serial\tstate` 格式，每行一台，设备 ≥ 2 时负载跨多行），帧长 = 整个负载的字节数。v1.2 修 F-7 时只有一台设备，「一行 = 一条消息」的解析恰好成立；两台设备后帧长（0x36 = 54 字节 = 两行设备行 + 各自换行）与首行对不上，解析器把整行按原样交给行处理，帧头 4 个十六进制字符残留进序列号。`0036` / `0037` 正是两次更新时设备列表的总字节数（第二台转 offline 时 +1）。与 v1.2 的 F-7 修复不冲突——那是单设备帧下的正确修复，这次补上多行负载的情形。

**修复**：`packages/core/src/devices.ts` 以有状态的 `TrackerFramer` 取代 `unframeTrackerLine`（按帧长把跨行负载拼回完整帧再逐行交付；每行按「内容 + 1 个被切行器吃掉的换行」计数）。帧式与经典格式（无帧头，个别 adb 变体直接打印设备列表）无法从单行区分——经典格式的 USB 序列号可能恰好是 4 位十六进制——所以进程启动后先探测：攒住原始行，凑齐任意一帧（含空帧）即确认帧式；trackSettle 毫秒仍没凑齐任何帧 → 经典格式逐行处理（既有回退行为保持，含「只有 serial 的行」的移除语义）。探测期有输出就推迟回退判定。接口签名不变。

## 问题 2：截图偶报「截图数据无效：▒PNG IHDR…」（消息带二进制乱码）

**问题陈述**：截图偶发失败，报错文案把 PNG 的二进制字节当文本展示。期望：报错说清原因与下一步，不出现乱码。

**根因**：两个因素叠加。① 截图输出确实不完整——`exec-out screencap -p` 偶发被截断（没有 PNG 结束块），v1.2 修 F-10 时特意加了校验拒收半张图，这个判定是对的；② 桌面端的报错文案把 `details.raw`（原始输出前 200 字节）直接拼进消息，输出是 PNG 时就是一串乱码。

**修复**：① 核心 `rawPrefix` 只保留可读文本——原始输出以 PNG 签名开头（含被截断的截图）时不附带（诊断信息已在错误消息里：字节数、退出码、是否被截断），设备返回错误文本时保留可读部分；② 桌面端 `SCR_CAPTURE_INVALID` 文案改用核心的诊断消息（如「截图输出不完整（59831 字节，没有 PNG 结束块）」）+ 重试提示，不再拼接 `details.raw`。

## 问题 3：应用名与包名相同（非缺陷，v1 设计）

PRD D2-9 与 MCP 契约 4.1 明文：应用显示名需 aapt 解析 APK，**v1 不做，name 取包名（待复核）**。Android 没有不解析 APK 资源就能拿到显示名的命令。用户选择现在就做 → 超出 /fix 范围（核心新能力 + 契约 / PRD / 界面多处变更），转 /pipeline 增量立项（见交付说明）。

## 改了什么

| 文件 | 改动 |
|------|------|
| `packages/core/src/devices.ts` | `unframeTrackerLine` → `TrackerFramer`（跨行拼帧 + 探测 / 经典格式回退）；track 的 onLine 与 settle 接入 |
| `packages/core/src/index.ts` | 导出改名 `TrackerFramer` |
| `packages/core/src/screen.ts` | `rawPrefix` 只保留可读文本（PNG 不附带） |
| `apps/desktop/src/renderer/src/locales/zh-CN.ts` | `SCR_CAPTURE_INVALID` 文案改用核心消息 + 重试提示 |
| `packages/core/test/devices.test.ts` | 帧解析单测重写（6 条：单行帧、两台设备跨两行、空帧粘帧、空帧确认帧式、经典格式回退、十六进制序列号）+ 2 条集成复现测试（两台设备 added、断开 removed） |
| `packages/core/test/screen.test.ts` | `rawPrefix` 新增 3 条用例（PNG 不附带、截断 PNG、非 PNG 二进制清洗） |
| `apps/desktop/src/renderer/src/components/basics.spec.ts` | `SCR_CAPTURE_INVALID` 文案用例 |
| `profiles/adbdeck/workspace/02-detailed/api/device-console-mcp.md` | v1.7：3.4.2 / 4.4.2 的 details.raw 说明；`core.devices.track` 实现要点 ①（帧语义 + 探测回写）；6.1 变更记录 |
| `profiles/adbdeck/workspace/02-detailed/prd/prd-device-console.md` | v1.4：4.1.4 处理节按帧解析；更新记录 |
| `profiles/adbdeck/workspace/INDEX.md` | pipeline note 追加 /fix 记录 |

## 验证了什么

1. **编译**：仓根 `npm run build`、`npm run typecheck` 退出码 0。
2. **受影响的测试**：仓根 `npm test` 44 个文件 / 620 条全部通过（修复前 615 条，净增 5 条）。
3. **真实路径（关键验证）**：真机两台设备同时在线，把真实 `adb track-devices` 的输出喂给构建出的 `TrackerFramer`（`framer-real-smoke.cjs`，仓库外）——首帧即 `0036` + 两行设备行（与用户截图相同的字节），跨行负载拼回，两台设备序列号干净，**0 条帧头残留**。
4. **范围内规则扫描**：MC-01 / MC-02 / MC-06、EC-01 对改动范围的 grep 全部 0 命中；`gate2-check3.mjs` 契约对齐不变（工具 23 / IPC 48 + 8）。

## 没验证什么

- **全量规则扫描与覆盖率没跑**（/fix 轻量口径）；要升级用 /validate。
- 真实 **Electron 窗口**下的设备侧栏与截图报错弹窗没有人工点验（客户端已用修复后的构建重启，待用户实机看）。
- 截图「输出被截断」本身未复现（偶发，无法按需触发）；修的是报错路径的文案与 details.raw。
- 真实 `adb track-devices` 的**断开**时刻（`0037` offline 帧）没有在真实流里触发——集成测试覆盖了同一字节序列，真实断开留待用户正常使用时观察。

## 待跟进

- **应用显示名**：转 /pipeline 增量（D0 待定：按需单个 / 全量列表 / 只做 MCP 工具，以及拉取解析的实现取舍）。
- 客户端已重启（旧进程里没有这两处修复）；重启后需重新「设为当前设备」。
- 既有挂账不变：厂商属性键未在对应真机验证、MCP device_get_props 只带中文名的取舍待复核等（见 Gate 2 报告 §6）。
