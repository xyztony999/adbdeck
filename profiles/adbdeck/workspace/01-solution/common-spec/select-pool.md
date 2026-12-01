# 选择服务池

> 前端选择器 / 下拉项的数据源清单。标识规则：`<域>.<对象>`；路径为数据来源（IPC 通道或枚举池）；返回结构列出渲染所需最小字段。

| 标识 | 路径（数据来源） | 所属域 | 返回结构 |
|------|----------------|--------|---------|
| device.select | ipc:devices.list → 当前在线设备 | 设备管理 | `{ serial, label, state, transport, model }` |
| device.saved | 客户端设置：已保存的无线连接档案 | 设备管理 | `{ id, alias, host, port, connectionMode, lastConnectedAt }` |
| app.select | ipc:apps.list（按 serial） | 应用管理 | `{ package, name, versionName, system }` |
| file.browse | ipc:files.list（按 serial + path） | 文件管理 | `{ name, path, isDir, size, mtime }` |
| log.level | 枚举池 `log_level` | 终端与日志 | `{ code, label }` |
| ai_tool.select | 枚举池 `ai_tool` | MCP 接入 | `{ code, label, registrationStatus }` |
| connection_mode.select | 枚举池 `connection_mode` | 设备管理 | `{ code, label }` |
| local.path | Electron 原生目录/文件选择对话框 | 通用 | `{ canceled, path }` |
