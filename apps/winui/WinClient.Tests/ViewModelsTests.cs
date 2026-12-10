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

    public IObservable<DeviceChangeEvent> DeviceEvents => _events;

    public int ListDevicesCalls { get; private set; }

    public List<(string Channel, object? Payload)> Requests { get; } = [];

    /// <summary>channel → data JSON（null = 抛 NotConnected）。</summary>
    public Dictionary<string, string?> Replies { get; } = [];

    /// <summary>channel → 抛出的 SidecarException（优先于 Replies）。</summary>
    public Dictionary<string, SidecarException> Errors { get; } = [];

    private readonly DeviceEventStreamForTests _events = new();

    public Task<T> RequestAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null)
    {
        Requests.Add((channel, payload));
        if (Errors.TryGetValue(channel, out var error))
        {
            throw error;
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

    public void FireDeviceEvent(DeviceChangeEvent change) => _events.Publish(change);

    private sealed class DeviceEventStreamForTests : IObservable<DeviceChangeEvent>
    {
        private readonly List<IObserver<DeviceChangeEvent>> _observers = [];

        public void Publish(DeviceChangeEvent change)
        {
            foreach (var observer in _observers.ToArray())
            {
                observer.OnNext(change);
            }
        }

        public IDisposable Subscribe(IObserver<DeviceChangeEvent> observer)
        {
            _observers.Add(observer);
            return new Unsubscriber(_observers, observer);
        }

        private sealed class Unsubscriber(List<IObserver<DeviceChangeEvent>> observers, IObserver<DeviceChangeEvent> observer) : IDisposable
        {
            public void Dispose() => observers.Remove(observer);
        }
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
        var row = new DeviceRow(Device("192.168.20.14:39201", transport: "tcp", model: ""));
        Assert.Equal("192.168.20.14:39201", row.ModelDisplay); // 型号缺失回退 serial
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

public class ScreenshotViewModelTests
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
        var vm = new ScreenshotViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        await vm.CaptureCommand.ExecuteAsync(null);

        Assert.Equal(ScreenshotViewModel.CaptureState.Ok, vm.State);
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
        var vm = new ScreenshotViewModel(client, () => Current(), new InlineDispatcher());
        vm.Activate();

        await vm.CaptureCommand.ExecuteAsync(null);

        Assert.Equal(ScreenshotViewModel.CaptureState.Failed, vm.State);
        Assert.True(vm.IsFailed);
        Assert.Contains("截图超时（10 秒）", vm.FailureText);
    }

    [Fact]
    public void Capture_NoDevice_DisabledCommand()
    {
        var client = new FakeSidecarClient();
        var vm = new ScreenshotViewModel(client, () => null, new InlineDispatcher());
        vm.Activate();

        Assert.False(vm.HasDevice);
        Assert.False(vm.CaptureCommand.CanExecute(null));
    }

    [Fact]
    public async Task Cancel_DuringCapture_ReturnsIdle()
    {
        var client = new FakeSidecarClient();
        var slow = new BlockingClient(client);
        var vm = new ScreenshotViewModel(slow, () => Current(), new InlineDispatcher());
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

        Assert.Equal(ScreenshotViewModel.CaptureState.Idle, vm.State);
        Assert.Null(vm.FailureText);
    }

    [Fact]
    public void StateMachine_Transitions_AreConsistent()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["screen.capture"] = """{"id":"scr_1","serial":"a","width":1,"height":1,"bytes":1,"tookMs":1,"takenAt":"","source":"client","png":"AA=="}""" },
        };
        var vm = new ScreenshotViewModel(client, () => Current(), new InlineDispatcher());
        Assert.Equal(ScreenshotViewModel.CaptureState.Idle, vm.State);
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
            Replies = { ["settings.get"] = """{"adbPath":"D:\\tools\\adb.exe","locale":"zh-CN","lastSerial":"a","hubPort":null,"rememberLastDevice":true}""" },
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
            Replies = { ["settings.get"] = """{"adbPath":null,"locale":"zh-CN","lastSerial":null,"hubPort":null,"rememberLastDevice":true}""" },
        };
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.Equal(SettingsViewModel.AdbPathAutoDetect, vm.AdbPathDisplay);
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
        var shell = new ShellViewModel(devices);
        Assert.Equal("adbdeck", shell.WindowTitle);

        await devices.ActivateAsync();
        devices.SelectedDevice = devices.Devices.Single().Device;

        Assert.NotNull(shell.CurrentDevice);
        Assert.Equal("adbdeck — Pixel 8", shell.WindowTitle);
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
