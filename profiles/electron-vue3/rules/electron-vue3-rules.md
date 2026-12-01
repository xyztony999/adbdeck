# Electron + Vue3 + AntD 桌面端工程栈 — Gate 2 规则集

> 栈级验证规则（随栈分发；Gate 2 由 validation skill 分层组装执行）。
> 槽位约定：`{stack.frontend_root}`=桌面端代码根（env `FRONTEND_ROOT`）；`{profile}`=业务产品名；`{ws.api}`=IPC 契约文档目录。
> 级别：CRITICAL=阻断（FAIL）；WARNING=建议。产品级不变量见业务规则 `product-rules.md`；后端侧规则见后端栈规则集，本表只给桌面侧判定方法。

## CRITICAL

| # | 规则 | 判定方法 |
|---|------|---------|
| EC-01 | **安全基线**：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；主进程↔渲染层唯一通道 = preload 的 contextBridge 桥 | review 主窗口 `webPreferences`；`grep -rn "require(\|process\.\|node:" {stack.frontend_root}/src/renderer/src` 命中数 = 0（`env.d.ts` 类型声明除外） |
| EC-02 | **IPC 契约统一**：全部通道走 `ipcMain.handle` + `ipcRenderer.invoke`，返回 `{ok, data\|error}`；两端签名与 `{ws.api}` 契约一致 | grep 新增通道两端（`src/main/ipc/` ↔ `src/renderer/src/api/`）；对照契约清单逐条核对 |
| EC-03 | **单一核心**：主进程不直接 spawn 外部命令行；能力调用只经共享核心包 | `grep -rn "spawn\|execFile\|exec(" {stack.frontend_root}/src/main` 命中数 = 0 |
| EC-04 | **本地通道安全**：同步通道服务端只绑定 `127.0.0.1`；token 随机生成并校验；校验失败断开 | review `src/main/services/` 通道服务端实现；存在「错误 token 被拒绝」的测试用例 |
| EC-05 | **测试隔离**：测试不起真实窗口、不连接真实设备、不写真实用户目录 | review `test/` 与 `*.spec.ts` 夹具 |
| EC-06 | **活动流水可见**：MCP 来源的截图与命令在客户端「活动流水」中可见（界面侧事实源 = 主进程事件总线） | review 流水视图订阅链路：hub 事件 → 主进程广播 → 渲染层 store |

## WARNING

| # | 规则 | 判定方法 |
|---|------|---------|
| EW-01 | 暗色主题优先：antd 暗色算法 + CSS 变量；新增视图接入同一套主题机制 | review 新视图样式来源 |
| EW-02 | 组件规范：优先 ant-design-vue 4.x 组件与 `@ant-design/icons-vue` 图标；不引入第二套 UI 库（例外须 ADR） | grep 新依赖 |
| EW-03 | 文案自然（引擎 ER-04 的桌面侧落地）：用户可见文案中文、直白、结果导向；无 emoji 堆叠 / 空洞夸赞 / 系统腔 | review 新增视图的提示、按钮、空状态文案 |
| EW-04 | 产物纪律：`out/`、`release/` 不入库；渲染层改动必须经 `electron-vite build` 验证可构建 | `git status` 无产物文件 |
| EW-05 | 视图结构：业务页面落 `src/renderer/src/views/*.vue`，IPC 访问统一经 `src/renderer/src/api/`，不在组件内直写 `window.<bridge>` | grep 视图文件 |
| EW-06 | 提交约定：中文 Conventional Commits（`feat(desktop): …`），一次提交一个完整关注点 | review 提交历史 |

## 构建/测试命令（{stack.build_cmd}）

```
npm run build:desktop && npm run test:desktop    # 仓根执行
npm run typecheck -w {profile}-desktop           # vue-tsc 渲染层类型检查
```
