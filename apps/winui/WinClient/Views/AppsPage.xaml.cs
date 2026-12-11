// 应用页接线（WV-01）：安装文件选择（FileOpenPicker 本地，dialog.* 不经 sidecar）+ 三个 ContentDialog
// （安装确认 / 卸载轻确认 / 无入口补组件名）；范围切换与关键字防抖由 VM 承担。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class AppsPage : Page
{
    public AppsViewModel ViewModel { get; private set; } = null!;

    public AppsPage()
    {
        this.InitializeComponent();
    }

    /// <summary>程序化同步单选框时的噪声抑制（复核 finding 5：页面重建与单例 VM Scope 状态脱同步）。</summary>
    private bool _syncingScope;

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Apps;
        SyncScopeRadios();
        Bindings.Update();
        _ = ViewModel.LoadAsync();
    }

    /// <summary>单选框显示状态从单例 VM 回填（页面重建后与 VM.Scope 一致）。</summary>
    private void SyncScopeRadios()
    {
        _syncingScope = true;
        ScopeThirdParty.IsChecked = ViewModel.Scope == AppScopeCodes.ThirdParty;
        ScopeAll.IsChecked = ViewModel.Scope == AppScopeCodes.All;
        _syncingScope = false;
    }

    private async void ScopeThirdParty_Checked(object sender, RoutedEventArgs e)
    {
        if (_syncingScope || ViewModel is null || ViewModel.Scope == AppScopeCodes.ThirdParty)
        {
            return;
        }

        await ViewModel.SetScopeAsync(AppScopeCodes.ThirdParty);
        Bindings.Update();
    }

    private async void ScopeAll_Checked(object sender, RoutedEventArgs e)
    {
        if (_syncingScope || ViewModel is null || ViewModel.Scope == AppScopeCodes.All)
        {
            return;
        }

        await ViewModel.SetScopeAsync(AppScopeCodes.All);
        Bindings.Update();
    }

    private void Keyword_TextChanged(object sender, TextChangedEventArgs e)
    {
        ViewModel?.OnKeywordChanged();
    }

    /// <summary>点按应用名 → 手动拉取 / 重试（自动路径失败后，错误文案经此操作才会显示）。</summary>
    private void AppName_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AppRow row })
        {
            _ = ViewModel.FetchLabelAsync(row);
        }
    }

    /// <summary>行进入视口 → 显示名自动拉取队列（ADR-019 修订：看到多少拉多少，串行队列 + 上限防快滑洪泛）。</summary>
    private void AppsList_ContainerContentChanging(ListViewBase sender, ContainerContentChangingEventArgs args)
    {
        if (args.InRecycleQueue)
        {
            return;
        }

        ViewModel?.RequestLabelOnVisible(args.Item as AppRow);
    }

    private void Start_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AppRow row })
        {
            _ = RunRowActionAsync(() => ViewModel.StartAsync(row));
        }
    }

    private void Stop_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AppRow row })
        {
            _ = RunRowActionAsync(() => ViewModel.StopAsync(row));
        }
    }

    private void Uninstall_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: AppRow row })
        {
            _ = RunRowActionAsync(() => ViewModel.UninstallAsync(row), confirmTitle: "卸载", confirmText: AppsViewModel.UninstallConfirm(row));
        }
    }

    /// <summary>安装：本地 FileOpenPicker（multiple，Android 安装包）→ 确认框（列出文件）→ apps.install。</summary>
    private async void Install_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null || !ViewModel.HasUsableDevice)
        {
            return;
        }

        var paths = await App.Pickers.PickFilesAsync("选择安装包", "Android 安装包", [".apk"], multiple: true).ConfigureAwait(true);
        if (paths.Count == 0)
        {
            return; // 取消：无动作
        }

        ViewModel.PendingInstallFiles = paths;
        if (XamlRoot is null)
        {
            return;
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            RequestedTheme = ElementTheme.Dark,
            Title = "安装应用",
            Content = BuildInstallConfirmContent(),
            PrimaryButtonText = "安装",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await ViewModel.ConfirmInstallAsync();
            Bindings.Update();
        }
        else
        {
            ViewModel.CancelInstall();
        }
    }

    private UIElement BuildInstallConfirmContent()
    {
        var panel = new StackPanel { Spacing = 4 };
        panel.Children.Add(new TextBlock
        {
            Text = "将安装以下安装包（覆盖已装版本）：",
            TextWrapping = TextWrapping.Wrap,
        });
        if (ViewModel.PendingInstallFiles is not null)
        {
            foreach (var path in ViewModel.PendingInstallFiles)
            {
                panel.Children.Add(new TextBlock
                {
                    Text = path,
                    FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
                    FontSize = 12,
                    Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SecondaryTextBrush"],
                    TextTrimming = TextTrimming.CharacterEllipsis,
                });
            }
        }

        return panel;
    }

    /// <summary>无入口应用：弹窗输入组件名（pkg/activity）→ apps.start { component }。</summary>
    private async Task ShowNoLauncherDialogAsync()
    {
        if (XamlRoot is null)
        {
            return;
        }

        var input = new TextBox { PlaceholderText = "pkg/activity", Text = ViewModel.ComponentText };
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            RequestedTheme = ElementTheme.Dark,
            Title = "该应用没有入口界面。输入组件名（pkg/activity）启动",
            Content = input,
            PrimaryButtonText = "启动",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        var result = await dialog.ShowAsync();
        if (result == ContentDialogResult.Primary)
        {
            ViewModel.ComponentText = input.Text;
            await ViewModel.ConfirmStartWithComponentAsync();
        }
        else
        {
            ViewModel.CancelStartWithComponent();
        }
    }

    /// <summary>行操作包装：可选确认 → VM 命令 → 若出现无入口待补组件则弹组件输入框。</summary>
    private async Task RunRowActionAsync(Func<Task> action, string? confirmTitle = null, string? confirmText = null)
    {
        if (confirmText is not null && XamlRoot is not null)
        {
            var dialog = new ContentDialog
            {
                XamlRoot = XamlRoot,
                RequestedTheme = ElementTheme.Dark,
                Title = confirmTitle,
                Content = confirmText,
                PrimaryButtonText = "卸载",
                CloseButtonText = "取消",
                DefaultButton = ContentDialogButton.Primary,
            };
            if (await dialog.ShowAsync() != ContentDialogResult.Primary)
            {
                return;
            }
        }

        await action();
        Bindings.Update();

        if (ViewModel.HasNoLauncherTarget)
        {
            await ShowNoLauncherDialogAsync();
            Bindings.Update();
        }
    }
}
