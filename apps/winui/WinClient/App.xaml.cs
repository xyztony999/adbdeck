// 应用入口：组合根（依赖手工装配，不引第三方 DI 包——依赖锁定规则）+ sidecar 宿主与通道启动。
// 主题：暗色优先（WV-02，ThemeDictionaries 见 Themes/AppColors.xaml）。
// 批次②：ConsoleViewModel（控制台）/ Terminal / Logs / Apps / PairedDevices / PairingWizard 入列。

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
    private static MainWindow? _window;

    public static AppServices Services { get; private set; } = null!;

    /// <summary>系统剪贴板（当前设备序列号复制等）。</summary>
    public static IClipboardService Clipboard { get; private set; } = null!;

    /// <summary>本地文件选择器（dialog.* 的 WinUI 承载：不经 sidecar，unpackaged 需窗口句柄）。</summary>
    public static PickerService Pickers { get; private set; } = null!;

    /// <summary>本地文件写入（保存截图等）。</summary>
    public static LocalFileStore LocalFiles { get; private set; } = null!;

#if DEBUG
    private static string? _tracePath;
#endif

    /// <summary>
    /// 日志出口：Debug 输出；Debug 构建下若设了环境变量 ADBDECK_TRACE=〈文件〉，同时追加到该文件
    /// （自审用：客户端没有控制台，通道断开这类问题只能靠它定位）。
    /// </summary>
    private static void Trace(string s)
    {
        Debug.WriteLine(s);
#if DEBUG
        _tracePath ??= Environment.GetEnvironmentVariable("ADBDECK_TRACE");
        if (string.IsNullOrEmpty(_tracePath))
        {
            return;
        }

        try
        {
            File.AppendAllText(_tracePath, $"{DateTime.Now:HH:mm:ss.fff} {s}{Environment.NewLine}");
        }
        catch (Exception)
        {
            // 日志兜底不抛
        }
#endif
    }

    public App()
    {
#if DEBUG
        // Debug 构建的自审口：未处理异常落盘（%TEMP%\adbdeck-winclient-crash.log），不改 Handled，崩溃行为不变
        this.UnhandledException += (_, e) =>
        {
            try
            {
                File.AppendAllText(
                    Path.Combine(Path.GetTempPath(), "adbdeck-winclient-crash.log"),
                    $"[{DateTime.Now:HH:mm:ss.fff}] {e.Message}\n{e.Exception}\n---\n");
            }
            catch (Exception)
            {
                // 诊断兜底不抛
            }
        };
#endif
        this.RequestedTheme = ApplicationTheme.Dark;
        this.InitializeComponent();
    }

    /// <summary>
    /// 合入带 ControlTemplate 的样式字典（一文件一个，见各字典头部）。不写在 App.xaml 里：只含一个资源的字典
    /// 不走延迟加载，解析期就创建样式并立即解析主题键，而 App.xaml 解析期间应用资源尚未赋值、看不到兄弟字典
    /// AppColors，启动即崩（Cannot find a Resource with the Name/Key …）。应用资源就位后再合入，两种加载方式都能解析到。
    /// 须在创建主窗口之前调用（页面直接引用这些样式）。
    /// </summary>
    private void MergeTemplateStyleDictionaries()
    {
        foreach (var name in TemplateStyleDictionaries)
        {
            Resources.MergedDictionaries.Add(
                new ResourceDictionary { Source = new Uri($"ms-appx:///Themes/{name}.xaml") });
        }
    }

    /// <summary>带模板样式字典的合并顺序（设备行 BasedOn 导航行，须排在其后）。</summary>
    private static readonly string[] TemplateStyleDictionaries =
    {
        "ButtonLink",
        "ButtonDanger",
        "ButtonGhost",
        "BackLink",
        "ButtonSectionHead",
        "NavRow",
        "DeviceRow",
        "PairedRow",
        "Segment",
        "TabUnderline",
    };

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        MergeTemplateStyleDictionaries();
        var dispatcher = new DispatcherQueueDispatcher(DispatcherQueue.GetForCurrentThread());
        _host = new SidecarHost(new SidecarHostOptions
        {
            Log = Trace,
        });
        _client = new SidecarClient(new SidecarClientOptions
        {
            Log = Trace,
        });
        var settingsService = new SettingsService(_client);
        var qrService = new QrCodeService();
        var deviceList = new DeviceListViewModel(_client, dispatcher, Trace);
        var localFiles = new LocalFileStore();
        var clipboard = new ClipboardServiceImpl();
        Clipboard = clipboard;

        // 装配顺序：terminal/activity 互相引用（活动 command 详情取终端同 id 记录），先空壳后回填
        ShellViewModel? shellRef = null;
        var terminal = new TerminalViewModel(_client, () => shellRef?.CurrentDevice, dispatcher, Trace);
        var activity = new ActivityViewModel(
            _client,
            dispatcher,
            serial => deviceList.Devices.FirstOrDefault(d => d.Serial == serial)?.Device.Model,
            terminal.FindRecord);
        var paired = new PairedDevicesViewModel(_client, deviceList, dispatcher, Trace);
        var settings = new SettingsViewModel(_client, settingsService, OpenInExplorer, dispatcher);
        var shell = new ShellViewModel(deviceList, activity, settings, paired);
        shellRef = shell;

        var console = new ConsoleViewModel(
            _client,
            () => shell.CurrentDevice,
            dispatcher,
            new ScreenshotSaver(CreatePickers(), localFiles));
        var logs = new LogsViewModel(_client, () => shell.CurrentDevice, dispatcher, Trace);
        var apps = new AppsViewModel(_client, () => shell.CurrentDevice, dispatcher, Trace, labelStore: new AppLabelStore());
        var files = new FilesViewModel(_client, () => shell.CurrentDevice, dispatcher, Trace);
        var wizard = new PairingWizardViewModel(_client, deviceList, paired, dispatcher, qrService, Trace);
        shell.Wizard = wizard;
        var props = new PropsViewModel(
            _client,
            clipboard,
            () => shell.CurrentDevice,
            dispatcher,
            serial => deviceList.Devices.FirstOrDefault(d => d.Serial == serial)?.Device);

        // 设备详情页的上抛动作（VM 保持纯状态）：设为当前设备 / 配对 / 返回列表
        props.SetCurrentRequested += device => deviceList.SelectedDevice = device;
        props.PairingRequested += method => shell.RequestPairing(method);
        props.NavigateRequested += route => shell.RequestNavigate(route);
        props.DeviceActionRequested += (action, device) =>
        {
            if (action == "disconnect")
            {
                _ = deviceList.DisconnectAsync(device);
            }
            else if (action == "usb")
            {
                _ = deviceList.SwitchUsbAsync(device);
            }
        };

        // 代理截图圆点：活动流水 → 设备行
        deviceList.SetMcpDotProbe(activity.HasMcpDot);
        activity.McpDotsChanged += () => deviceList.SyncMcpDots();

        // 记住上次选中的设备（设置里的开关）：当前设备变化即写入
        deviceList.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(DeviceListViewModel.SelectedDevice))
            {
                _ = settings.RememberDeviceAsync(deviceList.SelectedDevice?.Serial);
            }
        };

        Services = new AppServices(
            shell,
            deviceList,
            console,
            props,
            settings,
            terminal,
            logs,
            apps,
            files,
            activity,
            new McpViewModel(_client, dispatcher, clipboard, localFiles),
            paired,
            wizard);

        var window = new MainWindow(Services.Shell);
        _window = window;
        Pickers = CreatePickers();
        LocalFiles = localFiles;
        window.Activate();

        // 启动加载：环境 / 已配对设备 / 设备列表；上次选中的设备仍在列表里则恢复为当前设备（弱引用，INV-04）
        _ = StartupLoadAsync(settings, deviceList, paired);

        // 正常退出钩子（api-client-winui §2.3「客户端正常退出」行）：停通道 → kill sidecar 子进程树 + 删发现文件
        window.Closed += (_, _) =>
        {
            shellRef = null;
            _ = ShutdownAsync();
        };

        // 后台拉起 sidecar → 打开通道（sidecar 未就绪时横幅持续显示，重连自动恢复）
        _ = StartSidecarAsync();
    }

    /// <summary>启动加载（通道未就绪时各自失败并保留空态，重连后由页面激活重取）。</summary>
    private static async Task StartupLoadAsync(SettingsViewModel settings, DeviceListViewModel deviceList, PairedDevicesViewModel paired)
    {
        try
        {
            await settings.ActivateAsync().ConfigureAwait(false);
            await deviceList.ActivateAsync().ConfigureAwait(false);
            await paired.LoadAsync().ConfigureAwait(false);
            await deviceList.RefreshAsync().ConfigureAwait(false);
            var serial = settings.LastSerial;
            if (settings.RememberLastDevice && !string.IsNullOrEmpty(serial))
            {
                var row = deviceList.Devices.FirstOrDefault(d => d.Serial == serial);
                if (row is not null)
                {
                    deviceList.SelectedDevice = row.Device;
                }
            }
        }
        catch (Exception e)
        {
            Debug.WriteLine($"启动加载：{e.Message}");
        }
    }

    /// <summary>选择器（unpackaged WinUI3 需主窗口句柄；窗口未创建时返回未绑定实例——选择器不可用但不崩溃）。</summary>
    private static PickerService CreatePickers() =>
        new(() => _window is null ? 0 : WinRT.Interop.WindowNative.GetWindowHandle(_window));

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
    ConsoleViewModel Console,
    PropsViewModel Props,
    SettingsViewModel Settings,
    TerminalViewModel Terminal,
    LogsViewModel Logs,
    AppsViewModel Apps,
    FilesViewModel Files,
    ActivityViewModel Activity,
    McpViewModel Mcp,
    PairedDevicesViewModel PairedDevices,
    PairingWizardViewModel PairingWizard);
