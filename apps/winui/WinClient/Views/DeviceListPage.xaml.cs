// 设备页接线（WV-01）：ViewModel 注入 + 选中行 → 当前设备（客户端内存态）。

using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class DeviceListPage : Page
{
    public DeviceListViewModel ViewModel { get; private set; } = null!;

    public DeviceListPage()
    {
        this.InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.DeviceList;
        Bindings.Update();
        DeviceListView.SelectedItem = ViewModel.Devices.FirstOrDefault(r => r.Device == ViewModel.SelectedDevice);
        await ViewModel.ActivateAsync().ConfigureAwait(true);
        Bindings.Update();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
    }

    internal Microsoft.UI.Xaml.Visibility ToVis(bool value) =>
        value ? Microsoft.UI.Xaml.Visibility.Visible : Microsoft.UI.Xaml.Visibility.Collapsed;

    private void DeviceListView_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ViewModel is null)
        {
            return;
        }

        ViewModel.SelectedDevice = (e.AddedItems.FirstOrDefault() as DeviceRow)?.Device;
        Bindings.Update();
    }
}
