// 控制台页 ViewModel（批次②，行为基准 device-console PageSpec §4.3）：
// 截图画布（screen.capture）+ 触控手势（tap / swipe，坐标换算在 VM 可单测）+ 输入面板（文字 / 按键）
// + 设备门控（state ≠ device 横幅禁用）+ 自动刷新（默认开；输入成功后立即截图）+ 本地保存截图。

using System.Text;
using System.Threading;
using Adbdeck.WinClient.Helpers;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>保存截图的本地承载（FileSavePicker + 写文件；替代 ipc:screen.save 的主进程职责）。</summary>
public interface IScreenshotSaver
{
    /// <summary>选定保存路径（null = 用户取消）；由 View 注入窗口句柄弹窗。</summary>
    Task<string?> PickSavePathAsync(string suggestedName);

    /// <summary>写 PNG 字节。失败 → SCR_SAVE_FAILED 文案。</summary>
    Task<bool> WritePngAsync(string path, byte[] png);
}

/// <summary>android_keycode 下拉项（code + 中文标签，dict.ts 同源）。</summary>
public sealed record KeyCodeItem(string Code, string Label);

public partial class ConsoleViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private readonly IScreenshotSaver? _saver;
    private CancellationTokenSource? _captureCts;
    private readonly IDisposable? _activitySubscription;

    public ConsoleViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher, IScreenshotSaver? saver = null)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _saver = saver;
        CaptureCommand = new AsyncRelayCommand(CaptureAsync, () => !IsCapturing && HasUsableDevice);
        CancelCommand = new RelayCommand(Cancel, () => IsCapturing);
        SaveCommand = new AsyncRelayCommand(SaveAsync, () => HasImage && !IsSaving);
        SendTextCommand = new AsyncRelayCommand(SendTextAsync, () => CanSendText && HasUsableDevice && !IsSendingInput);
        SendKeyCommand = new AsyncRelayCommand(SendKeyAsync, () => CanSendKey && HasUsableDevice && !IsSendingInput);
        _activitySubscription = _client.ActivityEvents.Subscribe(ApplyActivityEvent);
    }

    /// <summary>状态机：Idle → Capturing → Ok / Failed（取消回 Idle）。批次②：设备门控并进可用条件。</summary>
    public enum CaptureState
    {
        Idle,
        Capturing,
        Ok,
        Failed,
    }

    [ObservableProperty]
    private CaptureState _state = CaptureState.Idle;

    /// <summary>PNG 字节（View 解码为 ImageSource，code-behind 只做接线）。</summary>
    [ObservableProperty]
    private byte[]? _pngBytes;

    [ObservableProperty]
    private int _imageWidth;

    [ObservableProperty]
    private int _imageHeight;

    /// <summary>失败文案（错误码透传后的用户文案；空 = 无失败态）。</summary>
    [ObservableProperty]
    private string? _failureText;

    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>自动刷新（PageSpec §4.3：Switch 默认开；点按 / 滑动 / 输入成功后立即 screen.capture）。</summary>
    [ObservableProperty]
    private bool _autoRefresh = true;

    /// <summary>输入面板文本。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSendText))]
    [NotifyPropertyChangedFor(nameof(TextHint))]
    private string _inputText = string.Empty;

    /// <summary>按键选择（更多按键下拉的 android_keycode code；空 = 未选）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSendKey))]
    private string? _selectedKey;

    /// <summary>键码输入（0–300 的数字字符串；空 = 未填）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanSendKey))]
    [NotifyPropertyChangedFor(nameof(KeyCodeHint))]
    private string _keyCodeText = string.Empty;

    /// <summary>输入面板操作反馈（成功清空输入 / 失败文案）。</summary>
    [ObservableProperty]
    private string? _inputStatus;

    /// <summary>悬停坐标读数（画布鼠标位置 → 屏幕坐标，PageSpec §4.3；v1 状态行呈现，不做浮层）。</summary>
    [ObservableProperty]
    private string _hoverText = string.Empty;

    /// <summary>输入执行中（重复触发禁用，PageSpec §6.2）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsSaving))]
    private bool _isSendingInput;

    /// <summary>本地保存进行中。</summary>
    [ObservableProperty]
    private bool _isSaving;

    /// <summary>保存结果文案（「已保存到 <path>」；取消无提示）。</summary>
    [ObservableProperty]
    private string? _saveStatus;

    public bool IsCapturing => State == CaptureState.Capturing;

    public bool IsFailed => State == CaptureState.Failed;

    public bool HasImage => PngBytes is { Length: > 0 };

    /// <summary>当前设备 state=device 才可操作（PageSpec §6.2 门控）。</summary>
    public bool HasUsableDevice => DeviceGate.IsUsable(_currentDevice());

    /// <summary>门控横幅（未选设备 / 非 device 态；PageSpec §4.1 / §5 requiresDevice）。</summary>
    public string? GateBannerText => DeviceGate.Text(_currentDevice());

    /// <summary>横幅可见（门控不通过）。</summary>
    public bool ShowGate => !HasUsableDevice;

    /// <summary>文本发送条件：非空、≤ 1024、纯 ASCII（PageSpec §4.3 区块 B 校验）。</summary>
    public bool CanSendText => InputText.Length > 0 && InputText.Length <= 1024 && IsAscii(InputText);

    /// <summary>非 ASCII 时的行内提示（并禁用发送）。</summary>
    public string TextHint => InputText.Length > 0 && !IsAscii(InputText)
        ? "v1 只支持 ASCII，中文需在手机上用输入法输入"
        : string.Empty;

    /// <summary>按键发送条件：下拉选择或 0–300 数字键码任选其一。</summary>
    public bool CanSendKey =>
        !string.IsNullOrEmpty(SelectedKey)
        || (int.TryParse(KeyCodeText, out var code) && code >= 0 && code <= 300);

    /// <summary>键码范围提示（填了非 0–300 数字时显示）。</summary>
    public string KeyCodeHint
    {
        get
        {
            if (KeyCodeText.Length == 0)
            {
                return string.Empty;
            }

            return int.TryParse(KeyCodeText, out var code) && code >= 0 && code <= 300 ? string.Empty : "键码须为 0–300 的数字";
        }
    }

    public IAsyncRelayCommand CaptureCommand { get; }

    public IRelayCommand CancelCommand { get; }

    public IAsyncRelayCommand SaveCommand { get; }

    public IAsyncRelayCommand SendTextCommand { get; }

    public IAsyncRelayCommand SendKeyCommand { get; }

    /// <summary>全部 android_keycode 下拉项（dict android_keycode 全集；常用键另有按钮组）。</summary>
    public IReadOnlyList<KeyCodeItem> AllKeys { get; } =
        DictText.AndroidKeycodes.Select(k => new KeyCodeItem(k.Code, k.Label)).ToList();

    public const string CaptureButtonText = "截图";

    /// <summary>元信息条：尺寸（PageSpec §4.3）。</summary>
    public string MetaText => HasImage ? $"{ImageWidth} × {ImageHeight}" : string.Empty;

    /// <summary>截图来源标签（本机 / MCP 代理；对照原客户端控制台接管代理截图）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsMcpSource))]
    private string _sourceLabel = "本机";

    /// <summary>当前画面由 MCP 代理截取（信息行出「MCP 代理」胶囊）。</summary>
    public bool IsMcpSource => SourceLabel == "MCP 代理";

    /// <summary>核心侧耗时（ms）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(TookText))]
    private long _tookMs;

    /// <summary>耗时文案（信息行）。</summary>
    public string TookText => HasImage ? DictText.DurationText(TookMs) : string.Empty;

    /// <summary>截图时间（信息行，HH:mm:ss）。</summary>
    [ObservableProperty]
    private string _takenAtText = string.Empty;

    /// <summary>控制台接管代理截图（对照原客户端 lastScreenshotBySerial）：当前设备的 MCP 来源截图事件
    /// 直接上画布并标注来源；本机截图进行中不抢占。</summary>
    public void ApplyActivityEvent(ActivityEvent e)
    {
        if (e.Type != ActivityTypeCodes.Screenshot || e.Png is not { Length: > 0 } png || e.Serial is null)
        {
            return;
        }

        if (e.Serial != (_currentDevice()?.Serial ?? LastSerial))
        {
            return;
        }

        var width = IntOf(e.Payload, "width");
        var height = IntOf(e.Payload, "height");
        var tookMs = IntOf(e.Payload, "tookMs");
        _dispatcher.Post(() =>
        {
            if (IsCapturing)
            {
                return;
            }

            PngBytes = png;
            ImageWidth = width > 0 ? (int)width : ImageWidth;
            ImageHeight = height > 0 ? (int)height : ImageHeight;
            TookMs = tookMs;
            TakenAtText = TimeText.Clock(e.At);
            SourceLabel = "MCP 代理";
            OnPropertyChanged(nameof(MetaText));
            SetState(CaptureState.Ok);
        });
    }

    private static long IntOf(System.Text.Json.JsonElement p, string name) =>
        p.ValueKind == System.Text.Json.JsonValueKind.Object && p.TryGetProperty(name, out var el)
            && el.ValueKind == System.Text.Json.JsonValueKind.Number && el.TryGetInt64(out var v)
            ? v
            : 0;

    /// <summary>页面激活：记下当前设备 serial（无设备时按钮禁用）。</summary>
    public void Activate()
    {
        var device = _currentDevice();
        LastSerial = device?.Serial;
        OnPropertyChanged(nameof(HasUsableDevice));
        OnPropertyChanged(nameof(ShowGate));
        OnPropertyChanged(nameof(GateBannerText));
        CaptureCommand.NotifyCanExecuteChanged();
        SendTextCommand.NotifyCanExecuteChanged();
        SendKeyCommand.NotifyCanExecuteChanged();
    }

    /// <summary>坐标换算（PageSpec §4.3 规则）：screenX = round(offsetX × width / renderedWidth)；越界返回 false（不发请求）。</summary>
    public static bool TryConvertPoint(
        int imageWidth, int imageHeight, double renderedWidth, double renderedHeight, double offsetX, double offsetY, out int x, out int y)
    {
        x = 0;
        y = 0;
        if (imageWidth <= 0 || imageHeight <= 0 || renderedWidth <= 0 || renderedHeight <= 0)
        {
            return false;
        }

        x = (int)Math.Round(offsetX * imageWidth / renderedWidth);
        y = (int)Math.Round(offsetY * imageHeight / renderedHeight);
        return x >= 0 && x < imageWidth && y >= 0 && y < imageHeight;
    }

    /// <summary>滑动时长夹取（PageSpec §4.3：实际拖拽毫秒夹到 50–5 000）。</summary>
    public static int ClampSwipeDuration(double actualMs) => (int)Math.Clamp(actualMs, 50, 5000);

    private async Task CaptureAsync()
    {
        var serial = _currentDevice()?.Serial ?? LastSerial;
        if (string.IsNullOrEmpty(serial))
        {
            return;
        }

        // 重复请求直接忽略（进行中转圈、可取消）
        if (IsCapturing)
        {
            return;
        }

        LastSerial = serial;
        var cts = new CancellationTokenSource();
        _captureCts = cts;
        SetState(CaptureState.Capturing);
        FailureText = null;
        try
        {
            var shot = await _client.RequestAsync<Screenshot>("screen.capture", new { serial }, cts.Token).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                PngBytes = shot.Png;
                ImageWidth = shot.Width;
                ImageHeight = shot.Height;
                TookMs = shot.TookMs;
                TakenAtText = TimeText.Clock(shot.TakenAt);
                SourceLabel = "本机";
                OnPropertyChanged(nameof(MetaText));
                SetState(CaptureState.Ok);
            });
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
            // 用户取消：回 Idle，不算失败
            _dispatcher.Post(() => SetState(CaptureState.Idle));
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                FailureText = ErrorText.Of(e);
                SetState(CaptureState.Failed);
            });
        }
        finally
        {
            _captureCts = null;
            cts.Dispose();
        }
    }

    private void Cancel() => _captureCts?.Cancel();

    /// <summary>本地保存（FileSavePicker → 写文件；canceled 无提示）。</summary>
    private async Task SaveAsync()
    {
        if (_saver is null || PngBytes is not { Length: > 0 } png || LastSerial is null)
        {
            return;
        }

        IsSaving = true;
        SaveCommand.NotifyCanExecuteChanged();
        try
        {
            var suggested = $"adbdeck-{LastSerial}-{DateTime.Now:yyyyMMddHHmmss}.png";
            var path = await _saver.PickSavePathAsync(suggested).ConfigureAwait(true);
            if (path is null)
            {
                return; // canceled：无提示
            }

            var ok = await _saver.WritePngAsync(path, png).ConfigureAwait(true);
            _dispatcher.Post(() => SaveStatus = ok ? $"已保存到 {path}" : "保存失败，检查目标路径");
        }
        finally
        {
            IsSaving = false;
            SaveCommand.NotifyCanExecuteChanged();
        }
    }

    /// <summary>画布单击 → input.tap（按下与抬起位移 ≤ 3 px 由 View 判定）。</summary>
    public async Task TapAsync(int x, int y)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !HasImage)
        {
            return;
        }

        await SendInputAsync(
            () => _client.RequestAsync<InputEventModel>("input.tap", new { serial, x, y }),
            successFeedback: null).ConfigureAwait(true);
    }

    /// <summary>画布拖拽抬起 → input.swipe（durationMs = 实际拖拽毫秒夹 50–5 000）。</summary>
    public async Task SwipeAsync(int fromX, int fromY, int toX, int toY, double actualMs)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !HasImage)
        {
            return;
        }

        var durationMs = ClampSwipeDuration(actualMs);
        await SendInputAsync(
            () => _client.RequestAsync<InputEventModel>("input.swipe", new { serial, fromX, fromY, toX, toY, durationMs }),
            successFeedback: null).ConfigureAwait(true);
    }

    /// <summary>输入面板「发送」→ input.text。</summary>
    private async Task SendTextAsync()
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !CanSendText)
        {
            return;
        }

        var text = InputText;
        await SendInputAsync(
            () => _client.RequestAsync<InputEventModel>("input.text", new { serial, text }),
            successFeedback: () =>
            {
                InputText = string.Empty;
                InputStatus = null;
            }).ConfigureAwait(true);
    }

    /// <summary>输入面板按键按钮 / 下拉 / 键码 → input.key。</summary>
    private async Task SendKeyAsync()
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !CanSendKey)
        {
            return;
        }

        var key = SelectedKey ?? KeyCodeText;
        await SendInputAsync(
            () => _client.RequestAsync<InputEventModel>("input.key", new { serial, key }),
            successFeedback: () => InputStatus = null).ConfigureAwait(true);
    }

    /// <summary>输入公共流程：进行中 → 成功（可选反馈 + 自动刷新）→ 失败（错误码文案）。</summary>
    private async Task SendInputAsync(Func<Task<InputEventModel>> invoke, Action? successFeedback)
    {
        if (IsSendingInput)
        {
            return;
        }

        SetSending(true);
        InputStatus = null;
        try
        {
            await invoke().ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                successFeedback?.Invoke();
                SetSending(false);
                if (AutoRefresh)
                {
                    _ = CaptureAsync();
                }
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                InputStatus = ErrorText.Of(e);
                SetSending(false);
            });
        }
        catch (OperationCanceledException)
        {
            _dispatcher.Post(() => SetSending(false));
        }
    }

    private void SetSending(bool value)
    {
        IsSendingInput = value;
        SendTextCommand.NotifyCanExecuteChanged();
        SendKeyCommand.NotifyCanExecuteChanged();
    }

    private void SetState(CaptureState state)
    {
        State = state;
        OnPropertyChanged(nameof(IsCapturing));
        OnPropertyChanged(nameof(IsFailed));
        OnPropertyChanged(nameof(HasImage));
        CaptureCommand.NotifyCanExecuteChanged();
        CancelCommand.NotifyCanExecuteChanged();
        SaveCommand.NotifyCanExecuteChanged();
    }

    /// <summary>ASCII 可打印判定（input.text 契约：ASCII 可打印；控制字符 / 非 ASCII 拒绝）。</summary>
    public static bool IsAscii(string text)
    {
        foreach (var ch in text)
        {
            if (ch < 32 || ch > 126)
            {
                return false;
            }
        }

        return Encoding.ASCII.GetByteCount(text) == text.Length;
    }
}
