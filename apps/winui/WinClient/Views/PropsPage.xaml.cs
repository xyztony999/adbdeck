// 设备详情页接线（WV-01）：按路由 serial 读取；返回 / 设为当前 / 配对 / 断开 / 切回 USB 均经 VM 上抛到外壳；
// 折叠区开关与全部展开 / 折叠；设备列表变化时重新定位被查看的设备。

using System.Collections.Specialized;
using Adbdeck.WinClient.ViewModels;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;

namespace Adbdeck.WinClient.Views;

public sealed partial class PropsPage : Page
{
    public PropsViewModel ViewModel { get; private set; } = null!;

    public PropsPage()
    {
        this.InitializeComponent();
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        ViewModel = App.Services.Props;
        Bindings.Update();
        App.Services.DeviceList.Devices.CollectionChanged += Devices_CollectionChanged;
        await ViewModel.LoadAsync(e.Parameter as string).ConfigureAwait(true);
        Bindings.Update();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        App.Services.DeviceList.Devices.CollectionChanged -= Devices_CollectionChanged;
    }

    /// <summary>设备列表增删（插拔 / 切换端口后设备重新出现）：被查看的设备重新定位，头卡跟随最新状态。</summary>
    private void Devices_CollectionChanged(object? sender, NotifyCollectionChangedEventArgs e)
    {
        ViewModel?.RebindDevice();
        Bindings.Update();
    }

    private void Back_Click(object sender, RoutedEventArgs e) => ViewModel.RequestNavigate(ShellViewModel.RouteDevices);

    private void SetCurrent_Click(object sender, RoutedEventArgs e) => ViewModel.SetAsCurrent();

    private void Tcpip_Click(object sender, RoutedEventArgs e) => ViewModel.RequestPairing("tcpip");

    private void PairNew_Click(object sender, RoutedEventArgs e) => ViewModel.RequestPairing(null);

    private void Disconnect_Click(object sender, RoutedEventArgs e) => ViewModel.RequestDeviceAction("disconnect");

    private void SwitchUsb_Click(object sender, RoutedEventArgs e) => ViewModel.RequestDeviceAction("usb");

    private void CopySerial_Click(object sender, RoutedEventArgs e)
    {
        App.Clipboard.Copy(ViewModel.DetailSerial);
        App.Services.Shell.ShowNotice("已复制序列号", Models.NoticeTone.Success);
    }

    private void ExpandAll_Click(object sender, RoutedEventArgs e) => ViewModel.ExpandAll();

    private void CollapseAll_Click(object sender, RoutedEventArgs e) => ViewModel.CollapseAll();

    private void SectionToggle_Click(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PropSection section })
        {
            ViewModel.ToggleSection(section);
        }
    }
}
