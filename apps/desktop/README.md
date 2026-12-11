# apps/desktop — Electron 客户端（已退役）

> ⚠️ **本目录自 2026-12-11 起（v0.2.0，ADR-021）已退役冻结**：Windows 桌面端由 [`apps/winui`](../winui/README.md)（WinUI3 + Node sidecar）承载。
> 经 41 项功能逐项等价对照（41/41）后退役；**代码保留作历史参照，不再接受任何改动**。
> 退役评估与对照记录见 [`profiles/adbdeck/workspace/05-reports/electron-retirement-2026-12-11.md`](../../profiles/adbdeck/workspace/05-reports/electron-retirement-2026-12-11.md)。

以下为退役前的原始说明（仅供考古）：

---

Electron 45 + Vue 3.5 + Ant Design Vue 4（electron-vite）：10 个视图、IPC 契约层、loopback 通道服务端、MCP 注册器。构建与测试脚本保留（`npm run build:desktop` / `npm run test:desktop`），供冻结代码单独验证使用。
