// 设置页 ViewModel（批次③全量，行为基准 device-console PageSpec §4.10）：
// 区块 A 调试环境（env.detect + event.env 回显 + adb 路径选择/恢复自动探测 env.setAdbPath）；
// 区块 B 通用（语言只读简体中文 + rememberLastDevice / hubPort → settings.update）；
// 区块 C 同步通道（hub.status + event.hub 在线代理数）；区块 D 关于（app.info）。
// CFG_STORE_CORRUPT warning（settings.get 经 warning 信封，IPC-1）→ 提示「配置文件损坏，已备份并重置为默认值」。
// adb 路径变更确认（「修改 adb 路径会重启设备跟踪…」）由 View 承担；选择器为本地 FileOpenPicker（dialog.* 不经 sidecar）。

using System.Threading;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

public partial class SettingsViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly ISettingsService _settings;
    private readonly Action<string> _openPath;
    private readonly IUiDispatcher _dispatcher;
    private readonly IDisposable _envSubscription;
    private readonly IDisposable _hubSubscription;

    public SettingsViewModel(ISidecarClient client, ISettingsService settings, Action<string> openPath, IUiDispatcher dispatcher)
    {
        _client = client;
        _settings = settings;
        _openPath = openPath;
        _dispatcher = dispatcher;
        OpenLogCommand = new RelayCommand(OpenLog);
        DetectEnvCommand = new AsyncRelayCommand(DetectEnvAsync);
        RestoreAutoDetectCommand = new AsyncRelayCommand(() => SetAdbPathAsync(null));
        SaveGeneralCommand = new AsyncRelayCommand(SaveGeneralAsync, () => IsLoaded && !IsSavingGeneral);
        _envSubscription = _client.EnvEvents.Subscribe(ApplyEnvEvent);
        _hubSubscription = _client.HubEvents.Subscribe(ApplyHubEvent);
        _client.Connected += OnConnected;
    }

    /// <summary>
    /// 通道（重）连成功：补拉设置与环境。启动时 sidecar 常常晚于客户端就绪，首拉会因通道未连而失败；
    /// 而 event.env 只在核心重建时广播一次，错过就只能主动再问（否则侧栏底部一直停在「检测 adb 环境…」）。
    /// </summary>
    private void OnConnected() => _dispatcher.Post(() => _ = ActivateAsync());

    // —— 区块 A：调试环境 ——

    /// <summary>AdbEnv（env.detect / event.env 回显）。</summary>
    [ObservableProperty]
    private AdbEnv? _env;

    /// <summary>env.detect 进行中。</summary>
    [ObservableProperty]
    private bool _isDetecting;

    /// <summary>adb 路径展示（env.ok=false →「未找到 adb」；null → 自动探测）。</summary>
    public string AdbPathDisplay => Env is null
        ? string.Empty
        : !Env.Ok ? "未找到 adb" : Env.Path ?? AdbPathAutoDetect;

    /// <summary>版本（env）。</summary>
    /// <summary>核心给的是 adb version 的首行（Android Debug Bridge version 1.0.41），只取版本号（对照原客户端只显示 1.0.41）。</summary>
    public string VersionDisplay => Env?.Version is { Length: > 0 } version
        ? version.Replace("Android Debug Bridge version ", string.Empty).Trim()
        : "—";

    /// <summary>来源 Tag（dict adb_source：手动指定 / 环境变量 / 系统路径）。</summary>
    public string SourceLabel => Env?.Source is null ? "—" : DictText.LabelOf(DictText.AdbSource, Env.Source);

    /// <summary>ok=false 时的警告文本（AdbEnv.error.message）。</summary>
    public string? EnvErrorText => Env is { Ok: false } ? Env.Error?.Message ?? "adb 不可用" : null;

    // —— 区块 B：通用 ——

    /// <summary>sidecar 日志路径（链接文案与目标一致）。</summary>
    [ObservableProperty]
    private string? _sidecarLogPath;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasErrorText))]
    private string? _errorText;

    /// <summary>错误可见（x:Bind 函数绑定用 bool）。</summary>
    public bool HasErrorText => ErrorText is not null;

    /// <summary>成功反馈（「已保存」/「已保存，下次启动生效」/「已更新，正在重新检测」）。</summary>
    [ObservableProperty]
    private string? _statusText;

    /// <summary>配置损坏警告（CFG_STORE_CORRUPT warning 信封；PageSpec §4.10 失败处理）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasStoreWarning))]
    private string? _storeWarning;

    public bool HasStoreWarning => StoreWarning is not null;

    /// <summary>上次选中的设备 serial（settings.get 的 lastSerial；弱引用，设备不在列表里时忽略，INV-04）。</summary>
    public string? LastSerial { get; private set; }

    /// <summary>当前设备变化时记忆：rememberLastDevice 开启才写入，关闭时清空。失败只写调试日志（记忆是附带功能，不打扰操作）。</summary>
    public async Task RememberDeviceAsync(string? serial)
    {
        if (!IsLoaded)
        {
            return;
        }

        try
        {
            var patch = new Dictionary<string, object?> { ["lastSerial"] = RememberLastDevice ? serial : null };
            var updated = await _client.RequestAsync<SettingsInfo>("settings.update", new { patch }).ConfigureAwait(true);
            LastSerial = updated.LastSerial;
        }
        catch (SidecarException)
        {
            // 写盘失败不影响当前设备切换
        }
    }

    /// <summary>记住上次选中的设备（ClientConfig.rememberLastDevice，默认开）。</summary>
    [ObservableProperty]
    private bool _rememberLastDevice = true;

    /// <summary>同步通道端口（空 = 每次随机；1–65535；下次启动生效）。</summary>
    [ObservableProperty]
    private string _hubPortText = string.Empty;

    /// <summary>通用卡保存进行中（重复触发禁用）。</summary>
    [ObservableProperty]
    private bool _isSavingGeneral;

    /// <summary>settings.get 已读取（读取前禁用保存）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSaveGeneral))]
    private bool _isLoaded;

    public bool CanSaveGeneral => IsLoaded && !IsSavingGeneral;

    /// <summary>hubPort 范围提示。</summary>
    public string HubPortHint
    {
        get
        {
            if (HubPortText.Length == 0)
            {
                return "留空 = 每次随机";
            }

            return int.TryParse(HubPortText, out var p) && p >= 1 && p <= 65535 ? string.Empty : "端口须为 1–65535";
        }
    }

    /// <summary>界面语言（v1 预设简体中文，禁用）。</summary>
    public const string LocaleLabel = "简体中文";
    public const string LocaleHint = "v1 预设简体中文，切换在后续版本提供";

    /// <summary>界面语言下拉的唯一选项（v1 预设，控件禁用）。</summary>
    public static readonly string[] LocaleOptions = [LocaleLabel];

    // —— 区块 C：同步通道 ——

    /// <summary>hub.status / event.hub。</summary>
    [ObservableProperty]
    private HubStatus? _hub;

    /// <summary>状态 Tag（listening → 监听中；stopped → 已停止）。</summary>
    public string HubStatusLabel => Hub?.Status switch
    {
        "listening" => "监听中",
        "stopped" => "已停止",
        null => "—",
        _ => Hub.Status,
    };

    /// <summary>端口（等宽；null →「—」）。</summary>
    public string HubPortDisplay => Hub?.Port?.ToString() ?? "—";

    /// <summary>在线代理数。</summary>
    public string HubConnectionsDisplay => Hub is null ? "—" : Hub.Connections.ToString();

    public const string HubHint = "AI 编码代理经 MCP 操作设备时，截图与命令会实时显示在活动流水。客户端未运行时代理仍可工作。";

    // —— 区块 D：关于 ——

    /// <summary>app.info。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(AboutVersion))]
    [NotifyPropertyChangedFor(nameof(AboutCoreVersion))]
    [NotifyPropertyChangedFor(nameof(AboutNodeVersion))]
    [NotifyPropertyChangedFor(nameof(AboutElectron))]
    [NotifyPropertyChangedFor(nameof(AboutPlatform))]
    private AppInfoModel? _about;

    public string AboutVersion => About?.Version ?? "—";

    public string AboutCoreVersion => About?.CoreVersion ?? "—";

    public string AboutNodeVersion => About?.NodeVersion ?? "—";

    /// <summary>WinUI3 客户端无 Electron（通道契约字段保留；值空 →「—」）。</summary>
    public string AboutElectron => string.IsNullOrEmpty(About?.Electron) ? "—" : About.Electron;

    public string AboutPlatform => About?.Platform switch
    {
        PlatformCodes.Win32 => "Windows",
        PlatformCodes.Darwin => "macOS",
        PlatformCodes.Linux => "Linux",
        null => "—",
        _ => About.Platform,
    };

    public IRelayCommand OpenLogCommand { get; }

    public IAsyncRelayCommand DetectEnvCommand { get; }

    public IAsyncRelayCommand RestoreAutoDetectCommand { get; }

    public IAsyncRelayCommand SaveGeneralCommand { get; }

    /// <summary>adb 路径选择器（View 注入本地 FileOpenPicker；dialog.* 不经 sidecar）。</summary>
    public Func<Task<string?>>? PickAdbPathAsync { get; set; }

    /// <summary>adb 路径变更确认（View 弹「修改 adb 路径会重启设备跟踪，并结束正在进行的日志与命令。继续？」）。</summary>
    public Func<Task<bool>>? ConfirmAdbPathChangeAsync { get; set; }

    public const string AdbPathAutoDetect = "自动探测";
    public const string AdbPathLabel = "adb 路径";
    public const string SidecarLogLabel = "sidecar 日志";
    public const string AdbPathChangeConfirm = "修改 adb 路径会重启设备跟踪，并结束正在进行的日志与命令。继续？";
    public const string RememberLastDeviceLabel = "记住上次选中的设备";
    public const string HubPortLabel = "同步通道端口";
    public const string StoreCorruptText = "配置文件损坏，已备份并重置为默认值";

    /// <summary>页面激活：settings.get、env.detect、hub.status、app.info 并行（PageSpec §4.10 加载行）。</summary>
    public async Task ActivateAsync(CancellationToken cancellationToken = default)
    {
        ErrorText = null;
        StatusText = null;
        StoreWarning = null;
        SidecarLogPath = _settings.SidecarLogPath;
        await Task.WhenAll(
            LoadSettingsAsync(cancellationToken),
            DetectEnvAsync(cancellationToken),
            LoadHubAsync(cancellationToken),
            LoadAboutAsync(cancellationToken)).ConfigureAwait(true);
    }

    /// <summary>settings.get（warning 信封：CFG_STORE_CORRUPT → 警告 + 默认值）。</summary>
    private async Task LoadSettingsAsync(CancellationToken cancellationToken)
    {
        try
        {
            var (info, warning) = await _client.RequestWithWarningAsync<SettingsInfo>("settings.get", null, cancellationToken).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                if (info is not null)
                {
                    RememberLastDevice = info.RememberLastDevice;
                    LastSerial = info.LastSerial;
                    HubPortText = info.HubPort?.ToString() ?? string.Empty;
                }

                StoreWarning = warning is { Code: "CFG_STORE_CORRUPT" } ? StoreCorruptText : null;
                IsLoaded = true;
                SaveGeneralCommand.NotifyCanExecuteChanged();
                OnPropertyChanged(nameof(HubPortHint));
                OnPropertyChanged(nameof(AdbPathDisplay));
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => ErrorText = Services.ErrorText.Of(e));
        }
    }

    /// <summary>env.detect（结果回显；另随 event.env 更新）。</summary>
    public async Task DetectEnvAsync(CancellationToken cancellationToken = default)
    {
        IsDetecting = true;
        OnPropertyChanged(nameof(IsDetecting));
        try
        {
            var env = await _client.RequestAsync<AdbEnv>("env.detect", null, cancellationToken).ConfigureAwait(true);
            ApplyEnv(env);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => ErrorText = Services.ErrorText.Of(e));
        }
        finally
        {
            _dispatcher.Post(() =>
            {
                IsDetecting = false;
                OnPropertyChanged(nameof(IsDetecting));
            });
        }
    }

    private async Task LoadHubAsync(CancellationToken cancellationToken)
    {
        try
        {
            var hub = await _client.RequestAsync<HubStatus>("hub.status", null, cancellationToken).ConfigureAwait(true);
            ApplyHub(hub);
        }
        catch (SidecarException)
        {
            // 状态占位「—」，不打断页面
        }
    }

    private async Task LoadAboutAsync(CancellationToken cancellationToken)
    {
        try
        {
            var about = await _client.RequestAsync<AppInfoModel>("app.info", null, cancellationToken).ConfigureAwait(true);
            _dispatcher.Post(() => About = about);
        }
        catch (SidecarException)
        {
            // 关于卡缺省「—」
        }
    }

    /// <summary>event.env 回显（adb 路径变更后核心重建，O-7）。</summary>
    private void ApplyEnvEvent(AdbEnv env) => ApplyEnv(env);

    private void ApplyEnv(AdbEnv env) => _dispatcher.Post(() =>
    {
        Env = env;
        OnPropertyChanged(nameof(AdbPathDisplay));
        OnPropertyChanged(nameof(VersionDisplay));
        OnPropertyChanged(nameof(SourceLabel));
        OnPropertyChanged(nameof(EnvErrorText));
    });

    /// <summary>event.hub 在线代理数联动。</summary>
    private void ApplyHubEvent(HubStatus hub) => ApplyHub(hub);

    private void ApplyHub(HubStatus hub) => _dispatcher.Post(() =>
    {
        Hub = hub;
        OnPropertyChanged(nameof(HubStatusLabel));
        OnPropertyChanged(nameof(HubPortDisplay));
        OnPropertyChanged(nameof(HubConnectionsDisplay));
    });

    private void OpenLog()
    {
        if (SidecarLogPath is not null)
        {
            _openPath(SidecarLogPath);
        }
    }

    /// <summary>「选择 adb 路径」（确认后 env.setAdbPath { adbPath }）。</summary>
    public async Task ChooseAdbPathAsync()
    {
        if (PickAdbPathAsync is null)
        {
            return;
        }

        var path = await PickAdbPathAsync().ConfigureAwait(true);
        if (string.IsNullOrEmpty(path))
        {
            return; // 取消
        }

        if (ConfirmAdbPathChangeAsync is not null && !await ConfirmAdbPathChangeAsync().ConfigureAwait(true))
        {
            return;
        }

        await SetAdbPathAsync(path).ConfigureAwait(true);
    }

    /// <summary>env.setAdbPath（含恢复自动探测 null）：O-7 重建核心 → 广播 event.env；SYS_ARG_INVALID →「文件不可用，未保存」。</summary>
    public async Task SetAdbPathAsync(string? adbPath)
    {
        ErrorText = null;
        StatusText = null;
        try
        {
            await _client.RequestAsync<AdbPathChangeResult>("env.setAdbPath", new { adbPath }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                StatusText = "已更新，正在重新检测";
                OnPropertyChanged(nameof(AdbPathDisplay));
            });
        }
        catch (SidecarException e) when (e.Code == "SYS_ARG_INVALID")
        {
            _dispatcher.Post(() => ErrorText = "文件不可用，未保存");
        }
        catch (SidecarException e) when (e.Code == "CFG_WRITE_FAILED")
        {
            _dispatcher.Post(() => ErrorText = "已切换，但未能保存");
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => ErrorText = Services.ErrorText.Of(e));
        }
    }

    /// <summary>通用卡保存：settings.update { patch { rememberLastDevice, hubPort } }（hubPort 变化下次启动生效）。</summary>
    private async Task SaveGeneralAsync()
    {
        ErrorText = null;
        StatusText = null;
        var portChanged = int.TryParse(HubPortText, out var port) && port >= 1 && port <= 65535;
        var patch = new Dictionary<string, object?>
        {
            ["rememberLastDevice"] = RememberLastDevice,
            ["hubPort"] = portChanged ? port : null,
        };
        IsSavingGeneral = true;
        SaveGeneralCommand.NotifyCanExecuteChanged();
        try
        {
            var updated = await _client.RequestAsync<SettingsInfo>("settings.update", new { patch }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                RememberLastDevice = updated.RememberLastDevice;
                HubPortText = updated.HubPort?.ToString() ?? string.Empty;
                StatusText = portChanged ? "已保存，下次启动生效" : "已保存";
                OnPropertyChanged(nameof(HubPortHint));
                IsSavingGeneral = false;
                SaveGeneralCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e) when (e.Code == "CFG_WRITE_FAILED")
        {
            _dispatcher.Post(() =>
            {
                ErrorText = "未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试";
                IsSavingGeneral = false;
                SaveGeneralCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                ErrorText = Services.ErrorText.Of(e);
                IsSavingGeneral = false;
                SaveGeneralCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>env.setAdbPath 响应 data：{ env: AdbEnv }（界面随 event.env 回显）。</summary>
    public sealed class AdbPathChangeResult
    {
        [System.Text.Json.Serialization.JsonPropertyName("env")]
        public object? Env { get; set; }
    }
}
