// 通道载荷枚举 code：与 device-console 契约的枚举池取值一一对应（字符串原样透传，客户端不判值表之外的码）。
// 来源：device-console-mcp.md 3.4.1 枚举引用清单 + apps/desktop/src/shared/types.ts（Electron 侧同源镜像）。

namespace Adbdeck.WinClient.Models;

/// <summary>device_state：不含 connecting（连接进度态只出现在配对事件）。</summary>
public static class DeviceStateCodes
{
    public const string Device = "device";
    public const string Offline = "offline";
    public const string Unauthorized = "unauthorized";
    public const string Recovery = "recovery";
    public const string Connecting = "connecting";
}

/// <summary>device_transport：由 serial 推断（usb / tcp）。</summary>
public static class DeviceTransportCodes
{
    public const string Usb = "usb";
    public const string Tcp = "tcp";
}

/// <summary>device_change_kind：core.devices.track 广播的变化类型。</summary>
public static class DeviceChangeKindCodes
{
    public const string Added = "added";
    public const string Removed = "removed";
    public const string Changed = "changed";
    public const string Tracking = "tracking";
    public const string Untracked = "untracked";
}

/// <summary>property_group：系统属性分组 13 个 code，顺序即界面分组显示顺序（MCP 契约 3.4.4）。</summary>
public static class PropertyGroups
{
    /// <summary>分组显示顺序（同 Electron 客户端 dict.propertyGroup）。</summary>
    public static readonly string[] DisplayOrder =
    [
        "build", "hardware", "product", "boot", "storage", "services", "network",
        "media", "runtime", "debug", "vendor", "config", "other",
    ];

    /// <summary>分组中文名（同 Electron 客户端 dict.propertyGroup，文案同源 WC-06）。</summary>
    public static readonly Dictionary<string, string> Labels = new()
    {
        ["build"] = "系统版本与构建",
        ["hardware"] = "硬件平台",
        ["product"] = "产品信息",
        ["boot"] = "启动与安全",
        ["storage"] = "存储与加密",
        ["services"] = "系统服务状态",
        ["network"] = "网络与通话",
        ["media"] = "多媒体与外设",
        ["runtime"] = "运行时与兼容性",
        ["debug"] = "调试与日志",
        ["vendor"] = "厂商定制",
        ["config"] = "系统配置与状态",
        ["other"] = "其他",
    };
}

/// <summary>device_state 等枚举的中文字典（与 Electron 客户端 dict.ts 同源；界面文案 WC-06）。</summary>
public static class DictText
{
    public static readonly Dictionary<string, string> DeviceState =
    new()
    {
        [DeviceStateCodes.Device] = "已连接",
        [DeviceStateCodes.Offline] = "离线",
        [DeviceStateCodes.Unauthorized] = "未授权",
        [DeviceStateCodes.Recovery] = "Recovery",
        [DeviceStateCodes.Connecting] = "连接中",
    };

    public static readonly Dictionary<string, string> DeviceTransport = new()
    {
        [DeviceTransportCodes.Usb] = "USB",
        [DeviceTransportCodes.Tcp] = "TCP",
    };

    /// <summary>状态点：绿 = device / 灰 = 其他（PageSpec §4.1）。</summary>
    public static bool IsOnline(string? state) => state == DeviceStateCodes.Device;

    public static string StateLabel(string? state) =>
        state is not null && DeviceState.TryGetValue(state, out var label) ? label : (state ?? "—");

    public static string TransportLabel(string? transport) =>
        transport is not null && DeviceTransport.TryGetValue(transport, out var label) ? label : (transport ?? "—");
}
