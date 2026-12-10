// 截图页 ViewModel（PageSpec §4.2）：拍摄按钮 → screen.capture（转圈、可取消 WV-03）→ PNG 等比画布；
// 失败显示错误码文案（与 Electron 同源，WC-06）+ 重试。

using System.Threading;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

public partial class ScreenshotViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private CancellationTokenSource? _captureCts;

    public ScreenshotViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        CaptureCommand = new AsyncRelayCommand(CaptureAsync, () => !IsCapturing && HasDevice);
        CancelCommand = new RelayCommand(Cancel, () => IsCapturing);
    }

    /// <summary>状态机：Idle → Capturing → Ok / Failed（取消回 Idle）。</summary>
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

    public bool IsCapturing => State == CaptureState.Capturing;

    public bool HasDevice => !string.IsNullOrEmpty(LastSerial);

    public bool HasImage => PngBytes is { Length: > 0 };

    public bool IsFailed => State == CaptureState.Failed;

    public IAsyncRelayCommand CaptureCommand { get; }

    public IRelayCommand CancelCommand { get; }

    public const string CaptureButtonText = "拍摄截图";

    /// <summary>页面激活：记下当前设备 serial（无设备时按钮禁用）。</summary>
    public void Activate()
    {
        var device = _currentDevice();
        LastSerial = device?.Serial;
        OnPropertyChanged(nameof(HasDevice));
        CaptureCommand.NotifyCanExecuteChanged();
    }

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
            var shot = await _client.RequestAsync<Screenshot>("screen.capture", new { serial }, cts.Token).ConfigureAwait(false);
            _dispatcher.Post(() =>
            {
                PngBytes = shot.Png;
                ImageWidth = shot.Width;
                ImageHeight = shot.Height;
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

    private void Cancel()
    {
        _captureCts?.Cancel();
    }

    private void SetState(CaptureState state)
    {
        State = state;
        OnPropertyChanged(nameof(IsCapturing));
        OnPropertyChanged(nameof(IsFailed));
        OnPropertyChanged(nameof(HasImage));
        CaptureCommand.NotifyCanExecuteChanged();
        CancelCommand.NotifyCanExecuteChanged();
    }
}
