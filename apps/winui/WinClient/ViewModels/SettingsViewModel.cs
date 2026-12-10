// 设置页 ViewModel（PageSpec §4.4 试点范围）：adb 路径只读（settings.get 的 adbPath，null = 自动探测）
// + sidecar 日志路径链接。完整设置页试点不覆盖。

using System.Threading;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

public partial class SettingsViewModel : ObservableObject
{
    private readonly ISettingsService _settings;
    private readonly Action<string> _openPath;
    private readonly IUiDispatcher _dispatcher;

    public SettingsViewModel(ISidecarClient client, ISettingsService settings, Action<string> openPath, IUiDispatcher dispatcher)
    {
        _settings = settings;
        _openPath = openPath;
        _dispatcher = dispatcher;
        OpenLogCommand = new RelayCommand(OpenLog);
    }

    /// <summary>adb 路径展示值（null → 「自动探测」）。</summary>
    [ObservableProperty]
    private string? _adbPathDisplay;

    /// <summary>sidecar 日志路径（链接文案与目标一致）。</summary>
    [ObservableProperty]
    private string? _sidecarLogPath;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasErrorText))]
    private string? _errorText;

    /// <summary>错误可见（x:Bind 函数绑定用 bool）。</summary>
    public bool HasErrorText => ErrorText is not null;

    public IRelayCommand OpenLogCommand { get; }

    public const string AdbPathAutoDetect = "自动探测";
    public const string AdbPathLabel = "adb 路径";
    public const string SidecarLogLabel = "sidecar 日志";

    /// <summary>页面激活：settings.get 读取（PageSpec §2「读取设置」）。</summary>
    public async Task ActivateAsync(CancellationToken cancellationToken = default)
    {
        ErrorText = null;
        SidecarLogPath = _settings.SidecarLogPath;
        try
        {
            var info = await _settings.GetAsync(cancellationToken).ConfigureAwait(false);
            _dispatcher.Post(() => AdbPathDisplay = info.AdbPath ?? AdbPathAutoDetect);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => ErrorText = Services.ErrorText.Of(e));
        }
    }

    private void OpenLog()
    {
        if (SidecarLogPath is not null)
        {
            _openPath(SidecarLogPath);
        }
    }
}
