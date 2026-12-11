// ViewModel 状态机测试（WC-04）：选中设备 / 列表增改移 / 过滤 / 截图三态 / 设置读取。
// 依赖 FakeSidecarClient（内存假通道），InlineDispatcher 直通（不起真窗口）。

using System.Text.Json;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Xunit;

namespace Adbdeck.WinClient.Tests;

/// <summary>假通道：脚本化响应与事件（内存实现）。</summary>
internal sealed class FakeSidecarClient : ISidecarClient
{
    public bool IsConnected { get; set; }

    public event Action? Connected;

    public event Action? Disconnected;

    public IObservable<DeviceChangeEvent> DeviceEvents => _deviceEvents;

    public IObservable<CommandEvent> CommandEvents => _commandEvents;

    public IObservable<LogcatEventPayload> LogcatEvents => _logcatEvents;

    public IObservable<PairingEvent> PairingEvents => _pairingEvents;

    public IObservable<FileTransfer> TransferEvents => _transferEvents;

    public IObservable<ActivityEvent> ActivityEvents => _activityEvents;

    public IObservable<HubStatus> HubEvents => _hubEvents;

    public IObservable<AdbEnv> EnvEvents => _envEvents;

    public int ListDevicesCalls { get; private set; }

    public List<(string Channel, object? Payload)> Requests { get; } = [];

    /// <summary>channel → data JSON（null = 抛 NotConnected）。</summary>
    public Dictionary<string, string?> Replies { get; } = [];

    /// <summary>channel → 抛出的 SidecarException（优先于 Replies）。</summary>
    public Dictionary<string, SidecarException> Errors { get; } = [];

    /// <summary>挂起的通道（长驻调用模拟：请求永不返回，UntilCancelar fire；wireless.discover 等待态测试用）。</summary>
    public HashSet<string> Pending { get; } = [];

    /// <summary>暂存的通道（请求返回未完成任务，测试经 CompleteDeferred 定点放行；队列上限 / 竞态类测试用）。</summary>
    public HashSet<string> Deferred { get; } = [];

    private readonly List<(object Tcs, Action<string> Complete, string Channel)> _deferredParked = [];

    /// <summary>当前暂存中的请求数。</summary>
    public int DeferredParkedCount => _deferredParked.Count;

    /// <summary>放行某通道全部暂存请求（json 为它们的响应体）。</summary>
    public void CompleteDeferred(string channel, string json)
    {
        for (var i = _deferredParked.Count - 1; i >= 0; i--)
        {
            var (tcs, complete, ch) = _deferredParked[i];
            if (ch != channel)
            {
                continue;
            }

            _deferredParked.RemoveAt(i);
            complete(json);
        }
    }

    private static readonly System.Text.Json.JsonSerializerOptions ReplyOptions = new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private readonly TestEventStream<DeviceChangeEvent> _deviceEvents = new();
    private readonly TestEventStream<CommandEvent> _commandEvents = new();
    private readonly TestEventStream<LogcatEventPayload> _logcatEvents = new();
    private readonly TestEventStream<PairingEvent> _pairingEvents = new();
    private readonly TestEventStream<FileTransfer> _transferEvents = new();
    private readonly TestEventStream<ActivityEvent> _activityEvents = new();
    private readonly TestEventStream<HubStatus> _hubEvents = new();
    private readonly TestEventStream<AdbEnv> _envEvents = new();

    public Task<T> RequestAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null)
    {
        Requests.Add((channel, payload));
        if (Errors.TryGetValue(channel, out var error))
        {
            throw error;
        }

        if (Pending.Contains(channel))
        {
            // 长驻调用：不完成，但尊重 CancellationToken（真实 SidecarClient 语义——二维码等待改名 / 取消测试依赖）
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            if (cancellationToken.CanBeCanceled)
            {
                cancellationToken.Register(() => tcs.TrySetCanceled(cancellationToken));
            }

            return tcs.Task;
        }

        if (Deferred.Contains(channel))
        {
            // 暂存调用：返回未完成任务，CompleteDeferred(channel, json) 定点放行
            var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
            Action<string> complete = jsonReply => ((TaskCompletionSource<T>)tcs).SetResult(JsonSerializer.Deserialize<T>(jsonReply, ReplyOptions)!);
            _deferredParked.Add((tcs, complete, channel));
            return tcs.Task;
        }

        if (Replies.TryGetValue(channel, out var json))
        {
            var data = json is null
                ? default
                : JsonSerializer.Deserialize<T>(json, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true });
            return Task.FromResult(data!);
        }

        throw new SidecarException(SidecarException.FailureKind.NotConnected, "通道未连接");
    }

    public async Task<(T? Data, SidecarError? Warning)> RequestWithWarningAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null)
    {
        var data = await RequestAsync<T>(channel, payload, cancellationToken, timeout).ConfigureAwait(false);
        // 脚本化 warning：Replies 键为 "channel#warning" 时携带 warning 信封（data 照常来自 Replies[channel]）
        if (Replies.TryGetValue(channel + "#warning", out var warningJson) && warningJson is not null)
        {
            var warning = JsonSerializer.Deserialize<SidecarError>(warningJson, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true });
            return (data, warning);
        }

        return (data, null);
    }

    public Task<List<Device>> ListDevicesAsync(CancellationToken cancellationToken = default)
    {
        ListDevicesCalls++;
        return RequestAsync<List<Device>>("devices.list", null, cancellationToken);
    }

    public void Start()
    {
    }

    public Task StopAsync() => Task.CompletedTask;

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    // 测试触发器
    public void FireConnected()
    {
        IsConnected = true;
        Connected?.Invoke();
    }

    public void FireDisconnected() => Disconnected?.Invoke();

    public void FireDeviceEvent(DeviceChangeEvent change) => _deviceEvents.Publish(change);

    public void FireCommandEvent(CommandEvent e) => _commandEvents.Publish(e);

    public void FireLogcatEvent(LogcatEventPayload e) => _logcatEvents.Publish(e);

    public void FirePairingEvent(PairingEvent e) => _pairingEvents.Publish(e);

    public void FireTransferEvent(FileTransfer t) => _transferEvents.Publish(t);

    public void FireActivityEvent(ActivityEvent e) => _activityEvents.Publish(e);

    public void FireHubEvent(HubStatus h) => _hubEvents.Publish(h);

    public void FireEnvEvent(AdbEnv e) => _envEvents.Publish(e);
}

/// <summary>测试用事件流（IObservable 最小实现；批次②起共用）。</summary>
internal sealed class TestEventStream<T> : IObservable<T>
{
    private readonly List<IObserver<T>> _observers = [];

    public void Publish(T value)
    {
        foreach (var observer in _observers.ToArray())
        {
            observer.OnNext(value);
        }
    }

    public IDisposable Subscribe(IObserver<T> observer)
    {
        _observers.Add(observer);
        return new Unsubscriber(_observers, observer);
    }

    private sealed class Unsubscriber(List<IObserver<T>> observers, IObserver<T> observer) : IDisposable
    {
        public void Dispose() => observers.Remove(observer);
    }
}

public class DeviceListViewModelTests
{
    private static Device Device(string serial, string state = "device", string transport = "usb", string model = "Mi 13") => new()
    {
        Serial = serial,
        State = state,
        Transport = transport,
        ConnectionMode = transport == "usb" ? "usb" : "wireless_tcpip",
        Model = model,
        Product = serial,
    };

    [Fact]
    public async Task Activate_InitialPull_LoadsDevicesSorted()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["devices.list"] = """[{"serial":"c","state":"device","transport":"usb","connectionMode":"usb","model":"C","product":"c"},{"serial":"a","state":"device","transport":"usb","connectionMode":"usb","model":"A","product":"a"}]""",
            },
        };
        var vm = new DeviceListViewModel(client, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.Equal(["a", "c"], vm.Devices.Select(d => d.Serial));
        Assert.False(vm.IsEmpty);
    }

    [Fact]
    public void DeviceEvents_AddChangedRemoved_MaintainsList()
    {
        var client = new FakeSidecarClient();
        var vm = new DeviceListViewModel(client, new InlineDispatcher());

        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "added", Device = Device("a") });
        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "added", Device = Device("b", transport: "tcp") });
        Assert.Equal(2, vm.Devices.Count);

        // 改：a 离线（状态点变灰语义）
        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "changed", Device = Device("a", state: "offline") });
        Assert.False(vm.Devices.First(d => d.Serial == "a").IsOnline);
        Assert.True(vm.Devices.First(d => d.Serial == "b").IsOnline);

        // 移：b 移除；当前设备被移除时选中清空（当前设备驱动全局失效处理）
        vm.SelectedDevice = vm.Devices.First(d => d.Serial == "b").Device;
        Assert.NotNull(vm.SelectedDevice);
        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "removed", Device = Device("b") });
        Assert.Single(vm.Devices);
        Assert.Null(vm.SelectedDevice);
        Assert.True(vm.IsEmpty == false);
    }

    [Fact]
    public void UntrackedBroadcast_ClearsList()
    {
        var client = new FakeSidecarClient();
        var vm = new DeviceListViewModel(client, new InlineDispatcher());
        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "added", Device = Device("a") });
        Assert.Single(vm.Devices);

        client.FireDeviceEvent(new DeviceChangeEvent { Kind = "untracked", At = "2026-12-10T00:00:00Z" });

        Assert.Empty(vm.Devices);
        Assert.True(vm.IsEmpty);
    }

    [Fact]
    public async Task Disconnected_ShowsBanner_Connected_RestoresAndReconciles()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.list"] = """[{"serial":"a","state":"device","transport":"usb","connectionMode":"usb","model":"A","product":"a"}]""" },
        };
        var vm = new DeviceListViewModel(client, new InlineDispatcher());
        await vm.ActivateAsync();
        Assert.Equal(1, client.ListDevicesCalls);

        client.FireDisconnected();
        Assert.True(vm.ChannelDisconnected);

        // 重连成功：横幅消失 + 重新拉取 devices.list 对账（api-client-winui §3）
        client.FireConnected();
        Assert.False(vm.ChannelDisconnected);
        Assert.Equal(2, client.ListDevicesCalls);
    }

    [Fact]
    public async Task Refresh_ListError_SurfacesErrorTextAndKeepsLastSnapshot()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.list"] = """[{"serial":"a","state":"device","transport":"usb","connectionMode":"usb","model":"A","product":"a"}]""" },
        };
        var vm = new DeviceListViewModel(client, new InlineDispatcher());
        await vm.ActivateAsync();

        client.Errors["devices.list"] = new SidecarException(SidecarException.FailureKind.Envelope, "超时", "DEV_LIST_TIMEOUT");
        await vm.RefreshAsync();

        Assert.Single(vm.Devices); // 保留最近一次结果
        Assert.True(vm.HasListError);
        Assert.Contains("读取设备列表超时", vm.ListError);
    }

    [Fact]
    public void Row_Presentation_ModelFallbackAndTransportTag()
    {
        var row = new DeviceRow(Device("192.168.10.14:39201", transport: "tcp", model: ""));
        Assert.Equal("192.168.10.14:39201", row.ModelDisplay); // 型号缺失回退 serial
        Assert.Equal("TCP", row.TransportLabel);
        Assert.True(row.IsOnline);
        var offline = new DeviceRow(Device("x", state: "unauthorized"));
        Assert.False(offline.IsOnline);
        Assert.True(offline.IsOfflineDot);
    }
}

public class PropsViewModelTests
{
    private static string DetailJson() => """
    {
      "serial": "a",
      "summary": {"model":"Mi 13","brand":"Xiaomi","androidVersion":"14","sdkLevel":"34","resolution":{"width":1080,"height":2400}},
      "properties": [
        {"key":"ro.product.model","value":"Mi 13","label":"设备型号","group":"product"},
        {"key":"ro.build.version.release","value":"14","label":"Android 版本","group":"build"},
        {"key":"persist.log.tag","value":"S","group":"debug"},
        {"key":"wifi.direct.supported","value":"true","group":"network"}
      ]
    }
    """;

    private static PropsViewModel NewVm(FakeSidecarClient client) =>
        new(client, new FakeClipboard(), () => null, new InlineDispatcher());

    [Fact]
    public async Task Load_BuildsCommonTopAnd13GroupsCollapsed()
    {
        var client = new FakeSidecarClient { Replies = { ["devices.detail"] = DetailJson() } };
        var vm = NewVm(client);

        await vm.LoadAsync("a");

        Assert.Null(vm.EmptyText);
        Assert.True(vm.HasSections);
        // 第一区 = 常见属性（置顶、默认展开）：带 label 的属性只在此出现（Electron SystemPropsList 同语义）
        Assert.Equal("common", vm.Sections[0].Code);
        Assert.True(vm.Sections[0].IsExpanded);
        Assert.Equal(2, vm.Sections[0].Rows.Count);
        Assert.Equal("设备型号", vm.Sections[0].Rows[0].DisplayName);
        Assert.Equal("Android 版本", vm.Sections[0].Rows[1].DisplayName);
        // 分组区只收无 label 属性，默认全收起
        Assert.All(vm.Sections.Skip(1), s => Assert.False(s.IsExpanded));
        Assert.Contains(vm.Sections, s => s.Code == "debug");
        Assert.Contains(vm.Sections, s => s.Code == "network");
        Assert.DoesNotContain(vm.Sections, s => s.Code == "product"); // 有 label 的 product 属性已在 common 区
        Assert.DoesNotContain(vm.Sections, s => s.Code == "build");
        // 每条属性只出现一次：总数 = 4
        Assert.Equal(4, vm.Sections.Sum(s => s.Rows.Count));
    }

    [Fact]
    public async Task Filter_MatchesLabelKeyValue()
    {
        var client = new FakeSidecarClient { Replies = { ["devices.detail"] = DetailJson() } };
        var vm = NewVm(client);
        await vm.LoadAsync("a");

        vm.FilterText = "设备型号"; // 中文名
        Assert.Single(vm.Sections);
        Assert.Equal("common", vm.Sections[0].Code);

        vm.FilterText = "persist.log.tag"; // 键
        var section = Assert.Single(vm.Sections);
        Assert.Equal("debug", section.Code);

        vm.FilterText = "TRUE"; // 值（不区分大小写）
        Assert.Single(vm.Sections);
        Assert.Equal("network", vm.Sections.Single().Code);

        vm.FilterText = "不存在的关键字"; // 无匹配 → 空态文案
        Assert.Null(vm.ErrorText);
        Assert.Equal(PropsViewModel.EmptyNoMatch, vm.EmptyText);
        Assert.True(vm.HasEmptyText);
        Assert.False(vm.HasSections);
    }

    [Fact]
    public async Task Load_EmptyProperties_ShowsNoPropsText()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.detail"] = """{"serial":"a","summary":{},"properties":[]}""" },
        };
        var vm = NewVm(client);

        await vm.LoadAsync("a");

        Assert.Equal(PropsViewModel.EmptyNoProps, vm.EmptyText);
    }

    [Fact]
    public async Task Load_Error_SurfacesContractMessage()
    {
        var client = new FakeSidecarClient();
        client.Errors["devices.detail"] = new SidecarException(SidecarException.FailureKind.Envelope, "读取属性超时", "DEV_PROPS_TIMEOUT");
        var vm = NewVm(client);

        await vm.LoadAsync("a");

        Assert.Equal("读取属性超时，点「重新读取」", vm.ErrorText); // WC-06 与 Electron 同源文案
    }

    [Fact]
    public async Task Load_IsLoading_RaisesChangeNotifications()
    {
        // 复核修复回归：IsLoading 必须走 INPC，否则属性页 ProgressRing（x:Bind OneWay）永不亮
        var client = new FakeSidecarClient { Replies = { ["devices.detail"] = DetailJson() } };
        var vm = NewVm(client);
        var loadingNotifications = new List<object?>();
        vm.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(PropsViewModel.IsLoading))
            {
                loadingNotifications.Add(vm.IsLoading);
            }
        };

        await vm.LoadAsync("a");

        // true（开始加载）→ false（结束）两次通知
        Assert.Equal(2, loadingNotifications.Count);
        Assert.Equal(true, loadingNotifications[0]);
        Assert.Equal(false, loadingNotifications[1]);
        Assert.False(vm.IsLoading);
    }

    [Fact]
    public void CopyValue_UsesClipboard()
    {
        var clipboard = new FakeClipboard();
        var client = new FakeSidecarClient();
        var vm = new PropsViewModel(client, clipboard, () => null, new InlineDispatcher());
        var row = new PropRow(new DeviceProperty { Key = "ro.product.model", Value = "Mi 13", Label = "设备型号", Group = "product" });

        vm.CopyValueCommand.Execute(row);

        Assert.Equal("Mi 13", clipboard.LastCopied);
    }

    private sealed class FakeClipboard : IClipboardService
    {
        public string? LastCopied { get; private set; }

        public void Copy(string text) => LastCopied = text;
    }
}

public class ConsoleViewModelTests
{
    private static Device? Current(string? serial = "a") => serial is null
        ? null
        : new Device { Serial = serial, State = "device", Transport = "usb", ConnectionMode = "usb", Model = "A", Product = "a" };

    [Fact]
    public async Task Capture_Success_SetsPngAndOkState()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["screen.capture"] = """{"id":"scr_1","serial":"a","width":108,"height":240,"bytes":99,"tookMs":120,"takenAt":"2026-12-10T00:00:00Z","source":"client","png":"aGVsbG8="}""",
            },
        };
        Device? current = Current();
        var vm = new ConsoleViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        await vm.CaptureCommand.ExecuteAsync(null);

        Assert.Equal(ConsoleViewModel.CaptureState.Ok, vm.State);
        Assert.NotNull(vm.PngBytes);
        Assert.Equal("hello", System.Text.Encoding.UTF8.GetString(vm.PngBytes!)); // base64 解码
        Assert.Equal(108, vm.ImageWidth);
        Assert.True(vm.HasImage);
        Assert.Null(vm.FailureText);
    }

    [Fact]
    public async Task Capture_Failure_ShowsErrorTextAndFailedState()
    {
        var client = new FakeSidecarClient();
        client.Errors["screen.capture"] = new SidecarException(SidecarException.FailureKind.Envelope, "截图超时", "SCR_CAPTURE_TIMEOUT");
        var vm = new ConsoleViewModel(client, () => Current(), new InlineDispatcher());
        vm.Activate();

        await vm.CaptureCommand.ExecuteAsync(null);

        Assert.Equal(ConsoleViewModel.CaptureState.Failed, vm.State);
        Assert.True(vm.IsFailed);
        Assert.Contains("截图超时（10 秒）", vm.FailureText);
    }

    [Fact]
    public void Capture_NoDevice_DisabledCommand()
    {
        var client = new FakeSidecarClient();
        var vm = new ConsoleViewModel(client, () => null, new InlineDispatcher());
        vm.Activate();

        Assert.False(vm.HasUsableDevice);
        Assert.False(vm.CaptureCommand.CanExecute(null));
    }

    [Fact]
    public async Task Cancel_DuringCapture_ReturnsIdle()
    {
        var client = new FakeSidecarClient();
        var slow = new BlockingClient(client);
        var vm = new ConsoleViewModel(slow, () => Current(), new InlineDispatcher());
        vm.Activate();

        var captureTask = vm.CaptureCommand.ExecuteAsync(null);
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(2);
        while (DateTime.UtcNow < deadline && !vm.IsCapturing)
        {
            await Task.Delay(10);
        }

        Assert.True(vm.IsCapturing, "未进入 Capturing 态");
        vm.CancelCommand.Execute(null);
        await captureTask.WaitAsync(TimeSpan.FromSeconds(2));

        Assert.Equal(ConsoleViewModel.CaptureState.Idle, vm.State);
        Assert.Null(vm.FailureText);
    }

    [Fact]
    public void StateMachine_Transitions_AreConsistent()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["screen.capture"] = """{"id":"scr_1","serial":"a","width":1,"height":1,"bytes":1,"tookMs":1,"takenAt":"","source":"client","png":"AA=="}""" },
        };
        var vm = new ConsoleViewModel(client, () => Current(), new InlineDispatcher());
        Assert.Equal(ConsoleViewModel.CaptureState.Idle, vm.State);
        Assert.False(vm.IsCapturing);
        Assert.False(vm.IsFailed);
        Assert.False(vm.HasImage);
    }

    private static void WaitUntil(Func<bool> condition, string message)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(2);
        while (DateTime.UtcNow < deadline && !condition())
        {
            Thread.Sleep(10);
        }

        Assert.True(condition(), message);
    }

    /// <summary>把 screen.capture 请求挂起直到取消（模拟长耗时截图，测取消路径 WV-03）。</summary>
    private sealed class BlockingClient(FakeSidecarClient inner) : ISidecarClient
    {
        public bool IsConnected => true;

#pragma warning disable CS0067 // 接口要求的未用事件
        public event Action? Connected;

        public event Action? Disconnected;
#pragma warning restore CS0067

        public IObservable<DeviceChangeEvent> DeviceEvents => inner.DeviceEvents;

        public IObservable<CommandEvent> CommandEvents => inner.CommandEvents;

        public IObservable<LogcatEventPayload> LogcatEvents => inner.LogcatEvents;

        public IObservable<PairingEvent> PairingEvents => inner.PairingEvents;

        public IObservable<FileTransfer> TransferEvents => inner.TransferEvents;

        public IObservable<ActivityEvent> ActivityEvents => inner.ActivityEvents;

        public IObservable<HubStatus> HubEvents => inner.HubEvents;

        public IObservable<AdbEnv> EnvEvents => inner.EnvEvents;

        public Task<(T? Data, SidecarError? Warning)> RequestWithWarningAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null) =>
            inner.RequestWithWarningAsync<T>(channel, payload, cancellationToken, timeout);

        public async Task<T> RequestAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null)
        {
            if (channel == "screen.capture")
            {
                // 挂起直到 CancellationToken 取消 → 抛 OperationCanceledException（VM 取消路径）
                await Task.Delay(Timeout.Infinite, cancellationToken);
                throw new InvalidOperationException("unreachable");
            }

            return await inner.RequestAsync<T>(channel, payload, cancellationToken, timeout);
        }

        public Task<List<Device>> ListDevicesAsync(CancellationToken cancellationToken = default) => inner.ListDevicesAsync(cancellationToken);

        public void Start()
        {
        }

        public Task StopAsync() => Task.CompletedTask;

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;

        public void Dispose()
        {
        }
    }
}

public class SettingsViewModelTests
{
    [Fact]
    public async Task Activate_LoadsAdbPathAndLogPath()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                // 批次③：adb 路径展示来自 env.detect 的 AdbEnv（PageSpec §4.10 区块 A）
                ["settings.get"] = """{"adbPath":"D:\\tools\\adb.exe","locale":"zh-CN","lastSerial":"a","hubPort":null,"rememberLastDevice":true}""",
                ["env.detect"] = """{"ok":true,"path":"D:\\tools\\adb.exe","version":"34.0.0","source":"manual"}""",
            },
        };
        var settings = new SettingsService(client);
        var vm = new SettingsViewModel(client, settings, _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.Equal(@"D:\tools\adb.exe", vm.AdbPathDisplay);
        Assert.EndsWith("winui-sidecar.log", vm.SidecarLogPath);
        Assert.Null(vm.ErrorText);
    }

    [Fact]
    public async Task Activate_NullAdbPath_ShowsAutoDetect()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["settings.get"] = """{"adbPath":null,"locale":"zh-CN","lastSerial":null,"hubPort":null,"rememberLastDevice":true}""",
                ["env.detect"] = """{"ok":true,"path":null,"version":"34.0.0","source":"path"}""",
            },
        };
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.Equal(SettingsViewModel.AdbPathAutoDetect, vm.AdbPathDisplay); // env.path null → 自动探测
    }

    [Fact]
    public async Task Activate_ChannelError_ShowsContractText()
    {
        var client = new FakeSidecarClient();
        client.Errors["settings.get"] = new SidecarException(SidecarException.FailureKind.NotConnected, "通道未连接");
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.True(vm.HasErrorText);
    }
}

public class ShellViewModelTests
{
    [Fact]
    public async Task CurrentDeviceChange_UpdatesWindowTitle()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.list"] = """[{"serial":"a","state":"device","transport":"usb","connectionMode":"usb","model":"Pixel 8","product":"shiba"}]""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var activity = new ActivityViewModel(client, new InlineDispatcher(), _ => "Pixel 8", _ => null);
        var shell = new ShellViewModel(devices, activity);
        Assert.Equal("adbdeck", shell.WindowTitle);

        await devices.ActivateAsync();
        devices.SelectedDevice = devices.Devices.Single().Device;

        Assert.NotNull(shell.CurrentDevice);
        Assert.Equal("Pixel 8 — adbdeck", shell.WindowTitle);
    }
}

public class ErrorTextTests
{
    [Theory]
    [InlineData("SCR_CAPTURE_TIMEOUT", "截图超时（10 秒）")]
    [InlineData("DEV_PROPS_TIMEOUT", "读取属性超时，点「重新读取」")]
    [InlineData("DEV_STATE_UNAUTHORIZED", "未授权：请在设备上允许 USB 调试")]
    public void Of_MapsKnownCodes(string code, string expected)
    {
        var text = ErrorText.Of(new SidecarException(SidecarException.FailureKind.Envelope, "原始消息", code));
        Assert.StartsWith(expected, text);
    }

    [Fact]
    public void Of_UnknownCode_PassesMessageWithSuggestion()
    {
        var text = ErrorText.Of(new SidecarException(SidecarException.FailureKind.Envelope, "原始消息", "UNKNOWN_CODE", "建议列"));
        Assert.Equal("原始消息。建议列", text);
    }
}
