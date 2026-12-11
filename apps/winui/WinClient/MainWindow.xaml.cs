// Shell 接线（WV-01：code-behind 只做接线）：自绘标题栏（对照原客户端 AppTitleBar）+ 常驻侧栏（设备 / 已配对 / 分组导航）
// + 当前设备条 → Frame.Navigate；配对向导与已配对设备编辑 / 删除以 ContentDialog 承载；操作结果走外壳轻提示。
// 窗口与 UI 元素的更新一律回 UI 线程（事件来自通道线程——真机实测后台线程 set_Title 抛 COMException 0x8001010E）。

using System.Runtime.InteropServices;
using Adbdeck.WinClient.Dialogs;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Windows.Graphics;
using Windows.UI;

namespace Adbdeck.WinClient;

public sealed partial class MainWindow : Window
{
    /// <summary>默认窗口尺寸（对照原客户端 1280 × 800，DIP）。</summary>
    private const double DefaultWidth = 1280;

    private const double DefaultHeight = 800;

    /// <summary>轻提示停留时长（对照 AntD message 默认 3 秒，略放宽到 4 秒）。</summary>
    private static readonly TimeSpan NoticeLifetime = TimeSpan.FromSeconds(4);

    private readonly ShellViewModel _shell;
    private readonly DispatcherQueue _dispatcher;
    private readonly DispatcherQueueTimer _noticeTimer;
    private readonly DispatcherQueueTimer _initialFocusTimer;

    /// <summary>自动消失计时武装时的提示序号（见 RestartNoticeTimer）。</summary>
    private int _noticeTimerSeq;

    private bool _initialFocusPending = true;

    public MainWindow(ShellViewModel shell)
    {
        _shell = shell;
        _dispatcher = DispatcherQueue.GetForCurrentThread();
        _noticeTimer = _dispatcher.CreateTimer();
        _noticeTimer.Interval = NoticeLifetime;
        _noticeTimer.Tick += (_, _) =>
        {
            _noticeTimer.Stop();
            if (_shell.NoticeSeq == _noticeTimerSeq)
            {
                _shell.ClearNotice();
            }
        };
        _initialFocusTimer = _dispatcher.CreateTimer();
        _initialFocusTimer.Interval = TimeSpan.FromSeconds(1);
        _initialFocusTimer.Tick += (_, _) =>
        {
            _initialFocusTimer.Stop();
            _initialFocusPending = false;
        };

        this.InitializeComponent();

        // 初始焦点挪离侧栏（见 SidebarPane_GotFocus；GotFocus 冒泡，侧栏内任何控件获焦都会到 Border）：窗口激活后 1 s 内生效
        this.Activated += (_, _) => _initialFocusTimer.Start();

        var hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        ResizeAndCenter(hwnd);
        RemoveWindowBorder(hwnd);
        SetWindowIcon(hwnd);

        // 自绘标题栏（ADR-017「真客户端化」同款）：内容伸入标题区 + 指定拖拽区；系统控制钮透明底叠右端
        // （Electron titleBarOverlay：color #131d2e / symbolColor #a9b4c4 / height 40）
        this.ExtendsContentIntoTitleBar = true;
        this.SetTitleBar(AppTitleBar);
        var caption = this.AppWindow.TitleBar;
        caption.ButtonForegroundColor = Color.FromArgb(0xFF, 0xA9, 0xB4, 0xC4);
        caption.ButtonBackgroundColor = Color.FromArgb(0x00, 0x00, 0x00, 0x00);
        caption.ButtonHoverForegroundColor = Color.FromArgb(0xFF, 0xF4, 0xF6, 0xF8);
        caption.ButtonHoverBackgroundColor = Color.FromArgb(0xFF, 0x1C, 0x28, 0x40);
        caption.ButtonPressedForegroundColor = Color.FromArgb(0xFF, 0xF4, 0xF6, 0xF8);
        caption.ButtonPressedBackgroundColor = Color.FromArgb(0xFF, 0x13, 0x1D, 0x2E);
        caption.ButtonInactiveForegroundColor = Color.FromArgb(0xFF, 0x7B, 0x88, 0x9E);
        caption.ButtonInactiveBackgroundColor = Color.FromArgb(0x00, 0x00, 0x00, 0x00);

        // 窗口标题随当前设备联动（任务栏 / Alt+Tab 显示正在操作的设备）——跨线程安全（真机实测崩点）
        Title = _shell.WindowTitle;
        _shell.PropertyChanged += Shell_PropertyChanged;
        ApplyNotice();

        // Shell 上抛的动作
        _shell.NavigateRequested += (route, parameter) => NavigateTo(route, parameter);
        _shell.PairingRequested += method => _ = ShowPairingAsync(method);
        _shell.CopyRequested += Copy;

        // 路由落地后回写（导航项激活态跟随 Frame）
        ContentFrame.Navigated += (_, e) => _shell.ReportNavigated(RouteOf(e.SourcePageType), e.Parameter);

        // 落地：有当前设备进截图与触控，否则设备页（PageSpec §5 requiresDevice）
        NavigateTo(_shell.HasCurrentDevice ? ShellViewModel.RouteConsole : ShellViewModel.RouteDevices, null, force: true);
#if DEBUG
        OpenDebugPage();
#endif
    }

#if DEBUG
    /// <summary>
    /// 自审用（仅 Debug 构建，不进发布包）：环境变量 ADBDECK_DEBUG_PAGE=〈路由名〉 让客户端启动后直接落到指定页面，
    /// pairing 则打开配对向导。设备相关路由等当前设备就绪后再导航（启动时设备列表是异步回来的）。
    /// ADBDECK_DEBUG_NOTICE=once / loop / offthread / closeopen:&lt;毫秒&gt;：窗口激活后弹轻提示（loop 每 6 秒一条；
    /// offthread 从后台线程触发；closeopen 在第一条到期后 N 毫秒再来第二条），ADBDECK_DEBUG_NOTICE_TONE=success / info / warning / error 选色调。
    /// 用来看外壳轻提示条的承载：提示由真实操作触发，锁屏期间点不到那些按钮。
    /// ADBDECK_DEBUG_SELECT=1：启动后把列表里第一台设为当前设备（看「当前」芯片与当前设备条），与路由无关。
    /// </summary>
    private void OpenDebugPage()
    {
        if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ADBDECK_DEBUG_NOTICE")))
        {
            this.Activated += OnActivatedForDebugNotice;
        }

        if (Environment.GetEnvironmentVariable("ADBDECK_DEBUG_SELECT") is { Length: > 0 })
        {
            SelectFirstDeviceWhenListed();
        }

        var route = Environment.GetEnvironmentVariable("ADBDECK_DEBUG_PAGE");
        if (string.IsNullOrWhiteSpace(route))
        {
            return;
        }

        if (route == "pairing")
        {
            this.Activated += OnActivatedForDebugPage;
            return;
        }

        var parameter = route == ShellViewModel.RouteDeviceDetail ? _shell.CurrentDevice?.Serial : null;
        // 设备相关路由与设备详情都要等当前设备；流水 / MCP / 设置直接去
        var needsDevice = ShellViewModel.DeviceRoutes.Contains(route) || route == ShellViewModel.RouteDeviceDetail;
        if (_shell.HasCurrentDevice || !needsDevice)
        {
            NavigateAfterFirstLayout(route, parameter);
            return;
        }

        // 启动时没有当前设备：等列表里第一台就绪，由 CurrentDevice 变化触发导航
        SelectFirstDeviceWhenListed();

        void OnCurrentDeviceChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
        {
            if (e.PropertyName != nameof(ShellViewModel.CurrentDevice) || !_shell.HasCurrentDevice)
            {
                return;
            }

            _shell.PropertyChanged -= OnCurrentDeviceChanged;
            _dispatcher.TryEnqueue(() => NavigateTo(route, _shell.CurrentDevice?.Serial));
        }

        _shell.PropertyChanged += OnCurrentDeviceChanged;
    }

    /// <summary>列表里出现第一台设备时设为当前设备（设备列表是异步回来的，所以挂在集合变化上）。</summary>
    private void SelectFirstDeviceWhenListed()
    {
        void TrySelect()
        {
            if (!_shell.HasCurrentDevice && _shell.Devices.Devices.Count > 0)
            {
                _shell.Devices.SelectedDevice = _shell.Devices.Devices[0].Device;
            }
        }

        _shell.Devices.Devices.CollectionChanged += (_, _) => TrySelect();
        TrySelect();
    }

    /// <summary>
    /// 启动时 Frame 的首次导航在加载前是挂起的，紧跟着的第二次导航会被丢弃（启动即有当前设备时落到了截图与触控）：
    /// 自审口的直达导航等首帧布局完再导。
    /// </summary>
    private void NavigateAfterFirstLayout(string route, object? parameter)
    {
        void Go() => NavigateTo(route, parameter);
        if (ContentFrame.IsLoaded)
        {
            _dispatcher.TryEnqueue(Go);
            return;
        }

        RoutedEventHandler? loaded = null;
        loaded = (_, _) =>
        {
            ContentFrame.Loaded -= loaded;
            _dispatcher.TryEnqueue(Go);
        };
        ContentFrame.Loaded += loaded;
    }

    private async void OnActivatedForDebugPage(object sender, WindowActivatedEventArgs args)
    {
        this.Activated -= OnActivatedForDebugPage;
        await Task.Delay(1500);
        await ShowPairingAsync(null);
    }

    private int _debugNoticeCount;

    private async void OnActivatedForDebugNotice(object sender, WindowActivatedEventArgs args)
    {
        this.Activated -= OnActivatedForDebugNotice;
        var mode = Environment.GetEnvironmentVariable("ADBDECK_DEBUG_NOTICE") ?? "once";
        var tone = Environment.GetEnvironmentVariable("ADBDECK_DEBUG_NOTICE_TONE") switch
        {
            "none" or "info" => Models.NoticeTone.Info,
            "warning" => Models.NoticeTone.Warning,
            "error" => Models.NoticeTone.Error,
            _ => Models.NoticeTone.Success,
        };
        var loop = mode == "loop";
        if (mode.StartsWith("closeopen:"))
        {
            // 第一条提示到期自动关闭的瞬间（4 秒 + δ 毫秒）再来第二条：看关闭动画期间的重新打开
            var delta = int.Parse(mode["closeopen:".Length..], System.Globalization.CultureInfo.InvariantCulture);
            await Task.Delay(1500);
            _shell.ShowNotice("第一条提示：已更新端口：41083", Models.NoticeTone.Success);
            await Task.Delay(4000 + delta);
            _shell.ShowNotice("第二条提示：已连接 M2102J2SC", tone);
            return;
        }

        while (true)
        {
            await Task.Delay(loop ? 6000 : 1500);
            _debugNoticeCount++;
            var message = loop ? $"自审提示 #{_debugNoticeCount}：已连接 M2102J2SC" : "已连接 M2102J2SC";
            if (mode == "offthread")
            {
                await Task.Run(() => _shell.ShowNotice(message, tone));
            }
            else
            {
                _shell.ShowNotice(message, tone);
            }

            if (!loop)
            {
                break;
            }
        }
    }

#endif

    /// <summary>x:Bind 根（MainWindow.xaml 以 Shell.… 取外壳状态）。</summary>
    public ShellViewModel Shell => _shell;

    // —— 窗口 ——

    /// <summary>
    /// 启动时的初始焦点：窗口首次拿到键盘焦点时，框架把焦点落到第一个可聚焦控件（侧栏「设备列表」导航项）并画出焦点框；
    /// 对照原客户端（刚打开时没有任何焦点环）——挪给路由内容宿主（可聚焦但不画框）。
    /// 只管启动后 1 s 内的这一下（_initialFocusPending），之后侧栏里的焦点都是用户操作，不干预。
    /// </summary>
    private void SidebarPane_GotFocus(object sender, RoutedEventArgs e)
    {
        if (!_initialFocusPending || e.OriginalSource is not Control { FocusState: not FocusState.Pointer })
        {
            return;
        }

        _initialFocusPending = false;
        _initialFocusTimer.Stop();
        _dispatcher.TryEnqueue(() => ContentFrame.Focus(FocusState.Programmatic));
    }

    /// <summary>默认尺寸（1280 × 800 DIP）并在主显示器工作区居中。</summary>
    private void ResizeAndCenter(IntPtr hwnd)
    {
        try
        {
            var scale = GetDpiForWindow(hwnd) / 96.0;
            var width = (int)Math.Round(DefaultWidth * scale);
            var height = (int)Math.Round(DefaultHeight * scale);
            var area = DisplayArea.GetFromWindowId(Win32Interop.GetWindowIdFromWindow(hwnd), DisplayAreaFallback.Primary).WorkArea;
            var x = area.X + Math.Max(0, (area.Width - width) / 2);
            var y = area.Y + Math.Max(0, (area.Height - height) / 2);
            this.AppWindow.MoveAndResize(new RectInt32(x, y, width, height));
        }
        catch (Exception)
        {
            // 多显示器 / 缩放异常时保持系统默认位置
        }
    }

    /// <summary>去掉系统窗口的 1px 描边（Win11 默认描边在暗色界面外显得像一圈白边；DWMWA_BORDER_COLOR = NONE）。</summary>
    private static void RemoveWindowBorder(IntPtr hwnd)
    {
        try
        {
            const int DwmwaBorderColor = 33;
            const int DwmColorNone = -2; // 0xFFFFFFFE
            var value = DwmColorNone;
            _ = DwmSetWindowAttribute(hwnd, DwmwaBorderColor, ref value, sizeof(int));
        }
        catch (Exception)
        {
            // 旧系统不支持该属性时忽略
        }
    }

    private void SetWindowIcon(IntPtr hwnd)
    {
        try
        {
            var icon = Path.Combine(AppContext.BaseDirectory, "Assets", "adbdeck.ico");
            if (File.Exists(icon))
            {
                this.AppWindow.SetIcon(icon);
            }
        }
        catch (Exception)
        {
            // 图标缺失不影响运行
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    // —— Shell 状态 → 窗口 ——

    private void Shell_PropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(ShellViewModel.WindowTitle))
        {
            _dispatcher.TryEnqueue(() => Title = _shell.WindowTitle);
        }
        else if (e.PropertyName == nameof(ShellViewModel.NoticeSeq))
        {
            // 新提示到达：重置自动消失计时（通知可能来自通道线程，回 UI 线程；已在 UI 线程就同步重置，免得被排到到期的计时后面）
            if (_dispatcher.HasThreadAccess)
            {
                RestartNoticeTimer();
            }
            else
            {
                _dispatcher.TryEnqueue(RestartNoticeTimer);
            }
        }
        else if (e.PropertyName is nameof(ShellViewModel.NoticeText) or nameof(ShellViewModel.NoticeTone))
        {
            if (_dispatcher.HasThreadAccess)
            {
                ApplyNotice();
            }
            else
            {
                _dispatcher.TryEnqueue(ApplyNotice);
            }
        }
    }

    /// <summary>武装自动消失计时，记下武装时的提示序号：到期时序号变了说明期间来了新提示，由新提示的武装负责，这次不清。</summary>
    private void RestartNoticeTimer()
    {
        _noticeTimerSeq = _shell.NoticeSeq;
        _noticeTimer.Stop();
        _noticeTimer.Start();
    }

    /// <summary>
    /// 轻提示落到控件：文字、色调、可见性在同一次里同步写。不走 x:Bind：实测可见性那条的更新会晚一拍，
    /// 清空后有一瞬「框还在、字已空」，新提示恰好挤在这一拍里时开关就卡在旧值上（原先用的系统 InfoBar 就是这样剩了个只有图标的空壳，
    /// 之后也不再自动消失）。
    /// </summary>
    private void ApplyNotice()
    {
        var text = _shell.NoticeText;
        NoticeTextBlock.Text = text ?? string.Empty;
        NoticeIconCtl.Tone = _shell.NoticeTone;
        NoticeToast.Visibility = string.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;
    }

    private static void Copy(string text)
    {
        App.Clipboard.Copy(text);
        App.Services.Shell.ShowNotice("已复制序列号", Models.NoticeTone.Success);
    }

    // —— 导航 ——

    /// <summary>路由 ↔ 页面（路由名见 ShellViewModel.Route*）。</summary>
    private static readonly Dictionary<string, Type> PageByRoute = new()
    {
        [ShellViewModel.RouteDevices] = typeof(Views.DeviceListPage),
        [ShellViewModel.RouteDeviceDetail] = typeof(Views.PropsPage),
        [ShellViewModel.RouteConsole] = typeof(Views.ConsolePage),
        [ShellViewModel.RouteApps] = typeof(Views.AppsPage),
        [ShellViewModel.RouteFiles] = typeof(Views.FilesPage),
        [ShellViewModel.RouteTerminal] = typeof(Views.TerminalPage),
        [ShellViewModel.RouteLogs] = typeof(Views.LogsPage),
        [ShellViewModel.RouteActivity] = typeof(Views.ActivityPage),
        [ShellViewModel.RouteMcp] = typeof(Views.McpPage),
        [ShellViewModel.RouteSettings] = typeof(Views.SettingsPage),
    };

    private static readonly Dictionary<Type, string> RouteByPage = PageByRoute.ToDictionary(p => p.Value, p => p.Key);

    private static Type PageOf(string route) => PageByRoute.GetValueOrDefault(route, typeof(Views.DeviceListPage));

    private static string RouteOf(Type pageType) => RouteByPage.GetValueOrDefault(pageType, ShellViewModel.RouteDevices);

    private void NavigateTo(string route, object? parameter, bool force = false)
    {
        // 需要当前设备的路由：没有当前设备时回到设备页（PageSpec §5 requiresDevice）
        if (ShellViewModel.DeviceRoutes.Contains(route) && !_shell.HasCurrentDevice)
        {
            route = ShellViewModel.RouteDevices;
            parameter = null;
        }

        var samePage = ContentFrame.CurrentSourcePageType == PageOf(route) && Equals(_shell.RouteParameter, parameter);
        if (samePage && !force)
        {
            return; // 同页同参不重复导航（避免页面重建打断输入）
        }

        ContentFrame.Navigate(PageOf(route), parameter);
    }

    // —— 配对向导（对话框承载）——

    private async Task ShowPairingAsync(string? method)
    {
        var wizard = _shell.Wizard;
        if (wizard is null || Content.XamlRoot is null || PairingDialog.IsOpen)
        {
            return;
        }

        var initial = method switch
        {
            "qr" => PairingWizardViewModel.WizardMethod.Qr,
            "tcpip" => PairingWizardViewModel.WizardMethod.Tcpip,
            "direct" => PairingWizardViewModel.WizardMethod.Direct,
            _ => PairingWizardViewModel.WizardMethod.Code,
        };
        await PairingDialog.ShowAsync(Content.XamlRoot, wizard, _shell, initial);
    }

    // —— 侧栏：设备 ——

    /// <summary>点设备行 = 设为当前设备。</summary>
    private void SidebarDevice_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            _shell.SelectDevice(row);
        }
    }

    private void SidebarRow_PointerEntered(object sender, PointerRoutedEventArgs e) => SetMoreOpacity(sender, 1);

    private void SidebarRow_PointerExited(object sender, PointerRoutedEventArgs e)
    {
        // 悬停结束：当前设备行的菜单保持可见，其余行收回
        var keep = sender is FrameworkElement { DataContext: DeviceRow { IsCurrent: true } } ? 1 : 0;
        SetMoreOpacity(sender, keep);
    }

    private static void SetMoreOpacity(object sender, double opacity)
    {
        if (sender is FrameworkElement root && root.FindName("MoreButton") is Button more)
        {
            more.Opacity = opacity;
        }
    }

    private void SidebarSetCurrent_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            _shell.SelectDevice(row);
        }
    }

    private void SidebarDetail_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            _shell.RequestNavigate(ShellViewModel.RouteDeviceDetail, row.Serial);
        }
    }

    private void SidebarDisconnect_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            _ = _shell.Devices.DisconnectAsync(row);
        }
    }

    private void SidebarUsb_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            _ = _shell.Devices.SwitchUsbAsync(row);
        }
    }

    /// <summary>侧栏高度变化：设备 / 已配对滚动区上限跟随（对照原 34vh / 30vh）。</summary>
    private void Sidebar_SizeChanged(object sender, SizeChangedEventArgs e)
    {
        DeviceScroll.MaxHeight = Math.Max(120, e.NewSize.Height * 0.34);
        PairedScroll.MaxHeight = Math.Max(120, e.NewSize.Height * 0.30);
    }

    // —— 侧栏：已配对设备 ——

    private void PairNew_Click(object sender, RoutedEventArgs e) => _shell.RequestPairing(null);

    /// <summary>点已配对设备行：在线 = 设为当前设备；离线 = 发起连接。</summary>
    private void PairedRow_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && _shell.Paired is { } paired)
        {
            _ = paired.ActivateAsync(row);
        }
    }

    private void PairedConnect_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && _shell.Paired is { } paired)
        {
            _ = paired.ConnectAsync(row);
        }
    }

    private void PairedRefreshPort_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && _shell.Paired is { } paired)
        {
            _ = paired.RefreshPortAsync(row);
        }
    }

    private async void PairedEdit_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && _shell.Paired is { } paired && Content.XamlRoot is not null)
        {
            await PairedDeviceDialogs.EditAsync(Content.XamlRoot, paired, row);
        }
    }

    private async void PairedDelete_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && _shell.Paired is { } paired && Content.XamlRoot is not null)
        {
            await PairedDeviceDialogs.DeleteAsync(Content.XamlRoot, paired, row);
        }
    }

    // —— 侧栏：导航 / 底部 ——

    private void NavItem_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string route })
        {
            NavigateTo(route, null);
        }
    }

    private void FooterEnv_Click(object sender, RoutedEventArgs e) => _shell.RequestNavigate(ShellViewModel.RouteSettings);

    // —— 当前设备条 ——

    private void CopySerial_Click(object sender, RoutedEventArgs e) => _shell.CopyCurrentSerial();

    private void ViewDetail_Click(object sender, RoutedEventArgs e) => _shell.ViewCurrentDetail();

    private void BarTcpip_Click(object sender, RoutedEventArgs e) => _shell.RequestPairing("tcpip");

    private void BarDisconnect_Click(object sender, RoutedEventArgs e) => _shell.DisconnectCurrent();

    private void BarUsb_Click(object sender, RoutedEventArgs e) => _shell.SwitchCurrentToUsb();
}
