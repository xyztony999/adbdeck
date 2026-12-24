# apps/winui — adbdeck Windows 客户端（WinUI3）

桌面客户端的唯一承载（[ADR-021](../../profiles/adbdeck/workspace/knowledge/design-decisions/index.md)：Electron 已退役）。

```
WinClient/   WinUI3 前端（Windows App SDK 1.6 / .NET 8，MVVM：Views / ViewModels / Services / Controls / Themes）
sidecar/     Node sidecar：核心宿主（hub ws 服务端 + config-store + paired-devices + MCP 注册器 + 发现注册表），
             客户端启动时拉起、stdin 管道监视、hub-winui.json 发现文件
WinClient.Tests/   xUnit 单测（202）：不启动窗口、不连设备
```

## 前置

- .NET 8 SDK（构建）+ .NET 8 桌面运行时（运行）
- Windows App SDK 1.6 运行时（`Microsoft.WindowsAppRuntime.1.6`；缺了启动会弹官方安装提示）
- Node.js ≥ 22（sidecar 进程；依赖用 pnpm 12 安装，版本由仓根 `package.json` 的 `packageManager` 钉住）
- adb（platform-tools；路径可在客户端设置里配置）

## 构建 / 测试 / 发布

```bash
# node 侧先构建（sidecar 运行与 csproj 打包复制都依赖 packages/core/dist）
pnpm install --frozen-lockfile
pnpm run build:server

# 客户端
dotnet build apps/winui/WinClient/WinClient.csproj -p:Platform=x64
dotnet test apps/winui/WinClient.Tests/WinClient.Tests.csproj -p:Platform=x64
node --test --test-concurrency=1 apps/winui/sidecar/test/*.test.mjs

# 发布（框架依赖，约 39 MB）
dotnet publish apps/winui/WinClient -c Release -r win-x64 --self-contained false -o apps/winui/publish
```

> **注意**：`dotnet test` 前机器上要有 Windows App SDK 1.6 运行时——框架依赖下测试宿主加载 WinUI 程序集要过 Bootstrapper 找 DDLM，缺运行时会挂起（CI 里从 NuGet 缓存 `Add-AppxPackage` 解决，见 `.github/workflows/ci.yml`）。

## Debug 自审口（仅 Debug 构建）

| 环境变量 | 作用 |
|----------|------|
| `ADBDECK_DEBUG_PAGE=<路由>` | 启动直达页面：devices / device-detail / console / apps / files / terminal / logs / activity / mcp / settings / pairing |
| `ADBDECK_DEBUG_SELECT=1` | 列表出现第一台设备时自动设为当前设备 |
| `ADBDECK_DEBUG_RANGE=1` | 活动流水预置时间范围 |
| `ADBDECK_DEBUG_NOTICE=once\|loop\|offthread\|closeopen:<毫秒>` + `ADBDECK_DEBUG_NOTICE_TONE=…` | 模拟轻提示（含到期重开竞态） |
| `ADBDECK_TRACE=<文件>` | 各页请求发起 / 返回 / 耗时 / 异常诊断日志 |

交互与行为规范见 [PageSpec](../../profiles/adbdeck/workspace/02-detailed/interaction/developer/client-winui/client-winui.md)；平台坑登记在 PageSpec 更新记录的（注）行。
