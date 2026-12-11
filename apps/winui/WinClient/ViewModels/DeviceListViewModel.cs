// 设备列表 ViewModel（PageSpec §4.1）：状态点 + 型号 + serial + 传输 Tag；订阅 event.devices 实时增 / 改 / 移除；
// 空态文案与通道断开横幅；重连成功后重新拉取 devices.list 对账（api-client-winui §3）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>设备行（行内展示派生字段，x:Bind 直绑）。</summary>
public sealed partial class DeviceRow : ObservableObject
{
    public DeviceRow(Device device)
    {
        Device = device;
    }

    public Device Device { get; private set; }

    public string Serial => Device.Serial;

    /// <summary>展示用序列号：mDNS 自动连接的传输显示解析地址（ip:port），其余显示 serial。</summary>
    public string SerialDisplay => Device.DisplaySerial;

    /// <summary>型号缺失时回退 serial（adb devices -l 偶发无 model 字段）。</summary>
    public string ModelDisplay => string.IsNullOrEmpty(Device.Model) ? Device.Serial : Device.Model;

    /// <summary>是否当前设备（侧栏行高亮：绿弱底 + 左缘绿条）。</summary>
    [ObservableProperty]
    private bool _isCurrent;

    [ObservableProperty]
    private bool _hasMcpDot;

    public bool IsOnline => DictText.IsOnline(Device.State);

    /// <summary>灰点可见性（状态点：绿 = device / 灰 = 其他，PageSpec §4.1）。</summary>
    public bool IsOfflineDot => !IsOnline;

    public string StateLabel => DictText.StateLabel(Device.State);

    /// <summary>传输 Tag 文案（device_transport 字典）。</summary>
    public string TransportLabel => DictText.TransportLabel(Device.Transport);

    /// <summary>tcp 设备（行菜单可见：断开 / 切回 USB，PageSpec §6.2）。</summary>
    public bool IsTransportTcp => Device.Transport == DeviceTransportCodes.Tcp;

    /// <summary>状态胶囊色调（dict device_state 颜色映射）。</summary>
    public PillTone StateTone => DictText.StateTone(Device.State);

    /// <summary>连接方式胶囊文案（usb 设备为空，不显示）。</summary>
    public string ModeLabel => IsTransportTcp ? DictText.LabelOf(DictText.ConnectionMode, Device.ConnectionMode) : string.Empty;

    /// <summary>连接方式胶囊色调（配对 = 蓝；TCP 端口 = 青）。</summary>
    public PillTone ModeTone => IsTransportTcp ? DictText.ConnectionModeTone(Device.ConnectionMode) : PillTone.Neutral;

    /// <summary>产品名芯片（adb devices -l 的 product:；缺失时不显示）。</summary>
    public string ProductDisplay => string.IsNullOrEmpty(Device.Product) ? string.Empty : Device.Product;

    /// <summary>未授权（设备页卡片不显示序列号芯片行的连接方式）。</summary>
    public bool IsUnauthorized => Device.State == DeviceStateCodes.Unauthorized;

    /// <summary>是否可设为当前设备（device / unauthorized 可选；离线等异常态不选）。</summary>
    public bool CanSelect => Device.State is DeviceStateCodes.Device or DeviceStateCodes.Unauthorized;

    public void Update(Device device)
    {
        Device = device;
        OnPropertyChanged(nameof(Device));
        OnPropertyChanged(nameof(Serial));
        OnPropertyChanged(nameof(SerialDisplay));
        OnPropertyChanged(nameof(ModelDisplay));
        OnPropertyChanged(nameof(IsOnline));
        OnPropertyChanged(nameof(IsOfflineDot));
        OnPropertyChanged(nameof(StateLabel));
        OnPropertyChanged(nameof(TransportLabel));
        OnPropertyChanged(nameof(IsTransportTcp));
        OnPropertyChanged(nameof(StateTone));
        OnPropertyChanged(nameof(ModeLabel));
        OnPropertyChanged(nameof(ModeTone));
        OnPropertyChanged(nameof(ProductDisplay));
        OnPropertyChanged(nameof(IsUnauthorized));
        OnPropertyChanged(nameof(CanSelect));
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
        DisconnectCommand = new AsyncRelayCommand<DeviceRow>(row => DisconnectAsync(row!), row => row is not null && IsTcp(row.Device));
        SwitchUsbCommand = new AsyncRelayCommand<DeviceRow>(row => SwitchUsbAsync(row!), row => row is not null && IsTcp(row.Device));
        _client.Connected += OnConnected;
        _client.Disconnected += OnDisconnected;
        _eventsSubscription = _client.DeviceEvents.Subscribe(ApplyDeviceEvent);
    }

    public ObservableCollection<DeviceRow> Devices { get; } = [];

    /// <summary>设备卡片两列（左 / 右）：按列表顺序左右交替，对照原客户端两列网格。</summary>
    public ObservableCollection<DeviceRow> ColumnLeft { get; } = [];

    public ObservableCollection<DeviceRow> ColumnRight { get; } = [];

    /// <summary>当前设备（客户端内存态，驱动截图 / 属性页；PageSpec §2「选中当前设备」）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasCurrentDevice))]
    private Device? _selectedDevice;

    public bool HasCurrentDevice => SelectedDevice is not null;

    /// <summary>通道断开横幅（PageSpec §4.1；重连成功自动消失）。</summary>
    [ObservableProperty]
    private bool _channelDisconnected;

    /// <summary>刷新进行中（按钮转圈，PageSpec §4.1「进行中」列）。</summary>
    [ObservableProperty]
    private bool _isRefreshing;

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

    /// <summary>断开无线设备（行菜单，仅 tcp；PageSpec §4.1 区块 A 行操作）。</summary>
    public IAsyncRelayCommand<DeviceRow> DisconnectCommand { get; }

    /// <summary>切回 USB（行菜单，仅 tcp）。</summary>
    public IAsyncRelayCommand<DeviceRow> SwitchUsbCommand { get; }

    /// <summary>tcp 设备判定（serial = host:port）。</summary>
    public static bool IsTcp(Device device) => device.Transport == DeviceTransportCodes.Tcp;

    /// <summary>操作反馈（已断开 host:port / 已切回 USB；失败文案经 ErrorText）。</summary>
    [ObservableProperty]
    private string? _rowStatusText;

    /// <summary>行状态色调（外壳提示条）。</summary>
    [ObservableProperty]
    private NoticeTone _rowStatusTone = NoticeTone.None;

    /// <summary>代理截图圆点探针（活动流水注入：该 serial 是否有未读的 MCP 截图）。</summary>
    private Func<string, bool>? _mcpDotProbe;

    /// <summary>收到 MCP 截图时在行尾打紫色圆点（非当前设备的提示；对照原客户端侧栏 mcpDots）。</summary>
    public void SetMcpDotProbe(Func<string, bool>? probe)
    {
        _mcpDotProbe = probe;
        SyncMcpDots();
    }

    /// <summary>按探针重算全部行的圆点（serial 或解析地址命中即亮）。</summary>
    public void SyncMcpDots()
    {
        if (_mcpDotProbe is null)
        {
            return;
        }

        foreach (var row in Devices)
        {
            var on = _mcpDotProbe(row.Serial) || (!string.IsNullOrEmpty(row.Device.Address) && _mcpDotProbe(row.Device.Address));
            if (row.HasMcpDot != on)
            {
                row.HasMcpDot = on;
            }
        }
    }

    private bool McpDotOf(Device device) =>
        _mcpDotProbe is not null && (_mcpDotProbe(device.Serial) || (!string.IsNullOrEmpty(device.Address) && _mcpDotProbe(device.Address)));

    /// <summary>空态文案（PageSpec §4.1 原文）。</summary>
    public const string EmptyText = "未检测到设备；把手机用 USB 连接或开启无线调试";

    /// <summary>在线设备数（汇总带「M 台在线」）。</summary>
    public int OnlineCount => Devices.Count(row => row.IsOnline);

    /// <summary>汇总带两段文案（对照原客户端 .summary-band：设备数 / 在线数；adb 版本由外壳接在后面）。</summary>
    public string DevicesCountText => $"{Devices.Count} 台设备";

    public string OnlineCountText => $"{OnlineCount} 台在线";

    /// <summary>有无线设备时显示「断开全部无线设备」。</summary>
    public bool HasTcpDevices => Devices.Any(r => r.IsTransportTcp);

    /// <summary>空态可见：拉取过且无设备、无加载错误（未连接通道时不报「没有设备」）。</summary>
    public bool ShowEmpty => IsEmpty && !IsRefreshing && ListError is null;

    /// <summary>横幅文案（PageSpec §4.1 原文）。</summary>
    public const string BannerText = "通道未连接，重试中";

    /// <summary>页面激活时调用：初始拉取 devices.list（订阅广播 + 初始拉取，PageSpec §2 第一行）。</summary>
    public async Task ActivateAsync(CancellationToken cancellationToken = default)
    {
        await RefreshAsync().ConfigureAwait(true);
    }

    /// <summary>拉取 devices.list 对账（公开：初始拉取 / 重连对账 / 测试共用）。</summary>
    public async Task RefreshAsync()
    {
        IsRefreshing = true;
        OnPropertyChanged(nameof(ShowEmpty));
        try
        {
            var devices = await _client.ListDevicesAsync().ConfigureAwait(true);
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
            _dispatcher.Post(() =>
            {
                ListError = ErrorText.Of(e);
                OnPropertyChanged(nameof(ShowEmpty));
            });
        }
        finally
        {
            _dispatcher.Post(() =>
            {
                IsRefreshing = false;
                OnPropertyChanged(nameof(ShowEmpty));
            });
        }
    }

    /// <summary>断开无线设备：devices.disconnect { host, port }（取解析地址或 serial 里的 ip:port；mDNS 自动连接的传输核心会按地址找到服务名一并断开）。</summary>
    public async Task DisconnectAsync(DeviceRow row)
    {
        await DisconnectAsync(row.Device).ConfigureAwait(true);
    }

    /// <summary>断开无线设备（当前设备条与行菜单共用）。</summary>
    public async Task DisconnectAsync(Device device)
    {
        RowStatusText = null;
        // 断开要按地址（adb disconnect 只认 host:port）：自动连接的传输地址未知 / 只有主机时断不了，给出原因而不是没反应
        if (!TrySplitAddress(device.DisconnectAddress, out var host, out var port))
        {
            SetRowStatus("无法断开：拿不到这台自动连接设备的地址，可在手机上关闭无线调试", isError: true);
            return;
        }

        try
        {
            var result = await _client.RequestAsync<DisconnectResult>("devices.disconnect", new { host, port }).ConfigureAwait(true);
            _dispatcher.Post(() => SetRowStatus($"已断开 {result.Target}", isError: false));
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => SetRowStatus(e.Code == "DEV_DISCONNECT_FAILED" ? $"断开失败：{e.Message}" : ErrorText.Of(e), isError: true));
        }
    }

    /// <summary>断开全部无线设备：devices.disconnect { all: true }（设备页汇总带）。</summary>
    public async Task DisconnectAllAsync()
    {
        RowStatusText = null;
        RowStatusTone = NoticeTone.None;
        try
        {
            await _client.RequestAsync<DisconnectResult>("devices.disconnect", new { all = true }).ConfigureAwait(true);
            _dispatcher.Post(() => SetRowStatus("已断开全部无线设备", isError: false));
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => SetRowStatus(ErrorText.Of(e), isError: true));
        }
    }

    private void SetRowStatus(string text, bool isError, bool warning = false)
    {
        // 色调先于文字：外壳轻提示监听的是 RowStatusText，同一次通知里要读到新色调
        RowStatusTone = text is null ? NoticeTone.None : isError ? NoticeTone.Error : warning ? NoticeTone.Warning : NoticeTone.Success;
        RowStatusText = text;
    }

    /// <summary>ip:port 拆分（IPv4 与 IPv6 方括号形态都按最后一个冒号切）。</summary>
    public static bool TrySplitAddress(string? address, out string host, out int port)
    {
        host = string.Empty;
        port = 0;
        if (address is null)
        {
            return false;
        }

        var idx = address.LastIndexOf(':');
        return idx > 0 && int.TryParse(address[(idx + 1)..], out port) && (host = address[..idx]).Length > 0;
    }

    /// <summary>切回 USB：devices.usb { serial }（PageSpec §4.1：已切回 USB，请重新插线）。</summary>
    public async Task SwitchUsbAsync(DeviceRow row)
    {
        await SwitchUsbAsync(row.Device).ConfigureAwait(true);
    }

    /// <summary>切回 USB（当前设备条与行菜单共用）。</summary>
    public async Task SwitchUsbAsync(Device device)
    {
        RowStatusText = null;
        try
        {
            await _client.RequestAsync<UsbSwitchResult>("devices.usb", new { serial = device.Serial }).ConfigureAwait(true);
            _dispatcher.Post(() => SetRowStatus("已切回 USB，请重新插线", isError: false));
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => SetRowStatus(e.Code == "DEV_USB_SWITCH_FAILED" ? $"切回失败：{e.Message}" : ErrorText.Of(e), isError: true));
        }
    }

    private void OnConnected()
    {
        // 重连成功：重新拉取 devices.list 对账（api-client-winui §3）。
        // Connected 由通道读循环线程触发：RefreshAsync 入口会同步改绑定属性，必须回 UI 线程发起
        // （否则 x:Bind 跨线程写控件抛 COMException，对账任务静默失败）。
        _dispatcher.Post(() =>
        {
            ChannelDisconnected = false;
            _ = RefreshAsync();
        });
    }

    private void OnDisconnected() => _dispatcher.Post(() => ChannelDisconnected = true);

    /// <summary>event.devices 广播 → 列表增 / 改 / 移除（IPC 契约 4.4.3）。</summary>
    public void ApplyDeviceEvent(DeviceChangeEvent change)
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
                    NotifyListShape();
                    ListError = null;
                    break;
                case DeviceChangeKindCodes.Tracking:
                    // 跟踪就绪：对账一次
                    _ = RefreshAsync();
                    break;
            }

            NotifyListShape();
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
            Devices.Add(new DeviceRow(device) { IsCurrent = device.Serial == SelectedDevice?.Serial, HasMcpDot = McpDotOf(device) });
        }

        SyncCurrent();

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

        NotifyListShape();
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

            // 行内状态变化会影响在线数
            OnPropertyChanged(nameof(OnlineCount));
            OnPropertyChanged(nameof(DevicesCountText));
            OnPropertyChanged(nameof(OnlineCountText));
            OnPropertyChanged(nameof(HasTcpDevices));
        }
        else
        {
            Devices.Add(new DeviceRow(device) { IsCurrent = device.Serial == SelectedDevice?.Serial, HasMcpDot = McpDotOf(device) });
            NotifyListShape();
        }
    }

    /// <summary>列表形状变化后的派生通知（空态 / 空态文案 / 汇总带 / 断开全部）。</summary>
    private void RebuildColumns()
    {
        ColumnLeft.Clear();
        ColumnRight.Clear();
        for (var i = 0; i < Devices.Count; i++)
        {
            (i % 2 == 0 ? ColumnLeft : ColumnRight).Add(Devices[i]);
        }
    }

    private void NotifyListShape()
    {
        RebuildColumns();
        OnPropertyChanged(nameof(IsEmpty));
        OnPropertyChanged(nameof(HasDevices));
        OnPropertyChanged(nameof(ShowEmpty));
        OnPropertyChanged(nameof(OnlineCount));
        OnPropertyChanged(nameof(DevicesCountText));
            OnPropertyChanged(nameof(OnlineCountText));
        OnPropertyChanged(nameof(HasTcpDevices));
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

        NotifyListShape();
    }

    partial void OnSelectedDeviceChanged(Device? value)
    {
        OnPropertyChanged(nameof(HasCurrentDevice));
        SyncCurrent();
    }

    /// <summary>侧栏行的「当前设备」高亮与 SelectedDevice 保持一致（增 / 改 / 换设备后同步）。</summary>
    private void SyncCurrent()
    {
        var serial = SelectedDevice?.Serial;
        foreach (var row in Devices)
        {
            row.IsCurrent = row.Serial == serial;
        }
    }
}
