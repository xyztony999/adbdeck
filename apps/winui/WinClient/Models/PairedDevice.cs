// 已配对设备载荷镜像（批次②）：PairedDevice / PairedDeviceView（IPC 契约 4.1.2）、InputEvent（MCP 契约 4.1.1）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>PairedDevice（ipc:pairedDevices.* 的聚合根）：只存连接地址，配对端口 / 配对码 / 二维码密码永不写入（INV-13）。</summary>
public class PairedDevice
{
    /// <summary>prd_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>≤ 32 可空；不要求唯一（IPC 4.1.2）；空时界面回退 host:port。</summary>
    [JsonPropertyName("alias")]
    public string? Alias { get; set; }

    [JsonPropertyName("host")]
    public string Host { get; set; } = string.Empty;

    /// <summary>连接端口（1–65535）。</summary>
    [JsonPropertyName("port")]
    public int Port { get; set; }

    /// <summary>connection_mode 的 code（wireless_pairing / wireless_tcpip）。</summary>
    [JsonPropertyName("connectionMode")]
    public string ConnectionMode { get; set; } = string.Empty;

    /// <summary>配对成功时间（wireless_tcpip 为 null）。</summary>
    [JsonPropertyName("pairedAt")]
    public string? PairedAt { get; set; }

    /// <summary>连接已配对设备成功时更新。</summary>
    [JsonPropertyName("lastConnectedAt")]
    public string? LastConnectedAt { get; set; }
}

/// <summary>PairedDeviceView（ipc:pairedDevices.list 响应）：online 由主进程实时计算（host:port 等于某 state=device 的 tcp 设备 serial）。</summary>
public sealed class PairedDeviceView : PairedDevice
{
    [JsonPropertyName("online")]
    public bool Online { get; set; }
}

/// <summary>pairedDevices.refreshPort 响应 data（IPC 契约 4.4.2 O-6a）：发现不到 / 不可用不报错。</summary>
public sealed class RefreshPortResult
{
    [JsonPropertyName("updated")]
    public bool Updated { get; set; }

    /// <summary>updated=false 时为原值。</summary>
    [JsonPropertyName("port")]
    public int Port { get; set; }

    [JsonPropertyName("device")]
    public PairedDeviceView? Device { get; set; }

    [JsonPropertyName("unavailable")]
    public bool Unavailable { get; set; }
}

/// <summary>pairedDevices.connect 响应 data：{ result, device }；设备已在线时 result.state=device 且未发 adb。</summary>
public sealed class PairedConnectResult
{
    [JsonPropertyName("result")]
    public ConnectResult Result { get; set; } = new();

    [JsonPropertyName("device")]
    public PairedDeviceView? Device { get; set; }
}

/// <summary>InputEvent（core.input.* 返回，MCP 契约 4.1.1）。</summary>
public sealed class InputEventModel
{
    /// <summary>in_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("at")]
    public string At { get; set; } = string.Empty;

    /// <summary>input_type 的 code（tap / swipe / text / keyevent）。</summary>
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    /// <summary>坐标 / 文本长度 / 键码（Record&lt;string, string | number&gt;，text 不回传明文；只用于展示，不参与判断）。</summary>
    [JsonPropertyName("args")]
    public Dictionary<string, System.Text.Json.JsonElement>? Args { get; set; }

    /// <summary>activity_source 的 code。</summary>
    [JsonPropertyName("source")]
    public string Source { get; set; } = string.Empty;
}
