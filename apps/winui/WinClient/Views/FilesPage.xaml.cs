// 文件页接线（WV-01）：路径回车前往、快捷目录 chips、目录进入、推送 / 拉取的本地选择器与确认框
// （FileOpenPicker / FolderPicker 本地实现，dialog.* 不经 sidecar）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class FilesPage : Page
{
    public FilesViewModel ViewModel { get; private set; } = null!;

    public FilesPage()
    {
        this.InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Files;
        Bindings.Update();
        ViewModel.Activate();
    }

    /// <summary>路径栏回车 = 前往（PageSpec §4.5）。</summary>
    private void PathBox_KeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key == Windows.System.VirtualKey.Enter)
        {
            if (ViewModel.GoCommand.CanExecute(null))
            {
                ViewModel.GoCommand.Execute(null);
            }

            e.Handled = true;
        }
    }

    /// <summary>快捷目录 chips。</summary>
    private void QuickDir_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string path })
        {
            _ = ViewModel.OpenQuickDirAsync(path);
        }
    }

    /// <summary>目录名链接 → 进入目录。</summary>
    private void DirName_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: FileRow row } && row.IsDir)
        {
            _ = ViewModel.OpenDirectoryAsync(row);
        }
    }

    /// <summary>推送：本地 FileOpenPicker 多选 → 确认框（目标目录预填当前路径可改）→ files.push。</summary>
    private async void Push_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null || !ViewModel.HasUsableDevice)
        {
            return;
        }

        var paths = await App.Pickers.PickFilesAsync("选择要推送的文件", "所有文件", ["*"], multiple: true).ConfigureAwait(true);
        if (paths.Count == 0)
        {
            return; // 取消：无动作
        }

        await PushAfterPickAsync(paths).ConfigureAwait(true);
    }

    /// <summary>推送目录（对照原「推送目录」）：FolderPicker 选一个目录，整目录交给 adb push，其余与推送文件相同。</summary>
    private async void PushDir_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null || !ViewModel.HasUsableDevice)
        {
            return;
        }

        var dir = await App.Pickers.PickFolderAsync("选择要推送的目录").ConfigureAwait(true);
        if (string.IsNullOrEmpty(dir))
        {
            return; // 取消：无动作
        }

        await PushAfterPickAsync([dir]).ConfigureAwait(true);
    }

    /// <summary>推送确认框：列出待推路径 + 目标目录（预填当前路径，可改）→ 确认后 files.push。</summary>
    private async System.Threading.Tasks.Task PushAfterPickAsync(List<string> paths)
    {
        ViewModel.PendingPushFiles = paths;
        if (XamlRoot is null)
        {
            return;
        }

        var targetBox = new TextBox { Header = "目标目录（设备）", Text = ViewModel.PushTargetDir };
        var fileList = new StackPanel { Spacing = 2 };
        foreach (var path in paths)
        {
            fileList.Children.Add(new TextBlock
            {
                Text = path,
                FontFamily = (Microsoft.UI.Xaml.Media.FontFamily)Application.Current.Resources["MonoFont"],
                FontSize = 12,
                Foreground = (Microsoft.UI.Xaml.Media.Brush)Application.Current.Resources["SecondaryTextBrush"],
                TextTrimming = TextTrimming.CharacterEllipsis,
            });
        }

        var panel = new StackPanel { Spacing = 8 };
        panel.Children.Add(fileList);
        panel.Children.Add(targetBox);
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,

            RequestedTheme = ElementTheme.Dark,
            Title = FilesViewModel.PushConfirmTitle,
            Content = panel,
            PrimaryButtonText = "推送",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary,
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await ViewModel.ConfirmPushAsync(targetBox.Text).ConfigureAwait(true);
        }
        else
        {
            ViewModel.CancelPush();
        }

        Bindings.Update();
    }

    /// <summary>拉取：本地 FolderPicker 选目标目录（页面工具栏按钮；VM 命令已在勾选联动中处理选择器）。</summary>
    private async void Pull_Click(object sender, RoutedEventArgs e)
    {
        if (XamlRoot is null || ViewModel.SelectedCount == 0)
        {
            return;
        }

        var localDir = await App.Pickers.PickFolderAsync("选择拉取目标目录").ConfigureAwait(true);
        if (string.IsNullOrEmpty(localDir))
        {
            return;
        }

        await ViewModel.ConfirmPullAsync(localDir).ConfigureAwait(true);
        Bindings.Update();
    }
}
