// 设备页接线（WV-01）：配对入口、卡片行操作（设为当前 / 详情 / 断开 / 切回 USB）、已配对设备表格行操作。

using Adbdeck.WinClient.Dialogs;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class DeviceListPage : Page
{
    public DeviceListViewModel ViewModel { get; private set; } = null!;

    /// <summary>外壳（汇总带的 adb 版本片段 / 导航与配对请求）。</summary>
    public ShellViewModel Shell { get; private set; } = null!;

    public PairedDevicesViewModel Paired { get; private set; } = null!;

    public DeviceListPage()
    {
        this.InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.DeviceList;
        Shell = App.Services.Shell;
        Paired = App.Services.PairedDevices;
        Bindings.Update();
        await ViewModel.ActivateAsync().ConfigureAwait(true);
        await Paired.LoadAsync().ConfigureAwait(true);
        Bindings.Update();
    }

    /// <summary>「配对新设备」→ 配对向导对话框。</summary>
    private void OpenPairing_Click(object sender, RoutedEventArgs e) => Shell.RequestPairing(null);

    private async void DisconnectAll_Click(object sender, RoutedEventArgs e)
    {
        await ViewModel.DisconnectAllAsync().ConfigureAwait(true);
    }

    private void SetCurrent_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            ViewModel.SelectedDevice = row.Device;
        }
    }

    private void Detail_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            Shell.RequestNavigate(ShellViewModel.RouteDeviceDetail, row.Serial);
        }
    }

    private async void Disconnect_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            await ViewModel.DisconnectAsync(row).ConfigureAwait(true);
        }
    }

    private async void SwitchUsb_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: DeviceRow row })
        {
            await ViewModel.SwitchUsbAsync(row).ConfigureAwait(true);
        }
    }

    // —— 已配对设备表格 ——

    /// <summary>行内主操作：在线 = 切换到该设备；离线 = 连接。</summary>
    private async void PairedPrimary_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row })
        {
            await Paired.ActivateAsync(row).ConfigureAwait(true);
        }
    }

    private async void PairedConnect_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row })
        {
            await Paired.ConnectAsync(row).ConfigureAwait(true);
        }
    }

    private async void PairedRefreshPort_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row })
        {
            await Paired.RefreshPortAsync(row).ConfigureAwait(true);
        }
    }

    private async void PairedEdit_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && XamlRoot is not null)
        {
            await PairedDeviceDialogs.EditAsync(XamlRoot, Paired, row);
        }
    }

    private async void PairedDelete_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PairedDeviceRow row } && XamlRoot is not null)
        {
            await PairedDeviceDialogs.DeleteAsync(XamlRoot, Paired, row);
        }
    }
}
