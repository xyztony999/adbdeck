// 应用入口：组合根（依赖手工装配，不引第三方 DI 包——依赖锁定规则）+ sidecar 宿主与通道启动。
// 主题：暗色优先（WV-02，ThemeDictionaries 见 Themes/AppColors.xaml）。

using System.Diagnostics;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;

namespace Adbdeck.WinClient;

public sealed partial class App : Application
{
    private SidecarHost? _host;
    private ISidecarClient? _client;

    public static AppServices Services { get; private set; } = null!;

    public App()
    {
        this.RequestedTheme = ApplicationTheme.Dark;
        this.InitializeComponent();
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        var dispatcher = new DispatcherQueueDispatcher(DispatcherQueue.GetForCurrentThread());
        _host = new SidecarHost(new SidecarHostOptions
        {
            Log = s => Debug.WriteLine(s),
        });
        _client = new SidecarClient(new SidecarClientOptions
        {
            Log = s => Debug.WriteLine(s),
        });
        var settingsService = new SettingsService(_client);
        var deviceList = new DeviceListViewModel(_client, dispatcher, s => Debug.WriteLine(s));
        var shell = new ShellViewModel(deviceList);
        Services = new AppServices(
            shell,
            deviceList,
            new ScreenshotViewModel(_client, () => shell.CurrentDevice, dispatcher),
            new PropsViewModel(_client, new ClipboardServiceImpl(), () => shell.CurrentDevice, dispatcher),
            new SettingsViewModel(_client, settingsService, OpenInExplorer, dispatcher));

        var window = new MainWindow(Services.Shell);
        window.Activate();

        // 正常退出钩子（api-client-winui §2.3「客户端正常退出」行）：停通道 → kill sidecar 子进程树 + 删发现文件
        window.Closed += (_, _) => _ = ShutdownAsync();

        // 后台拉起 sidecar → 打开通道（sidecar 未就绪时横幅持续显示，重连自动恢复）
        _ = StartSidecarAsync();
    }

    private async Task ShutdownAsync()
    {
        try
        {
            if (_client is not null)
            {
                await _client.StopAsync().ConfigureAwait(false);
            }
        }
        catch (Exception e)
        {
            Debug.WriteLine($"退出清理：通道停止失败 {e.Message}");
        }

        try
        {
            if (_host is not null)
            {
                await _host.StopAsync().ConfigureAwait(false);
            }
        }
        catch (Exception e)
        {
            Debug.WriteLine($"退出清理：sidecar 停止失败 {e.Message}");
        }
    }

    private async Task StartSidecarAsync()
    {
        try
        {
            await _host!.StartAsync().ConfigureAwait(false);
        }
        catch (SidecarStartupException e)
        {
            Debug.WriteLine($"sidecar 启动失败：{e.Message}");
            // 发现文件缺失 / sidecar 未就位：客户端连接循环继续按发现文件重试（横幅呈现）
        }

        _client!.Start();
        _host!.RestartExhausted += attempts => Debug.WriteLine($"sidecar 重启次数耗尽（{attempts} 次）");
    }

    /// <summary>
    /// 打开资源管理器并定位文件（设置页 sidecar 日志链接，接线级实现）。
    /// 走 Windows.System.Launcher 而非 Process.Start——WC-02 的机械判定「客户端 Process.Start 仅 sidecar 一处」
    /// （不 spawn adb / 不监听端口 / node 仅 sidecar 的意图约束之外，把启动进程面收敛到 SidecarHost 一处）。
    /// </summary>
    private static void OpenInExplorer(string path)
    {
        _ = OpenInExplorerAsync(path);
    }

    private static async Task OpenInExplorerAsync(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                var folder = await Windows.Storage.StorageFolder.GetFolderFromPathAsync(Path.GetDirectoryName(path)!).AsTask().ConfigureAwait(true);
                var file = await Windows.Storage.StorageFile.GetFileFromPathAsync(path).AsTask().ConfigureAwait(true);
                var options = new Windows.System.FolderLauncherOptions();
                options.ItemsToSelect.Add(file);
                await Windows.System.Launcher.LaunchFolderAsync(folder, options).AsTask().ConfigureAwait(true);
            }
            else
            {
                var dir = Path.GetDirectoryName(path) ?? path;
                Directory.CreateDirectory(dir);
                var folder = await Windows.Storage.StorageFolder.GetFolderFromPathAsync(dir).AsTask().ConfigureAwait(true);
                await Windows.System.Launcher.LaunchFolderAsync(folder).AsTask().ConfigureAwait(true);
            }
        }
        catch (Exception)
        {
            // 打开失败不打断 UI
        }
    }

    /// <summary>系统剪贴板（属性行复制，PageSpec §4.3）。</summary>
    private sealed class ClipboardServiceImpl : IClipboardService
    {
        public void Copy(string text)
        {
            var package = new Windows.ApplicationModel.DataTransfer.DataPackage
            {
                RequestedOperation = Windows.ApplicationModel.DataTransfer.DataPackageOperation.Copy,
            };
            package.SetText(text);
            Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(package);
        }
    }
}

/// <summary>组合根：全部 ViewModel 单例（页面从 OnNavigatedTo 取用，code-behind 只做接线 WV-01）。</summary>
public sealed record AppServices(
    ShellViewModel Shell,
    DeviceListViewModel DeviceList,
    ScreenshotViewModel Screenshot,
    PropsViewModel Props,
    SettingsViewModel Settings);
