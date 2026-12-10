// 设备列表 ViewModel（PageSpec §4.1）：状态点 + 型号 + serial + 传输 Tag；订阅 event.devices 实时增 / 改 / 移除；
// 空态文案与通道断开横幅；重连成功后重新拉取 devices.list 对账（api-client-winui §3）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>设备行（行内展示派生字段，x:Bind 直绑）。</summary>
public sealed class DeviceRow : ObservableObject
{
    public DeviceRow(Device device)
    {
        Device = device;
    }

    public Device Device { get; private set; }

    public string Serial => Device.Serial;

    /// <summary>型号缺失时回退 serial（adb devices -l 偶发无 model 字段）。</summary>
    public string ModelDisplay => string.IsNullOrEmpty(Device.Model) ? Device.Serial : Device.Model;

    public bool IsOnline => DictText.IsOnline(Device.State);

    /// <summary>灰点可见性（状态点：绿 = device / 灰 = 其他，PageSpec §4.1）。</summary>
    public bool IsOfflineDot => !IsOnline;

    public string StateLabel => DictText.StateLabel(Device.State);

    /// <summary>传输 Tag 文案（device_transport 字典）。</summary>
    public string TransportLabel => DictText.TransportLabel(Device.Transport);

    public void Update(Device device)
    {
        Device = device;
        OnPropertyChanged(nameof(Device));
        OnPropertyChanged(nameof(Serial));
        OnPropertyChanged(nameof(ModelDisplay));
        OnPropertyChanged(nameof(IsOnline));
        OnPropertyChanged(nameof(IsOfflineDot));
        OnPropertyChanged(nameof(StateLabel));
        OnPropertyChanged(nameof(TransportLabel));
    }
}

public partial class DeviceListViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private IDisposable? _eventsSubscription;
    private List<Device>? _lastSnapshot;

    public DeviceListViewModel(ISidecarClient client, IUiDispatcher dispatcher, Action<string>? log = null)
    {
        _client = client;
        _dispatcher = dispatcher;
        _log = log;

        RefreshCommand = new AsyncRelayCommand(RefreshAsync);
        _client.Connected += OnConnected;
        _client.Disconnected += OnDisconnected;
        _eventsSubscription = _client.DeviceEvents.Subscribe(ApplyDeviceEvent);
    }

    public ObservableCollection<DeviceRow> Devices { get; } = [];

    /// <summary>当前设备（客户端内存态，驱动截图 / 属性页；PageSpec §2「选中当前设备」）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasCurrentDevice))]
    private Device? _selectedDevice;

    public bool HasCurrentDevice => SelectedDevice is not null;

    /// <summary>通道断开横幅（PageSpec §4.1；重连成功自动消失）。</summary>
    [ObservableProperty]
    private bool _channelDisconnected;

    /// <summary>空态 / 加载失败提示（三态齐备：空态文案固定，失败信息另列）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasListError))]
    private string? _listError;

    /// <summary>列表错误可见（x:Bind 函数绑定用 bool，避免在 XAML 写表达式）。</summary>
    public bool HasListError => ListError is not null;

    /// <summary>是否展示空态（「未检测到设备…」）。</summary>
    public bool IsEmpty => Devices.Count == 0;

    /// <summary>列表可见（空态时隐藏）。</summary>
    public bool HasDevices => Devices.Count > 0;

    public IAsyncRelayCommand RefreshCommand { get; }

    /// <summary>空态文案（PageSpec §4.1 原文）。</summary>
    public const string EmptyText = "未检测到设备；把手机用 USB 连接或开启无线调试";

    /// <summary>横幅文案（PageSpec §4.1 原文）。</summary>
    public const string BannerText = "通道未连接，重试中";

    /// <summary>页面激活时调用：初始拉取 devices.list（订阅广播 + 初始拉取，PageSpec §2 第一行）。</summary>
    public async Task ActivateAsync(CancellationToken cancellationToken = default)
    {
        await RefreshAsync().ConfigureAwait(false);
    }

    /// <summary>拉取 devices.list 对账（公开：初始拉取 / 重连对账 / 测试共用）。</summary>
    public async Task RefreshAsync()
    {
        try
        {
            var devices = await _client.ListDevicesAsync().ConfigureAwait(false);
            _lastSnapshot = devices;
            _dispatcher.Post(() =>
            {
                ReplaceAll(devices);
                ListError = null;
            });
        }
        catch (SidecarException e)
        {
            // 拉取失败：保留最近一次结果（Electron 同语义：DEV_TRACK_UNAVAILABLE / 列表超时时保留旧列表）
            _log?.Invoke($"devices.list 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
            _dispatcher.Post(() => ListError = ErrorText.Of(e));
        }
    }

    private void OnConnected()
    {
        // 重连成功：重新拉取 devices.list 对账（api-client-winui §3）
        _dispatcher.Post(() => ChannelDisconnected = false);
        _ = RefreshAsync();
    }

    private void OnDisconnected() => _dispatcher.Post(() => ChannelDisconnected = true);

    /// <summary>event.devices 广播 → 列表增 / 改 / 移除（IPC 契约 4.4.3）。</summary>
    internal void ApplyDeviceEvent(DeviceChangeEvent change)
    {
        _dispatcher.Post(() =>
        {
            switch (change.Kind)
            {
                case DeviceChangeKindCodes.Added or DeviceChangeKindCodes.Changed when change.Device is not null:
                    Upsert(change.Device);
                    break;
                case DeviceChangeKindCodes.Removed when change.Device is not null:
                    Remove(change.Device.Serial);
                    break;
                case DeviceChangeKindCodes.Untracked:
                    // 跟踪不可用：列表清空并提示（PRD §4.1 异常路径）
                    Devices.Clear();
                    OnPropertyChanged(nameof(IsEmpty));
                    OnPropertyChanged(nameof(HasDevices));
                    ListError = null;
                    break;
                case DeviceChangeKindCodes.Tracking:
                    // 跟踪就绪：对账一次
                    _ = RefreshAsync();
                    break;
            }

            OnPropertyChanged(nameof(IsEmpty));
        });
    }

    private void ReplaceAll(List<Device> devices)
    {
        // 按 serial 对账：已有行原位更新（保持选择），新行按 serial 排序插入，移除消失的
        var bySerial = devices.ToDictionary(d => d.Serial);
        for (var i = Devices.Count - 1; i >= 0; i--)
        {
            var row = Devices[i];
            if (bySerial.TryGetValue(row.Serial, out var fresh))
            {
                row.Update(fresh);
                bySerial.Remove(row.Serial);
            }
            else
            {
                Devices.RemoveAt(i);
            }
        }

        foreach (var device in bySerial.Values.OrderBy(d => d.Serial, StringComparer.Ordinal))
        {
            Devices.Add(new DeviceRow(device));
        }

        if (SelectedDevice is not null && !devices.Any(d => d.Serial == SelectedDevice.Serial))
        {
            // 当前设备失效（INV：弱引用）——清除选中态
            SelectedDevice = null;
        }
        else if (SelectedDevice is not null)
        {
            var updated = devices.FirstOrDefault(d => d.Serial == SelectedDevice.Serial);
            if (updated is not null)
            {
                SelectedDevice = updated;
            }
        }

        OnPropertyChanged(nameof(IsEmpty));
        OnPropertyChanged(nameof(HasDevices));
    }

    private void Upsert(Device device)
    {
        var existing = Devices.FirstOrDefault(r => r.Serial == device.Serial);
        if (existing is not null)
        {
            existing.Update(device);
            if (SelectedDevice?.Serial == device.Serial)
            {
                SelectedDevice = device;
            }
        }
        else
        {
            Devices.Add(new DeviceRow(device));
            OnPropertyChanged(nameof(IsEmpty));
            OnPropertyChanged(nameof(HasDevices));
        }
    }

    private void Remove(string serial)
    {
        var existing = Devices.FirstOrDefault(r => r.Serial == serial);
        if (existing is null)
        {
            return;
        }

        Devices.Remove(existing);
        if (SelectedDevice?.Serial == serial)
        {
            SelectedDevice = null;
        }

        OnPropertyChanged(nameof(IsEmpty));
        OnPropertyChanged(nameof(HasDevices));
    }

    partial void OnSelectedDeviceChanged(Device? value) => OnPropertyChanged(nameof(HasCurrentDevice));
}
