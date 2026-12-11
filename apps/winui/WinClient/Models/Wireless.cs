// 无线接入与配对载荷镜像（批次②）：devices.connect / disconnect / tcpip / usb、pair.start / pair.prepare、
// wireless.discover / discoverCancel（MCP 契约 4.4.2 core.*、IPC 契约 4.4.2）、event.pairing 广播载荷。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>connection_mode 的 code（已配对设备只允许 wireless_pairing / wireless_tcpip）。</summary>
public static class ConnectionModeCodes
{
    public const string Usb = "usb";
    public const string WirelessPairing = "wireless_pairing";
    public const string WirelessTcpip = "wireless_tcpip";
}

/// <summary>pairing_status 的 code（event.pairing 进度；PageSpec §3）。</summary>
public static class PairingStatusCodes
{
    public const string Idle = "idle";
    public const string Waiting = "waiting";
    public const string Pairing = "pairing";
    public const string Paired = "paired";
    public const string Discovering = "discovering";
    public const string Connecting = "connecting";
    public const string Failed = "failed";
}

/// <summary>pairing_method 的 code。</summary>
public static class PairingMethodCodes
{
    public const string Code = "code";
    public const string Qr = "qr";
}

/// <summary>ConnectResult（core.devices.connect）：设备 5 s 内未达 device 时附 message「设备尚未上线」。</summary>
public sealed class ConnectResult
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    /// <summary>host:port。</summary>
    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("host")]
    public string Host { get; set; } = string.Empty;

    [JsonPropertyName("port")]
    public int Port { get; set; }

    /// <summary>device_state 的 code。</summary>
    [JsonPropertyName("state")]
    public string State { get; set; } = string.Empty;

    [JsonPropertyName("message")]
    public string? Message { get; set; }
}

/// <summary>DisconnectResult（core.devices.disconnect）：「not connected」视为幂等成功并附 message。</summary>
public sealed class DisconnectResult
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    /// <summary>host:port 或 'all'。</summary>
    [JsonPropertyName("target")]
    public string Target { get; set; } = string.Empty;

    [JsonPropertyName("message")]
    public string? Message { get; set; }
}

/// <summary>TcpipResult（core.devices.tcpip）。</summary>
public sealed class TcpipResult
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("port")]
    public int Port { get; set; }

    [JsonPropertyName("transport")]
    public string Transport { get; set; } = string.Empty;
}

/// <summary>UsbSwitchResult（core.devices.usb）。</summary>
public sealed class UsbSwitchResult
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;
}

/// <summary>PairResult（core.pair.start）：status 固定 'paired'。</summary>
public sealed class PairResult
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("host")]
    public string Host { get; set; } = string.Empty;

    [JsonPropertyName("port")]
    public int Port { get; set; }
}

/// <summary>pair.prepare 响应 data（IPC 契约 4.4.2 I-16）：{ name, password, uri }。</summary>
public sealed class PairPrepareResult
{
    /// <summary>电脑主机名的 ASCII 安全形式（≤ 32；不含字母 / 数字时取 adbdeck）。</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>6 位随机数字（只在本向导内存中存在，不落盘不进活动流水）。</summary>
    [JsonPropertyName("password")]
    public string Password { get; set; } = string.Empty;

    /// <summary>WIFI:T:ADB;S:<名称>;P:<密码>;;（渲染成二维码）。</summary>
    [JsonPropertyName("uri")]
    public string Uri { get; set; } = string.Empty;
}

/// <summary>MdnsService（core.wireless.discover）。</summary>
public sealed class MdnsService
{
    /// <summary>服务实例名（如 adb-XXXX-YYYY，不含 ._adb-tls-… 后缀）。</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>mdns_service_type 的 code（pairing / connect）。</summary>
    [JsonPropertyName("serviceType")]
    public string ServiceType { get; set; } = string.Empty;

    [JsonPropertyName("host")]
    public string Host { get; set; } = string.Empty;

    [JsonPropertyName("port")]
    public int Port { get; set; }
}

/// <summary>DiscoverResult（core.wireless.discover）：环境不可用不报错（INV-14），unavailable=true。</summary>
public sealed class DiscoverResult
{
    [JsonPropertyName("services")]
    public List<MdnsService> Services { get; set; } = [];

    [JsonPropertyName("unavailable")]
    public bool Unavailable { get; set; }

    [JsonPropertyName("scannedMs")]
    public int ScannedMs { get; set; }
}

/// <summary>wireless.discoverCancel 响应：无匹配的进行中发现时 false（幂等）。</summary>
public sealed class DiscoverCancelResult
{
    [JsonPropertyName("cancelled")]
    public bool Cancelled { get; set; }
}

/// <summary>event.pairing 广播载荷（IPC 契约 4.4.3）：{ state, method?, host?, port?, error? }。</summary>
public sealed class PairingEvent
{
    /// <summary>pairing_status 的 code。</summary>
    [JsonPropertyName("state")]
    public string State { get; set; } = string.Empty;

    /// <summary>pairing_method 的 code（waiting / discovering 时的方式标签）。</summary>
    [JsonPropertyName("method")]
    public string? Method { get; set; }

    [JsonPropertyName("host")]
    public string? Host { get; set; }

    [JsonPropertyName("port")]
    public int? Port { get; set; }

    [JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}
