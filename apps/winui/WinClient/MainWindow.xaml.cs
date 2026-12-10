// Shell 接线（WV-01：code-behind 只做接线）：导航项 → Frame.Navigate；标题栏显示当前设备。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Adbdeck.WinClient;

public sealed partial class MainWindow : Window
{
    private readonly ShellViewModel _shell;

    public MainWindow(ShellViewModel shell)
    {
        _shell = shell;
        this.InitializeComponent();
        Title = _shell.WindowTitle;
        _shell.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(ShellViewModel.WindowTitle))
            {
                Title = _shell.WindowTitle;
            }
        };

        // 默认落地设备页
        ContentFrame.Navigate(typeof(Views.DeviceListPage));
    }

    private void NavView_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItemContainer is null)
        {
            return;
        }

        var tag = args.SelectedItemContainer.Tag?.ToString();
        switch (tag)
        {
            case "devices":
                ContentFrame.Navigate(typeof(Views.DeviceListPage));
                break;
            case "screenshot":
                ContentFrame.Navigate(typeof(Views.ScreenshotPage));
                break;
            case "props":
                ContentFrame.Navigate(typeof(Views.PropsPage));
                break;
            case "settings":
                ContentFrame.Navigate(typeof(Views.SettingsPage));
                break;
            default:
                // paired（已配对设备）：批次②占位，不可选中
                break;
        }
    }
}
