// 设置页接线（WV-01）：env.detect / adb 路径选择确认 / 通用卡 / sidecar 日志链接。
// 已配对设备不在本页管理（侧栏常驻区 + 设备页表格）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class SettingsPage : Page
{
    public SettingsViewModel ViewModel { get; private set; } = null!;

    public SettingsPage()
    {
        this.InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Settings;
        ViewModel.PickAdbPathAsync = PickAdbPathAsync;
        ViewModel.ConfirmAdbPathChangeAsync = ConfirmAdbPathChangeAsync;
        Bindings.Update();
        _ = ViewModel.ActivateAsync();
    }

    /// <summary>adb 路径选择（本地 FileOpenPicker；dialog.* 不经 sidecar）。</summary>
    private async Task<string?> PickAdbPathAsync()
    {
        var paths = await App.Pickers.PickFilesAsync("选择 adb 可执行文件", "adb 可执行文件", [".exe"], multiple: false).ConfigureAwait(true);
        return paths.FirstOrDefault();
    }

    /// <summary>「选择 adb 路径」→ 确认（「修改 adb 路径会重启设备跟踪…」）→ env.setAdbPath。</summary>
    private async void ChooseAdbPath_Click(object sender, RoutedEventArgs e)
    {
        await ViewModel.ChooseAdbPathAsync().ConfigureAwait(true);
        Bindings.Update();
    }

    private async Task<bool> ConfirmAdbPathChangeAsync()
    {
        if (XamlRoot is null)
        {
            return true;
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            RequestedTheme = ElementTheme.Dark,
            Title = "修改 adb 路径",
            Content = SettingsViewModel.AdbPathChangeConfirm,
            PrimaryButtonText = "继续",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }

    /// <summary>「重新检测」→ env.detect（结果回显）。</summary>
    private async void Detect_Click(object sender, RoutedEventArgs e)
    {
        await ViewModel.DetectEnvAsync().ConfigureAwait(true);
        Bindings.Update();
    }

    private void HubPort_TextChanged(object sender, TextChangedEventArgs e)
    {
        Bindings.Update();
    }

    private void OpenLog_Click(object sender, RoutedEventArgs e)
    {
        ViewModel.OpenLogCommand.Execute(null);
    }
}
