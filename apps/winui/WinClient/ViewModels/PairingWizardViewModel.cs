// 配对新设备向导 ViewModel（批次②，行为基准 device-console PageSpec §4.1 区块 C）：
// 四种方式（配对码 / 二维码 / TCP 端口 / 已知地址）；进度由 event.pairing 驱动；连接成功自动保存为已配对设备（UI-13）；
// 二维码：pair.prepare → QRCoder 渲染 → wireless.discover(services=['pairing'], mode='first', 120 s) 等待扫码（可取消、可改名重拼 uri）；
// 配对码配对成功后自动发现连接端口（services=['connect'], 5 s）→ 预填并自动连接；TCP 端口两步；已知地址一步（按端口推断连接方式）。
// 取消规则：waiting 可随时取消（discoverCancel）；pairing / connecting 不可取消（adb 15 s 自带超时）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

public partial class PairingWizardViewModel : ObservableObject
{
    public const int QrWaitTotalSeconds = 120;
    public const int DiscoverConnectTimeoutMs = 5000;
    public const int TcpipPortMin = 1024;
    public const int TcpipPortMax = 65535;
    public const string QrWaitUnavailableText = "无法监听局域网发现服务，可能被防火墙拦截。可以改用配对码方式";
    public const string QrWaitTimeoutText = "没有发现手机。请确认手机已扫码，并且和电脑在同一个 Wi-Fi";
    public const string ConnectPortHintAuto = "已自动找到连接端口";
    public const string ConnectPortHintManual = "没有自动找到连接端口，请输入手机 无线调试 主页面的端口";
    public const string TcpipStep2Hint = "设备会先消失再出现";
    public const string DirectModePairingHint = "手机「无线调试」主页面上显示的 IP 和端口。电脑之前和这台手机配对过（配对码或二维码）就能直接连";
    public const string DirectModeTcpipHint = "用数据线执行过「切换 TCP 端口」的设备。不用配对，端口固定（默认 5555），手机重启后要重新切换";

    private readonly ISidecarClient _client;
    private readonly DeviceListViewModel _devices;
    private readonly PairedDevicesViewModel _paired;
    private readonly IUiDispatcher _dispatcher;
    private readonly IQrCodeService _qr;
    private readonly Action<string>? _log;
    private readonly IDisposable _pairingSubscription;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    private string? _discoverId;
    private CancellationTokenSource? _waitCts;
    private string _qrPassword = string.Empty;

    /// <summary>二维码等待代际：改名重启 / 用户取消 / 关闭向导时递增，被取代的旧流程静默退出（复核 finding 3/4）。</summary>
    private int _qrWaitGeneration;

    public PairingWizardViewModel(
        ISidecarClient client,
        DeviceListViewModel devices,
        PairedDevicesViewModel paired,
        IUiDispatcher dispatcher,
        IQrCodeService qr,
        Action<string>? log = null,
        Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _client = client;
        _devices = devices;
        _paired = paired;
        _dispatcher = dispatcher;
        _qr = qr;
        _log = log;
        _delay = delay ?? ((t, ct) => Task.Delay(t, ct));
        _pairingSubscription = _client.PairingEvents.Subscribe(ApplyPairingEvent);
        StartCodePairCommand = new AsyncRelayCommand(StartCodePairAsync, () => !IsBusy);
        StartQrWaitCommand = new AsyncRelayCommand(StartQrWaitAsync, () => !IsBusy);
        CancelWaitCommand = new AsyncRelayCommand(CancelWaitAsync, () => IsWaiting);
        RestartQrWaitCommand = new AsyncRelayCommand(StartQrWaitAsync, () => !IsBusy);
        StartTcpipCommand = new AsyncRelayCommand(StartTcpipAsync, () => !IsBusy);
        StartDirectCommand = new AsyncRelayCommand(StartDirectAsync, () => !IsBusy);
        ConnectCommand = new AsyncRelayCommand(() => ConnectStep2Async(), () => !IsBusy && ConnectHost.Length > 0 && ConnectPortValue is >= 1 and <= 65535);
    }

    /// <summary>向导方式（Radio：配对码 / 二维码 / TCP 端口 / 已知地址；PageSpec §4.1 区块 C）。</summary>
    public enum WizardMethod
    {
        Code = 0,
        Qr = 1,
        Tcpip = 2,
        Direct = 3,
    }

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsMethodCode))]
    [NotifyPropertyChangedFor(nameof(IsMethodQr))]
    [NotifyPropertyChangedFor(nameof(IsMethodTcpip))]
    [NotifyPropertyChangedFor(nameof(IsMethodDirect))]
    private WizardMethod _method = WizardMethod.Code;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsStep2))]
    private int _step = 1;

    /// <summary>方式可见性（XAML 切换面板）。</summary>
    public bool IsMethodCode => Method == WizardMethod.Code;

    public bool IsMethodQr => Method == WizardMethod.Qr;

    public bool IsMethodTcpip => Method == WizardMethod.Tcpip;

    public bool IsMethodDirect => Method == WizardMethod.Direct;

    /// <summary>步骤 ② 可见（连接步骤；已知地址一步内完成）。</summary>
    public bool IsStep2 => Step == 2;

    /// <summary>倒计时文案（「等待手机扫码… 剩余 N 秒」，PageSpec §4.1 二维码 ①）。</summary>
    public string CountdownText => Countdown > 0 ? $"等待手机扫码… 剩余 {Countdown} 秒" : string.Empty;

    /// <summary>已知地址的连接方式选项（无线调试（配对）/ 无线（TCP 端口）；UI-15 默认按端口推断）。</summary>
    public IReadOnlyList<KeyCodeItem> DirectModes { get; } =
    [
        new KeyCodeItem(ConnectionModeCodes.WirelessPairing, DictText.LabelOf(DictText.ConnectionMode, ConnectionModeCodes.WirelessPairing)),
        new KeyCodeItem(ConnectionModeCodes.WirelessTcpip, DictText.LabelOf(DictText.ConnectionMode, ConnectionModeCodes.WirelessTcpip)),
    ];

    /// <summary>是否打开向导（页面上覆盖列表视图）。</summary>
    [ObservableProperty]
    private bool _isOpen;

    /// <summary>任一 invoke 进行中（触发控件 loading，PageSpec §6.2）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsWaiting))]
    private bool _isBusy;

    public bool IsWaiting => IsBusy && Method == WizardMethod.Qr && Step == 1;

    /// <summary>进行中按钮文案（「配对中…」「连接中…」等）。</summary>
    [ObservableProperty]
    private string _busyText = string.Empty;

    /// <summary>event.pairing 进度标签（pairing_status 字典文案）。</summary>
    [ObservableProperty]
    private string _progressText = string.Empty;

    /// <summary>错误 / 提示文案（错误码 → PageSpec §4.1 文案表）。</summary>
    [ObservableProperty]
    private string? _messageText;

    /// <summary>字段级提示（SYS_ARG_INVALID 场景）。</summary>
    [ObservableProperty]
    private string? _fieldError;

    // —— 配对码方式 ——
    [ObservableProperty]
    private string _host = string.Empty;

    [ObservableProperty]
    private string _pairPort = string.Empty;

    [ObservableProperty]
    private string _pairCode = string.Empty;

    // —— 二维码方式 ——
    /// <summary>二维码 PNG（白底；只在向导内存，关闭即清空——含配对密码不落盘不进流水）。</summary>
    [ObservableProperty]
    private byte[]? _qrPng;

    /// <summary>二维码名称（预填 pair.prepare 的 name；可改，安全化后重拼 uri 重新等待，UI-14）。</summary>
    [ObservableProperty]
    private string _qrName = string.Empty;

    /// <summary>倒计时「等待手机扫码… 剩余 N 秒」。</summary>
    [ObservableProperty]
    private int _countdown;

    /// <summary>防火墙提示下的「改用配对码」按钮可见。</summary>
    [ObservableProperty]
    private bool _showCodeSwitch;

    // —— 连接步骤（配对码 / 二维码共用；TCP 端口 / 已知地址部分复用） ——
    [ObservableProperty]
    private string _connectHost = string.Empty;

    [ObservableProperty]
    private string _connectPort = string.Empty;

    /// <summary>连接端口提示（自动发现命中 / 未命中）。</summary>
    [ObservableProperty]
    private string _connectPortHint = string.Empty;

    [ObservableProperty]
    private string _alias = string.Empty;

    // —— TCP 端口方式 ——
    /// <summary>USB 设备候选（transport=usb 且 state=device）。</summary>
    public ObservableCollection<Device> UsbDevices { get; } = [];

    [ObservableProperty]
    private Device? _selectedUsbDevice;

    [ObservableProperty]
    private string _tcpipPort = "5555";

    // —— 已知地址方式 ——
    [ObservableProperty]
    private string _directHost = string.Empty;

    [ObservableProperty]
    private string _directPort = string.Empty;

    /// <summary>连接方式（connection_mode：无线调试（配对）/ 无线（TCP 端口）；默认按端口推断 UI-15）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(DirectModeHint))]
    private string _directMode = ConnectionModeCodes.WirelessTcpip;

    /// <summary>已知地址说明行（随选项切换，PageSpec §4.1 已知地址行）。</summary>
    public string DirectModeHint => DirectMode == ConnectionModeCodes.WirelessPairing ? DirectModePairingHint : DirectModeTcpipHint;

    /// <summary>连接端口（1–65535 才有效；ConnectCommand 可用条件）。</summary>
    public int? ConnectPortValue => int.TryParse(ConnectPort, out var p) && p >= 1 && p <= 65535 ? p : null;

    public IAsyncRelayCommand StartCodePairCommand { get; }

    public IAsyncRelayCommand StartQrWaitCommand { get; }

    public IAsyncRelayCommand CancelWaitCommand { get; }

    public IAsyncRelayCommand RestartQrWaitCommand { get; }

    public IAsyncRelayCommand StartTcpipCommand { get; }

    public IAsyncRelayCommand StartDirectCommand { get; }

    public IAsyncRelayCommand ConnectCommand { get; }

    /// <summary>二维码材料已就绪（等待扫码中）。</summary>
    public bool HasQr => QrPng is { Length: > 0 };

    partial void OnQrPngChanged(byte[]? value) => OnPropertyChanged(nameof(HasQr));

    // —— 对话框承载所需的派生状态（对照原客户端 PairDeviceDialog 的 primaryText / stepTitles / back）——

    /// <summary>提示条色调（错误 / 提示 / 成功）。</summary>
    [ObservableProperty]
    private NoticeTone _messageTone = NoticeTone.None;

    /// <summary>有提示文案。</summary>
    public bool HasMessage => !string.IsNullOrEmpty(MessageText);

    /// <summary>连接成功文案（PageSpec §4.1 末行）。</summary>
    public const string ConnectedText = "已连接，设备出现在列表中";

    /// <summary>已发请求但设备未上线文案。</summary>
    public const string ConnectedPendingText = "已发送连接请求，设备尚未上线，稍后自动刷新";

    /// <summary>步骤标题：配对码 = 配对 / 连接；二维码 = 扫码配对 / 连接；TCP 端口 = 切换端口 / 连接；已知地址 = 连接。</summary>
    public IReadOnlyList<string> StepTitles => Method switch
    {
        WizardMethod.Qr => ["扫码配对", "连接"],
        WizardMethod.Tcpip => ["切换端口", "连接"],
        WizardMethod.Direct => ["连接"],
        _ => ["配对", "连接"],
    };

    /// <summary>步骤状态（index 从 0 起）：已完成 / 当前（进行中或出错）/ 等待。</summary>
    public StepState StepStateOf(int index)
    {
        var current = Step - 1;
        if (index < current)
        {
            return StepState.Finish;
        }

        if (index > current)
        {
            return StepState.Wait;
        }

        if (MessageTone == NoticeTone.Error)
        {
            return StepState.Error;
        }

        return IsBusy || IsWaiting ? StepState.Process : StepState.Wait;
    }

    /// <summary>主按钮文案（配对 / 配对中… / 切换端口 / 连接 / 取消等待 / 重新等待 …）。</summary>
    public string PrimaryText
    {
        get
        {
            if (Method == WizardMethod.Qr && Step == 1)
            {
                if (IsWaiting)
                {
                    return "取消等待";
                }

                return IsBusy ? (QrPng is { Length: > 0 } ? "配对" : "处理中…") : "重新等待";
            }

            if (Step == 1)
            {
                return IsBusy ? BusyText : Method switch
                {
                    WizardMethod.Code => "配对",
                    WizardMethod.Tcpip => "切换端口",
                    _ => "连接",
                };
            }

            if (IsBusy)
            {
                return ProgressText == DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Discovering) ? "发现端口中…" : "连接中…";
            }

            return "连接";
        }
    }

    /// <summary>主按钮可用（二维码等待步的「取消等待」随时可点）。</summary>
    public bool PrimaryEnabled => Method == WizardMethod.Qr && Step == 1 ? true : Step == 2 ? ConnectCommand.CanExecute(null) : !IsBusy;

    /// <summary>「上一步」可见：第 ② 步、非二维码、非进行中。</summary>
    public bool ShowBack => Step == 2 && Method != WizardMethod.Qr && !IsBusy;

    /// <summary>上一步：回到第 ① 步（方式与已填字段保留）。</summary>
    public void Back()
    {
        if (!ShowBack)
        {
            return;
        }

        Step = 1;
        FieldError = null;
        MessageText = null;
        ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Idle);
    }

    /// <summary>主按钮动作：二维码等待步 = 取消等待 / 重新等待；第 ① 步按方式；第 ② 步连接。</summary>
    public Task PrimaryAsync() => Method == WizardMethod.Qr && Step == 1
        ? (IsWaiting ? CancelWaitAsync() : StartQrWaitCommand.ExecuteAsync(null))
        : Step == 2
            ? ConnectCommand.ExecuteAsync(null)
            : Method == WizardMethod.Code
                ? StartCodePairCommand.ExecuteAsync(null)
                : Method == WizardMethod.Tcpip
                    ? StartTcpipCommand.ExecuteAsync(null)
                    : StartDirectCommand.ExecuteAsync(null);

    partial void OnMessageTextChanged(string? value)
    {
        MessageTone = value is null
            ? NoticeTone.None
            : value == QrWaitUnavailableText || value == QrWaitTimeoutText || value == TcpipStep2Hint
                ? NoticeTone.Warning
                : value == ConnectedText || value == ConnectedPendingText
                    ? NoticeTone.Success
                    : NoticeTone.Error;
        OnPropertyChanged(nameof(HasMessage));
        NotifySteps();
    }

    partial void OnMethodChanged(WizardMethod value)
    {
        NotifySteps();
        NotifyPrimary();
        OnPropertyChanged(nameof(MethodTagText));
        OnPropertyChanged(nameof(HasNoUsbDevice));
    }

    partial void OnStepChanged(int value)
    {
        NotifySteps();
        NotifyPrimary();
    }

    partial void OnIsBusyChanged(bool value)
    {
        NotifySteps();
        NotifyPrimary();
    }

    private void NotifySteps()
    {
        OnPropertyChanged(nameof(StepTitles));
        OnPropertyChanged(nameof(StepStamp));
        OnPropertyChanged(nameof(ShowFirstStep));
        OnPropertyChanged(nameof(ShowConnectForm));
    }

    private void NotifyPrimary()
    {
        OnPropertyChanged(nameof(PrimaryText));
        OnPropertyChanged(nameof(PrimaryEnabled));
        OnPropertyChanged(nameof(ShowBack));
    }

    /// <summary>步骤状态版本号（任一影响因素变化即通知；对话框内容据此重画步骤胶囊）。</summary>
    public int StepStamp => (Step * 4) + (int)Method + (IsBusy ? 64 : 0) + ((int)MessageTone * 256);

    /// <summary>第 ① 步表单可见（配对码 / 二维码 / TCP 端口）。</summary>
    public bool ShowFirstStep => Step == 1;

    /// <summary>第 ② 步连接表单可见（配对码 / 二维码 / TCP 端口共用）。</summary>
    public bool ShowConnectForm => Step == 2;

    /// <summary>进度文案（pairing_status；空 = 未开始）。</summary>
    public string ProgressLabel => string.IsNullOrEmpty(ProgressText)
        ? DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Idle)
        : ProgressText;

    /// <summary>进度行的方式标签（只标配对码 / 二维码两种配对方式；TCP 端口 / 已知地址为空）。</summary>
    public string MethodTagText => Method switch
    {
        WizardMethod.Code => "配对码",
        WizardMethod.Qr => "二维码",
        _ => string.Empty,
    };

    /// <summary>没有可切换的 USB 设备（TCP 端口方式提示）。</summary>
    public bool HasNoUsbDevice => Method == WizardMethod.Tcpip && UsbDevices.Count == 0;

    partial void OnProgressTextChanged(string value)
    {
        OnPropertyChanged(nameof(ProgressLabel));
    }

    /// <summary>打开向导（进入方式选择；二维码方式进入即 prepare + 等待）。</summary>
    public async Task OpenAsync(WizardMethod method)
    {
        IsOpen = true;
        MessageText = null;
        FieldError = null;
        ShowCodeSwitch = false;
        await SetMethodAsync(method).ConfigureAwait(true);
    }

    /// <summary>切换方式（Radio）：重置步骤与方式字段；二维码即取材料并等待。</summary>
    public async Task SetMethodAsync(WizardMethod method)
    {
        Method = method;
        Step = 1;
        MessageText = null;
        FieldError = null;
        ShowCodeSwitch = false;
        QrPng = null;
        Countdown = 0;
        ConnectPortHint = string.Empty;
        if (method == WizardMethod.Tcpip)
        {
            RefreshUsbDevices();
        }
        else if (method == WizardMethod.Direct)
        {
            // 默认按端口推断（UI-15）：5555 → 无线（TCP 端口），否则 → 无线调试（配对）
            DirectMode = int.TryParse(DirectPort, out var p) && p == 5555 ? ConnectionModeCodes.WirelessTcpip : ConnectionModeCodes.WirelessPairing;
            OnPropertyChanged(nameof(DirectModeHint));
        }
        else if (method == WizardMethod.Qr)
        {
            await StartQrWaitAsync().ConfigureAwait(true);
        }
    }

    /// <summary>关闭向导（waiting 时自动 discoverCancel；销毁即清空二维码材料，PageSpec §6.2）。</summary>
    public async Task CloseAsync()
    {
        _qrWaitGeneration++; // 关闭后旧流程静默退出
        if (IsWaiting && _discoverId is not null)
        {
            await CancelDiscoverAsync().ConfigureAwait(true);
        }

        IsOpen = false;
        QrPng = null;
        _qrPassword = string.Empty;
        QrName = string.Empty;
        _waitCts?.Cancel();
    }

    /// <summary>已知地址：端口输入联动默认连接方式（UI-15 推断；用户仍可用 Select 改）。</summary>
    public void OnDirectPortChanged()
    {
        if (int.TryParse(DirectPort, out var p))
        {
            DirectMode = p == 5555 ? ConnectionModeCodes.WirelessTcpip : ConnectionModeCodes.WirelessPairing;
        }
    }

    /// <summary>二维码改名（UI-14）：同一密码重新拼 uri 并重新开始等待。
    /// 等待进行中时作废旧等待（代际递增 + 本地取消，旧流程静默退出）并由本方接管状态后重启。</summary>
    public async Task RenameQrAsync(string newName)
    {
        QrName = newName;
        if (Method != WizardMethod.Qr || _qrPassword.Length == 0)
        {
            return;
        }

        if (IsWaiting)
        {
            _qrWaitGeneration++;
            await CancelDiscoverAsync().ConfigureAwait(true);
            _waitCts?.Cancel();
            IsBusy = false; // 旧流程已被静默化，状态由本方接管后重启
            await StartQrWaitAsync().ConfigureAwait(true);
            return;
        }

        if (!IsBusy)
        {
            await StartQrWaitAsync().ConfigureAwait(true);
        }
    }

    /// <summary>配对码方式 ① 配对：pair.start { host, port, code } → 自动发现连接端口 → 步骤 ②。</summary>
    private async Task StartCodePairAsync()
    {
        if (IsBusy)
        {
            return;
        }

        FieldError = null;
        MessageText = null;
        var host = Host.Trim();
        if (host.Length == 0 || !int.TryParse(PairPort, out var port) || port < 1 || port > 65535)
        {
            FieldError = "IP 地址与配对端口（1–65535）必填";
            return;
        }

        if (PairCode.Length != 6 || !PairCode.All(char.IsDigit))
        {
            FieldError = "配对码为 6 位数字";
            return;
        }

        IsBusy = true;
        BusyText = "配对中…";
        try
        {
            await _client.RequestAsync<PairResult>("pair.start", new { host, port, code = PairCode }).ConfigureAwait(true);
            _dispatcher.Post(() => ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Paired));
            await EnterConnectStepAsync(host).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                MessageText = PairErrorText(e);
                IsBusy = false;
                BusyText = string.Empty;
            });
            return;
        }

        _dispatcher.Post(() =>
        {
            IsBusy = false;
            BusyText = string.Empty;
        });
    }

    /// <summary>二维码方式 ①：pair.prepare → 渲染二维码 → wireless.discover（等待扫码，120 s）→ 自动 pair.start。
    /// 共享状态写入前核对代际；被改名重启 / 用户取消取代的旧流程静默退出（UI-14、复核 finding 3/4）。</summary>
    private async Task StartQrWaitAsync()
    {
        if (IsBusy)
        {
            return;
        }

        var gen = ++_qrWaitGeneration;
        MessageText = null;
        FieldError = null;
        ShowCodeSwitch = false;
        IsBusy = true;
        BusyText = "等待手机扫码…";
        try
        {
            var prepare = await _client.RequestAsync<PairPrepareResult>("pair.prepare", null).ConfigureAwait(true);
            if (gen != _qrWaitGeneration)
            {
                return;
            }

            _qrPassword = prepare.Password;
            var name = SanitizeQrName(QrName.Length > 0 ? QrName : prepare.Name);
            QrName = name;
            _dispatcher.Post(() =>
            {
                QrPng = _qr.RenderPng(BuildQrUri(name, _qrPassword));
            });

            var discovered = await DiscoverPairingServiceAsync(gen).ConfigureAwait(true);
            if (gen != _qrWaitGeneration)
            {
                return; // 已被改名重启 / 取消取代：静默退出，不改共享状态
            }

            if (discovered is null)
            {
                // 等待结束（超时 / 取消 / 不可用）——提示已在 DiscoverPairingServiceAsync 设置
                _dispatcher.Post(() =>
                {
                    IsBusy = false;
                    BusyText = string.Empty;
                });
                return;
            }

            // 发现配对服务 → 自动 pair.start（code = 二维码密码）
            _dispatcher.Post(() => ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Pairing));
            await _client.RequestAsync<PairResult>("pair.start", new
            {
                host = discovered.Host,
                port = discovered.Port,
                code = _qrPassword,
            }).ConfigureAwait(true);
            if (gen != _qrWaitGeneration)
            {
                return;
            }

            _dispatcher.Post(() => ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Paired));
            await EnterConnectStepAsync(discovered.Host).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            if (gen != _qrWaitGeneration)
            {
                return;
            }

            _dispatcher.Post(() =>
            {
                MessageText = PairErrorText(e);
                IsBusy = false;
                BusyText = string.Empty;
            });
            return;
        }

        if (gen == _qrWaitGeneration)
        {
            _dispatcher.Post(() =>
            {
                IsBusy = false;
                BusyText = string.Empty;
            });
        }
    }

    /// <summary>等待扫码（可取消）：广播 waiting 事件 + 本地 120 s 倒计时；返回命中的配对服务。
    /// gen 不再是当前代际时不写任何共享状态（MessageText / Countdown / 事件文案），旧流程静默退出。</summary>
    private async Task<MdnsService?> DiscoverPairingServiceAsync(int gen)
    {
        _discoverId = $"wiz_{Guid.NewGuid():N}";
        var id = _discoverId;
        var cts = new CancellationTokenSource();
        _waitCts = cts;
        _dispatcher.Post(() =>
        {
            if (gen == _qrWaitGeneration)
            {
                Countdown = QrWaitTotalSeconds;
                ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Waiting);
            }
        });

        var discoverTask = _client.RequestAsync<DiscoverResult>(
            "wireless.discover",
            new { id, services = new[] { "pairing" }, mode = "first", timeoutMs = QrWaitTotalSeconds * 1000 },
            cancellationToken: cts.Token,
            timeout: TimeSpan.FromSeconds(QrWaitTotalSeconds + 15));
        var countdownTask = RunCountdownAsync(gen, cts.Token);
        try
        {
            await Task.WhenAny(discoverTask, countdownTask).ConfigureAwait(true);
            if (gen != _qrWaitGeneration)
            {
                return null; // 被改名重启 / 用户取消取代：静默退出，不写超时文案
            }

            if (discoverTask.IsCompleted)
            {
                var result = await discoverTask.ConfigureAwait(true);
                if (result.Unavailable)
                {
                    _dispatcher.Post(() =>
                    {
                        MessageText = QrWaitUnavailableText;
                        ShowCodeSwitch = true;
                    });
                    return null;
                }

                var service = result.Services.FirstOrDefault(s => s.ServiceType == "pairing");
                if (service is null)
                {
                    _dispatcher.Post(() => MessageText = QrWaitTimeoutText);
                    return null;
                }

                return service;
            }

            // 倒计时先结束（理论上 discover 应先行返回）：按超时提示
            await CancelDiscoverAsync().ConfigureAwait(true);
            _dispatcher.Post(() => MessageText = QrWaitTimeoutText);
            return null;
        }
        catch (OperationCanceledException)
        {
            // 用户取消 / 改名重启：静默（状态由取消方 / 新一轮等待接管）
            return null;
        }
        catch (SidecarException e)
        {
            if (gen != _qrWaitGeneration)
            {
                return null;
            }

            _log?.Invoke($"wireless.discover 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
            _dispatcher.Post(() => MessageText = ErrorText.Of(e));
            return null;
        }
        finally
        {
            if (_waitCts == cts)
            {
                _waitCts = null;
            }

            cts.Dispose();
            _dispatcher.Post(() =>
            {
                if (gen == _qrWaitGeneration)
                {
                    Countdown = 0;
                }
            });
            GC.KeepAlive(countdownTask);
        }
    }

    private async Task RunCountdownAsync(int gen, CancellationToken ct)
    {
        while (Countdown > 0 && !ct.IsCancellationRequested && gen == _qrWaitGeneration)
        {
            await _delay(TimeSpan.FromSeconds(1), ct).ConfigureAwait(true);
            if (gen != _qrWaitGeneration)
            {
                return;
            }

            var next = Countdown - 1;
            _dispatcher.Post(() => Countdown = next);
        }
    }

    /// <summary>用户点「取消等待」：wireless.discoverCancel（幂等）+ 代际递增使旧流程静默，
    /// 回到 idle（PageSpec §4.1 取消规则；复核 finding 4——取消后不得再出现超时文案）。</summary>
    public async Task CancelWaitAsync()
    {
        _qrWaitGeneration++;
        await CancelDiscoverAsync().ConfigureAwait(true);
        _waitCts?.Cancel();
        IsBusy = false;
        BusyText = string.Empty;
        Countdown = 0;
        ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Idle);
    }

    private async Task CancelDiscoverAsync()
    {
        var id = _discoverId;
        if (id is null)
        {
            return;
        }

        _discoverId = null;
        try
        {
            await _client.RequestAsync<DiscoverCancelResult>("wireless.discoverCancel", new { id }).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"wireless.discoverCancel 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
        }
    }

    /// <summary>二维码名称安全化（IPC 契约 3.4.3：只保留字母 / 数字 / - / .，其余替换为 -；不含字母 / 数字取 adbdeck；≤ 32）。</summary>
    public static string SanitizeQrName(string input)
    {
        var chars = input.Trim().Select(c => char.IsAsciiLetterOrDigit(c) || c == '-' || c == '.' ? c : '-').Take(32).ToArray();
        var name = new string(chars);
        return name.Any(char.IsAsciiLetterOrDigit) ? name : "adbdeck";
    }

    private static string BuildQrUri(string name, string password) => $"WIFI:T:ADB;S:{name};P:{password};;";

    /// <summary>配对步骤 ②（配对码 / 二维码共用）：预填 IP → 自动发现连接端口（5 s，PageSpec §4.1）。</summary>
    private async Task EnterConnectStepAsync(string host)
    {
        _dispatcher.Post(() =>
        {
            ConnectHost = host;
            ConnectPort = string.Empty;
            ConnectPortHint = string.Empty;
            Alias = string.Empty;
            Step = 2;
            ProgressText = DictText.LabelOf(DictText.PairingStatus, PairingStatusCodes.Discovering);
        });
        var id = $"wiz_{Guid.NewGuid():N}";
        try
        {
            var result = await _client.RequestAsync<DiscoverResult>(
                "wireless.discover",
                new { id, services = new[] { "connect" }, timeoutMs = DiscoverConnectTimeoutMs },
                timeout: TimeSpan.FromSeconds(15)).ConfigureAwait(true);
            var service = result.Services.FirstOrDefault(s => s.ServiceType == "connect" && s.Host == host)
                ?? result.Services.FirstOrDefault(s => s.ServiceType == "connect");
            if (service is not null)
            {
                _dispatcher.Post(() =>
                {
                    ConnectPort = service.Port.ToString();
                    ConnectPortHint = ConnectPortHintAuto;
                });
                // 取到 → 预填端口并自动继续连接（PageSpec §4.1 配对码 ②；绕过 IsBusy 守卫——配对步骤尚在进行）
                await ConnectStep2Async(autoContinue: true).ConfigureAwait(true);
                return;
            }

            _dispatcher.Post(() =>
            {
                ConnectPortHint = ConnectPortHintManual;
                ProgressText = string.Empty;
            });
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"发现连接端口失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
            _dispatcher.Post(() =>
            {
                ConnectPortHint = ConnectPortHintManual;
                ProgressText = string.Empty;
            });
        }
    }

    /// <summary>TCP 端口方式 ①：devices.tcpip { serial, port } → 步骤 ②。</summary>
    private async Task StartTcpipAsync()
    {
        if (IsBusy)
        {
            return;
        }

        var serial = SelectedUsbDevice?.Serial;
        if (serial is null || !int.TryParse(TcpipPort, out var port) || port < TcpipPortMin || port > TcpipPortMax)
        {
            FieldError = $"端口须在 {TcpipPortMin}–{TcpipPortMax}";
            return;
        }

        IsBusy = true;
        BusyText = "切换中…";
        MessageText = null;
        try
        {
            var result = await _client.RequestAsync<TcpipResult>("devices.tcpip", new { serial, port }, timeout: TimeSpan.FromSeconds(30)).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                IsBusy = false;
                BusyText = string.Empty;
                ConnectHost = result.Serial.Split(':')[0];
                ConnectPort = result.Port.ToString();
                ConnectPortHint = string.Empty;
                Alias = string.Empty;
                Step = 2;
                MessageText = TcpipStep2Hint;
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                MessageText = TcpipErrorText(e);
                IsBusy = false;
                BusyText = string.Empty;
            });
        }
    }

    /// <summary>已知地址方式（一步）：devices.connect → 自动保存。</summary>
    private async Task StartDirectAsync()
    {
        if (IsBusy)
        {
            return;
        }

        var host = DirectHost.Trim();
        if (host.Length == 0 || !int.TryParse(DirectPort, out var port) || port < 1 || port > 65535)
        {
            FieldError = "IP 地址必填，端口须为 1–65535";
            return;
        }

        IsBusy = true;
        BusyText = "连接中…";
        MessageText = null;
        try
        {
            var result = await _client.RequestAsync<ConnectResult>("devices.connect", new { host, port }).ConfigureAwait(true);
            _dispatcher.Post(() => ProgressText = string.Empty);
            await SaveAndFinishAsync(host, port, DirectMode, pairedAt: null, connectResult: result).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                MessageText = ConnectErrorText(e);
                IsBusy = false;
                BusyText = string.Empty;
            });
            return;
        }

        _dispatcher.Post(() =>
        {
            IsBusy = false;
            BusyText = string.Empty;
        });
    }

    /// <summary>步骤 ② 连接（配对码 / 二维码 / TCP 端口共用）：devices.connect → pairedDevices.save（自动保存，UI-13）。
    /// autoContinue：配对成功后自动发现到端口的续接（此时配对步骤仍持 IsBusy，放行）。</summary>
    private async Task ConnectStep2Async(bool autoContinue = false)
    {
        if (IsBusy && !autoContinue)
        {
            return;
        }

        var host = ConnectHost.Trim();
        var port = ConnectPortValue;
        if (host.Length == 0 || port is null)
        {
            FieldError = "IP 地址必填，端口须为 1–65535";
            return;
        }

        IsBusy = true;
        BusyText = "连接中…";
        FieldError = null;
        try
        {
            var result = await _client.RequestAsync<ConnectResult>("devices.connect", new { host, port }).ConfigureAwait(true);
            // 配对（码 / 二维码）→ wireless_pairing 且记录配对时间；TCP 端口方式 → wireless_tcpip（pairedAt 不传）
            var mode = Method == WizardMethod.Tcpip ? ConnectionModeCodes.WirelessTcpip : ConnectionModeCodes.WirelessPairing;
            var pairedAt = mode == ConnectionModeCodes.WirelessPairing ? DateTime.Now.ToString("O") : null;
            await SaveAndFinishAsync(host, port.Value, mode, pairedAt, result).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                MessageText = ConnectErrorText(e);
                IsBusy = false;
                BusyText = string.Empty;
            });
            return;
        }

        _dispatcher.Post(() =>
        {
            IsBusy = false;
            BusyText = string.Empty;
        });
    }

    /// <summary>连接成功收尾：自动保存（upsert）→ 刷新设备与已配对列表 → 设为当前设备；保存失败只 warning（UI-13 / PageSpec §4.1 自动保存行）。</summary>
    private async Task SaveAndFinishAsync(string host, int port, string connectionMode, string? pairedAt, ConnectResult connectResult)
    {
        // alias 空时取设备型号（PageSpec §4.1 配对码 ②）
        await _devices.RefreshAsync().ConfigureAwait(true);
        var serial = connectResult.Serial;
        var model = _devices.Devices.FirstOrDefault(d => d.Serial == serial)?.Device.Model;
        var alias = Alias.Trim();
        try
        {
            var payload = new Dictionary<string, object?>
            {
                ["host"] = host,
                ["port"] = port,
                ["connectionMode"] = connectionMode,
                ["alias"] = alias.Length > 0 ? alias : (model is { Length: > 0 } ? model : null),
            };
            if (pairedAt is not null)
            {
                payload["pairedAt"] = pairedAt;
            }

            await _client.RequestAsync<PairedDevice>("pairedDevices.save", payload).ConfigureAwait(true);
            _dispatcher.Post(async () => await _paired.LoadAsync().ConfigureAwait(true));
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"pairedDevices.save 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
            _dispatcher.Post(() => MessageText = $"设备已连接，但没能保存到已配对设备：{ErrorText.Of(e)}");
        }

        _dispatcher.Post(async () =>
        {
            // 设为当前设备（PageSpec §4.1 区块 B 连接行 / 已连接，设备出现在列表中）
            var device = _devices.Devices.FirstOrDefault(d => d.Serial == serial);
            if (device is not null)
            {
                _devices.SelectedDevice = device.Device;
            }

            // 成功文案：未达 device 时提示稍后自动刷新（PageSpec §4.1 末行）
            MessageText = connectResult.State == DeviceStateCodes.Device ? ConnectedText : ConnectedPendingText;
            Step = 1;
            IsOpen = false;
            await _paired.LoadAsync().ConfigureAwait(true);
        });
    }

    /// <summary>USB 设备候选刷新（transport=usb 且 state=device，PageSpec §4.1 TCP 端口 ①）。</summary>
    public void RefreshUsbDevices()
    {
        UsbDevices.Clear();
        foreach (var row in _devices.Devices.Where(d => d.Device.Transport == DeviceTransportCodes.Usb && DictText.IsOnline(d.Device.State)))
        {
            UsbDevices.Add(row.Device);
        }

        SelectedUsbDevice = UsbDevices.FirstOrDefault();
        OnPropertyChanged(nameof(HasNoUsbDevice));
    }

    /// <summary>event.pairing 进度驱动（PageSpec §4.1：向导打开期间订阅）。</summary>
    public void ApplyPairingEvent(PairingEvent e)
    {
        _dispatcher.Post(() =>
        {
            ProgressText = DictText.LabelOf(DictText.PairingStatus, e.State);
            if (e.State == PairingStatusCodes.Failed && e.Error is not null)
            {
                MessageText = $"{e.Error.Message}（{e.Error.Code}）";
            }
        });
    }

    /// <summary>配对错误文案（PageSpec §4.1 场景表）。</summary>
    private static string PairErrorText(SidecarException e) => e.Code switch
    {
        "DEV_PAIR_CODE_INVALID" => "配对码不对。核对手机上的六位数字后重试",
        "DEV_PAIR_TIMEOUT" => "配对超时（15 秒无响应）。确认手机和电脑在同一个 Wi-Fi",
        "DEV_PAIR_UNREACHABLE" => "连不上配对地址。确认同一个 Wi-Fi、手机已开启无线调试",
        "DEV_PAIR_BUSY" => "已有一次配对正在进行，等它结束再试",
        "SYS_ARG_INVALID" => "输入有误：" + e.Message,
        _ => ErrorText.Of(e),
    };

    /// <summary>连接错误文案（PageSpec §4.1 连接场景表）。</summary>
    private static string ConnectErrorText(SidecarException e) => e.Code switch
    {
        "DEV_CONNECT_FAILED" => "连接失败。核对地址和端口；没配对过的设备要先配对",
        "DEV_CONNECT_UNPAIRED" => "这台设备还没配对，先完成配对再连接",
        "DEV_CONNECT_TIMEOUT" => "连接超时（15 秒）。确认手机 Wi-Fi 已开启",
        _ => ErrorText.Of(e),
    };

    /// <summary>切换端口错误文案（PageSpec §4.1 切换端口场景表）。</summary>
    private static string TcpipErrorText(SidecarException e) => e.Code switch
    {
        "DEV_TCPIP_NOT_USB" => "只能对已授权的 USB 设备切换端口",
        "DEV_TCPIP_FAILED" => "切换失败：" + e.Message,
        "DEV_TCPIP_REAPPEAR_TIMEOUT" => "设备没有以无线方式重新出现。确认手机 IP 后用「已知地址」",
        _ => ErrorText.Of(e),
    };
}
