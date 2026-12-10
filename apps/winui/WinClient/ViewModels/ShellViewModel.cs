// Shell ViewModel：侧栏 IA（设备 / 截图 / 系统属性 / 设置，批次①试点四项）+ 当前设备驱动全局（标题栏显示当前设备）。
// 已配对设备区为批次②占位（试点不实现）；窗口 ≤ 720 px 侧栏折叠由 NavigationView PaneDisplayMode=Auto 承担。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Adbdeck.WinClient.ViewModels;

public partial class ShellViewModel : ObservableObject
{
    private readonly DeviceListViewModel _devices;

    public ShellViewModel(DeviceListViewModel devices)
    {
        _devices = devices;
        _devices.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(DeviceListViewModel.SelectedDevice))
            {
                CurrentDevice = _devices.SelectedDevice;
            }
        };
    }

    public DeviceListViewModel Devices => _devices;

    /// <summary>当前设备（客户端内存态）。</summary>
    [ObservableProperty]
    private Device? _currentDevice;

    /// <summary>标题栏显示当前设备（PageSpec §1）。</summary>
    public string WindowTitle => CurrentDevice is null ? "adbdeck" : $"adbdeck — {CurrentDevice.Model}";

    partial void OnCurrentDeviceChanged(Device? value) => OnPropertyChanged(nameof(WindowTitle));

    /// <summary>侧栏项文案（与 device-console PageSpec §1 信息架构一致的批次①子集）。</summary>
    public static class Nav
    {
        public const string Devices = "设备";
        public const string Screenshot = "截图";
        public const string Props = "系统属性";
        public const string Settings = "设置";
        /// <summary>批次②占位（试点不实现，仅侧栏常驻占位）。</summary>
        public const string PairedDevices = "已配对设备";
    }
}
