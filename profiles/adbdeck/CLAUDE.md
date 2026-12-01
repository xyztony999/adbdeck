# adbdeck — 知识注入

ADB 可视化客户端 + 配套 MCP 服务：把「联动 adb 调试安卓真机」从命令行搬进可视化桌面客户端，并让 ZCode / Cursor / Codex 这类 AI 编码工具经 MCP 直接调动真机。

## 一句话业务认知

- **共享核心**：全部 adb 能力只有一份实现（`packages/core`）；桌面客户端与 MCP 服务都是它的调用方，MCP 服务不依赖客户端也能用（ADR-001）
- **adb 是事实源**：设备在线/离线/授权状态以 adb 实时查询为准，工具不做"记住上次状态"的事实缓存（ADR-003）
- **双投递**：经 MCP 触发的截图既返回给 AI 代理，也在客户端在线时显示在客户端；命令流水同理（ADR-005）
- 完整对象模型 / 决策 / 外部数据源见知识库：business-concepts / design-decisions / service-pool / architecture-choices

## 关键文件

| 内容 | 位置 |
|------|------|
| 共享核心 | `packages/core/src/` |
| MCP 服务（bin `adbdeck-mcp`） | `packages/mcp-server/src/` |
| 桌面客户端 | `apps/desktop/src/` |
| 产品不变量 | `rules/product-rules.md` |
| 模块状态 | `workspace/INDEX.md` |
