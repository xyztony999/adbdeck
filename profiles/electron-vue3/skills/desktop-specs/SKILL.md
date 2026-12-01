---
name: desktop-specs
description: Electron + Vue3 + AntD 桌面端工程栈规格 — D4 交互设计与 F1-F4 前端实现的栈级规约：IPC 契约、视图结构、组件规范、主题/打包。设计或改桌面端页面、IPC 通道、主进程行为前加载。
---

# Electron + Vue3 + AntD 桌面端工程栈规格

> **Profile 绑定（第 0 步）**：读 ACTIVE_PROFILE / ACTIVE_STACKS 与 manifest；`{stack.frontend_root}` ← env `FRONTEND_ROOT`（相对仓根）；`{slots.*}` / `{kb.*}` / `{ws.*}` ← 业务 manifest。

## 1. 栈事实表

| 项 | 值 | 说明 |
|----|----|------|
| 运行时 | Electron 45（主进程 CommonJS） | `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true` |
| 渲染层 | Vue 3.5 + ant-design-vue 4.2 + @ant-design/icons-vue 7 + Pinia 3 + Vue Router 4 | Vite 7 构建 |
| 构建 | electron-vite 5（main / preload / renderer 三段） | 产物 `out/`（不入库） |
| 语言 | TypeScript 5.9 `strict`；`.vue` 经 vue-tsc 检查 | 主进程 `tsconfig.node.json`、渲染层 `tsconfig.web.json` |
| 测试 | vitest 4：`desktop`（主进程/preload 逻辑，node 环境）+ `desktop-ui`（组件，happy-dom） | 不起真实窗口、不连真实设备 |
| 打包 | electron-builder 26，Windows NSIS x64 | `npm run dist:win` |
| 代码根 | `{stack.frontend_root}`（env `FRONTEND_ROOT`） | — |

## 2. 结构规约

| 分区 | 职责与约束 |
|------|-----------|
| `src/main/index.ts` | 窗口生命周期、IPC 注册入口、应用级服务启动 |
| `src/main/ipc/` | IPC 通道 handler：`ipcMain.handle`，统一返回 `{ok, data\|error}`；只做「解析载荷 → 调核心 → 归一错误」 |
| `src/main/services/` | 主进程常驻服务：本地同步通道服务端（loopback + token）、活动事件总线、设置持久化 |
| `src/preload/index.ts` | contextBridge 唯一桥：全部 `ipcRenderer.invoke` 包装 + 事件订阅（`on`/`off`） |
| `src/renderer/src/api/` | IPC 访问统一层：组件不得直写 `window.<bridge>` |
| `src/renderer/src/views/` | 业务视图（一屏一视图） |
| `src/renderer/src/components/` | 复用组件（AntD 组装） |
| `src/renderer/src/stores/` | Pinia 状态：只存界面态与派生数据，不复制事实源 |
| `src/renderer/src/router/` | Vue Router 路由表 + 布局 |
| `test/` | 主进程/preload 逻辑测试；`src/renderer/**/*.spec.ts` 为组件测试 |

## 3. IPC 契约模板（新增通道登记进 {ws.api} 文档）

```markdown
## ipc:<channel>
- 用途：（一句话；引用 {kb.business-concepts} 对象）
- 方向：renderer → main（invoke）| main → renderer（事件广播）
- 请求载荷：| 字段 | 类型 | 必填 | 说明 |
- 响应：{ok: true, data: <结构>} | {ok: false, error: {code, message}}
- 副作用：调用的核心能力；是否广播事件（活动流水 / 设备状态变化）
```

## 4. 主题与交互规约

- **暗色优先**：开发工具型界面，默认深色主题；antd `theme.algorithm` 暗色算法 + CSS 变量，不自造第二套主题开关。
- **文案**：用户可见文案中文、直白、结果导向（引擎 ER-04）；禁 emoji 堆叠、空洞夸赞、系统腔。
- **反馈**：长耗时操作（安装、文件传输、连接）必须有进行中状态与结果提示；错误提示说清「发生了什么 + 下一步」。
- **实时数据**：设备列表、日志流、活动流水经主进程事件广播驱动，渲染层订阅而非轮询。

## 5. 打包

| 场景 | 命令 | 产物 |
|------|------|------|
| 开发 | `npm run dev` | electron-vite dev（HMR） |
| Windows 安装包 | `npm run dist:win` | NSIS x64 → `release/` |

## 6. 验证

Gate 2 按本栈规则集（`{stack.validation.rules}`）执行；`{stack.build_cmd}`：`npm run build:desktop && npm run test:desktop`（仓根执行）。
