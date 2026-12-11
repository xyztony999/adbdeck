// 设备门控（PageSpec §6.2：state=unauthorized / offline / recovery → 页内横幅；全部设备操作禁用；
// 未选设备 → 提示「请先选择一台设备」，PageSpec §5 requiresDevice）。控制台 / 应用 / 终端 / 日志四页共用口径。

using Adbdeck.WinClient.Models;

namespace Adbdeck.WinClient.Services;

public static class DeviceGate
{
    /// <summary>门控通过 = 当前设备存在且 state=device。</summary>
    public static bool IsUsable(Device? device) => device?.State == DeviceStateCodes.Device;

    /// <summary>横幅文案（null = 通过）。</summary>
    public static string? Text(Device? device)
    {
        if (device is null)
        {
            return "请先选择一台设备";
        }

        return device.State switch
        {
            DeviceStateCodes.Device => null,
            DeviceStateCodes.Unauthorized => "请在设备上允许 USB 调试",
            DeviceStateCodes.Offline => "设备离线，重新连接后自动刷新",
            _ => $"设备当前状态（{DictText.StateLabel(device.State)}）不可操作",
        };
    }
}
