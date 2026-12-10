# WinUI3 Windows 客户端工程栈 — Gate 2 规则集

> 栈级验证规则（项目栈，链内直选；Gate 2 由 validation skill 按「引擎机制 ⊕ 栈规则 ⊕ 业务规则」分层组装执行）。
> 槽位约定：`{stack.frontend_root}`=WinUI3 客户端代码根（env `WINUI_ROOT`）；`{profile}`=业务产品名。
> 级别：CRITICAL=阻断（FAIL）；WARNING=建议。产品级不变量见业务规则 `product-rules.md`；通道协议事实源 = device-console-ipc 契约 §4.4.4。

## CRITICAL

| # | 规则 | 判定方法 |
|---|------|---------|
| WC-01 | **单一核心**：客户端与 sidecar 之外不得出现 adb 调用的第二实现；一切设备能力只经共享核心（`packages/core`，sidecar 内 Node 加载） | grep 客户端 C# 与 sidecar JS：`adb` 命令构造只出现在 sidecar（经 core） |
| WC-02 | **sidecar 唯一宿主**：hub 服务端只跑在 sidecar；WinUI3 进程不监听端口、不 spawn adb、不 spawn node（sidecar 之外） | review 启动路径；grep 客户端 `Process.Start` 仅 sidecar 一处 |
| WC-03 | **通道安全**：hub 只绑 127.0.0.1；token 随机生成并校验，校验失败断开；发现文件（端口/token）只写用户目录 | review sidecar hub-server；存在「错误 token 被拒」测试 |
| WC-04 | **测试隔离**：xUnit 测试不起真窗口、不连真机、不写真实用户目录；hub 通道经 fake/内存实现 | review 测试夹具 |
| WC-05 | **打包纪律**：Node 运行时 + core/mcp dist 随包分发（自包含）；publish 产物不入库；sidecar 启动路径随包解析（不依赖开发机路径） | review 打包工程与 `git status` |
| WC-06 | **错误码与文案同源**：hub 通道返回的稳定错误码原样透传；用户可见文案与 Electron 客户端同语义（同一字典口径），不私自改写 | 对照 device-console 契约错误码与文案 |

## WARNING

| # | 规则 | 判定方法 |
|---|------|---------|
| WV-01 | MVVM：视图与逻辑分离（CommunityToolkit.Mvvm）；code-behind 只做接线；ViewModel 可单测 | review Views/ViewModels |
| WV-02 | 主题：暗色优先，颜色/字号走资源字典（ThemeDictionaries），不写死 | review 资源字典 |
| WV-03 | 长操作可取消：截图等长耗时操作接 CancellationToken，UI 可中断 | review 截图链路 |
| WV-04 | 提交约定：中文 Conventional Commits（`feat(winui): …`），一次提交一个完整关注点 | review 提交历史 |
| WV-05 | sidecar 日志走 stderr / 文件，不混入通道帧 | review sidecar 日志路径 |

## 构建/测试命令（{stack.build_cmd}）

```
dotnet build apps/winui && dotnet test apps/winui    # 仓根执行
```
