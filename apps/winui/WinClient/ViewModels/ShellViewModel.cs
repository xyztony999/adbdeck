// Shell ViewModel：外壳状态（对照原客户端 AppLayout / DeviceSidebar / CurrentDeviceBar）——
// 路由与导航项激活态、当前设备条的派生信息、侧栏底部环境指示、轻提示（操作结果 toast）；当前设备驱动全局。
// 导航 / 配对 / 复制等需要窗口承载的动作以事件上抛，由 MainWindow 接线（VM 保持纯状态可单测，WV-01）。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Adbdeck.WinClient.ViewModels;

public partial class ShellViewModel : ObservableObject
{
    /// <summary>路由名（与 device-console PageSpec §5 的路径一一对应）。</summary>
    public const string RouteDevices = "devices";
    public const string RouteDeviceDetail = "device-detail";
    public const string RouteConsole = "console";
    public const string RouteApps = "apps";
    public const string RouteFiles = "files";
    public const string RouteTerminal = "terminal";
    public const string RouteLogs = "logs";
    public const string RouteActivity = "activity";
    public const string RouteMcp = "mcp";
    public const string RouteSettings = "settings";

    /// <summary>需要当前设备的路由（没有当前设备时回到设备页，PageSpec §5 requiresDevice）。</summary>
    public static readonly string[] DeviceRoutes = [RouteConsole, RouteApps, RouteFiles, RouteTerminal, RouteLogs];

    private readonly DeviceListViewModel _devices;

    public ShellViewModel(DeviceListViewModel devices, ActivityViewModel activity, SettingsViewModel? settings = null, PairedDevicesViewModel? paired = null)
    {
        _devices = devices;
        Activity = activity;
        Settings = settings;
        Paired = paired;
        _devices.PropertyChanged += (_, e) =>
        {
            switch (e.PropertyName)
            {
                case nameof(DeviceListViewModel.SelectedDevice):
                    CurrentDevice = _devices.SelectedDevice;
                    break;
                case nameof(DeviceListViewModel.RowStatusText):
                    // 行操作结果（已断开 / 已切回 USB / 失败）→ 外壳轻提示
                    ShowNotice(_devices.RowStatusText, _devices.RowStatusTone);
                    break;
            }
        };
        if (settings is not null)
        {
            settings.PropertyChanged += (_, e) =>
            {
                if (e.PropertyName is nameof(SettingsViewModel.Env) or nameof(SettingsViewModel.Hub))
                {
                    OnPropertyChanged(nameof(EnvOk));
                    OnPropertyChanged(nameof(EnvStatusText));
                    OnPropertyChanged(nameof(AgentsOnlineText));
                    OnPropertyChanged(nameof(AdbVersionText));
                    OnPropertyChanged(nameof(HasAdbVersion));
                }
            };
        }

        if (paired is not null)
        {
            paired.PropertyChanged += (_, e) =>
            {
                if (e.PropertyName == nameof(PairedDevicesViewModel.StatusText))
                {
                    ShowNotice(paired.StatusText, paired.StatusTone);
                }
            };
        }
    }

    public DeviceListViewModel Devices => _devices;

    /// <summary>活动流水（未读角标数据源）。</summary>
    public ActivityViewModel Activity { get; }

    /// <summary>设置（侧栏底部环境指示的数据源：adb 环境 / 在线代理数）。</summary>
    public SettingsViewModel? Settings { get; }

    /// <summary>已配对设备（侧栏常驻列表）。</summary>
    public PairedDevicesViewModel? Paired { get; }

    /// <summary>配对向导（窗口以对话框承载）。</summary>
    public PairingWizardViewModel? Wizard { get; set; }

    /// <summary>通道是否断开（重连中横幅）。</summary>
    public bool ChannelDisconnected => _devices.ChannelDisconnected;

    /// <summary>当前设备（客户端内存态）。</summary>
    [ObservableProperty]
    private Device? _currentDevice;

    /// <summary>当前路由（导航项激活态）。</summary>
    [ObservableProperty]
    private string _currentRoute = RouteDevices;

    /// <summary>路由参数（设备详情页的 serial）。</summary>
    [ObservableProperty]
    private object? _routeParameter;

    // —— 轻提示（对照原客户端 message toast：操作结果落在外壳顶部，数秒后自动消失）——

    [ObservableProperty]
    private string? _noticeText;

    [ObservableProperty]
    private NoticeTone _noticeTone = NoticeTone.Info;

    /// <summary>提示序号（每次新提示 +1；窗口据此重启自动消失计时）。</summary>
    [ObservableProperty]
    private int _noticeSeq;

    public void ShowNotice(string? text, NoticeTone tone)
    {
        // 色调先于文字：轻提示的可见性跟文字走，同一次更新里要拿到新色调
        NoticeTone = tone;
        NoticeText = string.IsNullOrEmpty(text) ? null : text;
        if (NoticeText is not null)
        {
            NoticeSeq++;
        }
    }

    public void ClearNotice() => NoticeText = null;

    /// <summary>任务栏 / Alt+Tab 标题：当前设备 · 应用名（蓝本 syncTitle）。</summary>
    public string WindowTitle => CurrentDevice is null ? "adbdeck" : $"{DisplayName(CurrentDevice)} — adbdeck";

    /// <summary>显示名：型号为空时取序列号。</summary>
    public static string DisplayName(Device? device) =>
        device is null ? string.Empty : (string.IsNullOrEmpty(device.Model) ? device.DisplaySerial : device.Model);

    public bool HasCurrentDevice => CurrentDevice is not null;

    public string CurrentDisplayName => DisplayName(CurrentDevice);

    public string CurrentStateLabel => DictText.StateLabel(CurrentDevice?.State);

    public PillTone CurrentStateTone => DictText.StateTone(CurrentDevice?.State);

    public string CurrentDisplaySerial => CurrentDevice?.DisplaySerial ?? string.Empty;

    public string CurrentTransportLabel => CurrentDevice is null ? "—" : DictText.TransportLabel(CurrentDevice.Transport);

    public string CurrentTransportGlyph => DictText.TransportGlyph(CurrentDevice?.Transport);

    /// <summary>tcp 设备：当前设备条显示连接方式胶囊与「断开 / 切回 USB」。</summary>
    public bool IsCurrentTcp => CurrentDevice?.Transport == DeviceTransportCodes.Tcp;

    public string CurrentModeLabel => IsCurrentTcp ? DictText.LabelOf(DictText.ConnectionMode, CurrentDevice!.ConnectionMode) : string.Empty;

    public PillTone CurrentModeTone => IsCurrentTcp ? DictText.ConnectionModeTone(CurrentDevice!.ConnectionMode) : PillTone.Neutral;

    /// <summary>USB 在线设备：当前设备条显示「切换到 TCP 端口」。</summary>
    public bool CanTcpip => CurrentDevice is { Transport: DeviceTransportCodes.Usb, State: DeviceStateCodes.Device };

    // —— 导航项激活态 ——

    public bool IsDevices => CurrentRoute == RouteDevices || CurrentRoute == RouteDeviceDetail;

    public bool IsConsole => CurrentRoute == RouteConsole;

    public bool IsApps => CurrentRoute == RouteApps;

    public bool IsFiles => CurrentRoute == RouteFiles;

    public bool IsTerminal => CurrentRoute == RouteTerminal;

    public bool IsLogs => CurrentRoute == RouteLogs;

    public bool IsActivity => CurrentRoute == RouteActivity;

    public bool IsMcp => CurrentRoute == RouteMcp;

    public bool IsSettings => CurrentRoute == RouteSettings;

    // —— 侧栏底部环境指示 ——

    /// <summary>adb 环境是否可用；null = 尚未检测。</summary>
    public bool? EnvOk => Settings?.Env is null ? null : Settings.Env.Ok;

    public string EnvStatusText => EnvOk switch
    {
        true => "adb 可用",
        false => "未找到 adb",
        _ => "检测 adb 环境…",
    };

    public string AgentsOnlineText => $"{Settings?.Hub?.Connections ?? 0} 个代理在线";

    /// <summary>adb 版本片段（设备页汇总带「adb 1.0.41」；未检测到时为空）。
    /// 核心给的是 adb version 的首行（Android Debug Bridge version 1.0.41），这里只取版本号。</summary>
    public string AdbVersionText => Settings?.Env?.Version is { Length: > 0 } version
        ? "adb " + version.Replace("Android Debug Bridge version ", string.Empty).Trim()
        : string.Empty;

    /// <summary>adb 版本片段非空（汇总带第三段的可见性；与 AdbVersionText 分成两个属性：同一属性不能既直接绑定又作函数绑定实参，XamlCompiler 会生成错误代码）。</summary>
    public bool HasAdbVersion => Settings?.Env?.Version is { Length: > 0 };

    // —— 需要窗口承载的动作（事件上抛）——

    /// <summary>导航请求：路由 + 参数（设备详情的 serial）。MainWindow 校验 requiresDevice 后调 Frame.Navigate。</summary>
    public event Action<string, object?>? NavigateRequested;

    /// <summary>配对向导请求：方式（code / qr / tcpip / direct，null = 由用户在向导里选）。</summary>
    public event Action<string?>? PairingRequested;

    /// <summary>复制到剪贴板（当前设备序列号）。</summary>
    public event Action<string>? CopyRequested;

    // —— 当前设备条操作 ——

    /// <summary>侧栏点设备行 = 设为当前设备。</summary>
    public void SelectDevice(DeviceRow? row)
    {
        if (row is null)
        {
            return;
        }

        _devices.SelectedDevice = row.Device;
    }

    public void ViewCurrentDetail()
    {
        if (CurrentDevice is not null)
        {
            RequestNavigate(RouteDeviceDetail, CurrentDevice.Serial);
        }
    }

    public void DisconnectCurrent()
    {
        if (IsCurrentTcp)
        {
            _ = _devices.DisconnectAsync(CurrentDevice!);
        }
    }

    public void SwitchCurrentToUsb()
    {
        if (IsCurrentTcp)
        {
            _ = _devices.SwitchUsbAsync(CurrentDevice!);
        }
    }

    public void CopyCurrentSerial()
    {
        if (CurrentDevice is not null)
        {
            CopyRequested?.Invoke(CurrentDevice.Serial);
        }
    }

    /// <summary>发导航请求（导航项 / 页面内跳转）。</summary>
    public void RequestNavigate(string route, object? parameter = null) => NavigateRequested?.Invoke(route, parameter);

    /// <summary>打开配对向导（当前设备条「切换到 TCP 端口」、设备页「配对新设备」等）。</summary>
    public void RequestPairing(string? method = null) => PairingRequested?.Invoke(method);

    /// <summary>路由落地后由 MainWindow 回写（导航项激活态跟随 Frame）。</summary>
    public void ReportNavigated(string route, object? parameter = null)
    {
        RouteParameter = parameter;
        CurrentRoute = route;
    }

    partial void OnCurrentDeviceChanged(Device? value)
    {
        if (value is not null)
        {
            // 已切到这台设备：侧栏的代理截图圆点清掉
            Activity.ClearMcpDot(value.Serial);
        }

        OnPropertyChanged(nameof(WindowTitle));
        OnPropertyChanged(nameof(HasCurrentDevice));
        OnPropertyChanged(nameof(CurrentDisplayName));
        OnPropertyChanged(nameof(CurrentStateLabel));
        OnPropertyChanged(nameof(CurrentStateTone));
        OnPropertyChanged(nameof(CurrentDisplaySerial));
        OnPropertyChanged(nameof(CurrentTransportLabel));
        OnPropertyChanged(nameof(CurrentTransportGlyph));
        OnPropertyChanged(nameof(IsCurrentTcp));
        OnPropertyChanged(nameof(CurrentModeLabel));
        OnPropertyChanged(nameof(CurrentModeTone));
        OnPropertyChanged(nameof(CanTcpip));
    }

    partial void OnCurrentRouteChanged(string value)
    {
        OnPropertyChanged(nameof(IsDevices));
        OnPropertyChanged(nameof(IsConsole));
        OnPropertyChanged(nameof(IsApps));
        OnPropertyChanged(nameof(IsFiles));
        OnPropertyChanged(nameof(IsTerminal));
        OnPropertyChanged(nameof(IsLogs));
        OnPropertyChanged(nameof(IsActivity));
        OnPropertyChanged(nameof(IsMcp));
        OnPropertyChanged(nameof(IsSettings));
    }
}
