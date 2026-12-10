# WinUI3 客户端栈规约（skills/winui3-specs）

> 槽位：`{stack.frontend_root}`=WinUI3 客户端代码根（env `WINUI_ROOT`）。
> 本规约是 D3 通道消费契约与 D4 PageSpec 的落地约定；业务事实源永远是 device-console 的契约文档。

## 1. 工程结构（{stack.frontend_root}）

```
apps/winui/
  WinClient/                 # WinUI3 应用工程（打包工程同目录：Windows App SDK 自包含）
    App.xaml / App.xaml.cs   # 应用入口：DI 容器、主题字典
    Views/                   # XAML 页面（每页一个 View + 一个 ViewModel）
    ViewModels/              # CommunityToolkit.Mvvm（ObservableObject / RelayCommand）
    Services/                # SidecarClient（hub 通道客户端）、SidecarHost（子进程管理）、Settings
    Models/                  # 通道载荷的 C# 镜像（Device / DeviceDetail / AppLabel …与契约字段一一对应）
  WinClient.Tests/           # xUnit：ViewModel / Services 单测（fake 通道）
```

## 2. sidecar 通道客户端（Services/SidecarClient）

- 协议 = device-console-ipc 契约 §4.4.4 的通道帧（`{ v: 1, type, sentAt, … }` 信封 + 请求 / 事件帧），实现参照 `packages/mcp-server/src/hub/client.ts` 的帧语义（连接、token 校验、断线重连、发现文件）。
- 连接信息来自发现文件（用户目录 hub.json：端口 + token）——sidecar 启动时写入。
- 请求 = 发送请求帧等待响应帧（`{ ok, data | error }` 信封）；事件 = 订阅广播帧（`event.devices` 等）。
- 断线重连：发现文件更新（sidecar 重启换端口 / token）后重连；连接失败静默重试，不阻塞 UI。

## 3. sidecar 宿主（Node）

- 入口：`{stack.frontend_root}/sidecar/sidecar.js`（Node ≥ 22）：加载共享核心（`packages/core` 构建产物），运行 hub 服务端（127.0.0.1 + 随机 token，从 Electron 主进程 `hub-server.ts` 迁移），把通道请求转给核心能力。
- 客户端启动时以子进程拉起 sidecar（Node 运行时随包分发，路径随包解析）；进程退出时 sidecar 随之退出。
- 通道清单（试点）：`devices.list`、`devices.detail`、`screen.capture`、`settings.get` + 广播 `event.devices`（详见 api-client-winui 契约）。

## 4. MVVM 与导航

- 每页 = View（XAML）+ ViewModel（[ObservableProperty] / [RelayCommand]）；页面间经框架导航（Frame.Navigate），侧栏与 device-console 的信息架构一致（试点四项）。
- 错误呈现：通道错误码透传到 ViewModel，文案口径与 Electron 客户端一致（契约错误码 + 建议列）。

## 5. 打包

- Windows App SDK 自包含（不依赖商店 / 预装框架）；Node 运行时与 `packages/core/dist`、`packages/mcp-server/dist`（sidecar 依赖）随包复制；发布产物 `publish/` 不入库。
