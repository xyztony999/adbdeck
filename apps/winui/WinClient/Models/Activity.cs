// 活动流水载荷镜像（批次③）：ActivityEvent（MCP 契约 4.1.2）、event.activity 广播载荷（IPC 契约 4.4.3；
// MCP 来源 screenshot 事件由主进程把 pngBase64 解码为 png 字段——JSON 帧即 base64，STJ 原生解为 byte[]）。
// payload 各类型形态不同（4.1.2 payload 表），客户端按摘要规则取字段——以 JsonElement 原样持有、按需解析。

using System.Text.Json;
using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>activity_type 的 code（活动流水类型 Tag；顺序即过滤下拉顺序）。</summary>
public static class ActivityTypeCodes
{
    public const string Screenshot = "screenshot";
    public const string Command = "command";
    public const string Input = "input";
    public const string App = "app";
    public const string File = "file";
    public const string Connection = "connection";

    public static readonly string[] All = [Screenshot, Command, Input, App, File, Connection];
}

/// <summary>activity_source 的 code（client 本机 / mcp 代理）。</summary>
public static class ActivitySourceCodes
{
    public const string Client = "client";
    public const string Mcp = "mcp";
}

/// <summary>connection_action 的 code（摘要 action label）。</summary>
public static class ConnectionActionCodes
{
    public const string Pair = "pair";
    public const string Connect = "connect";
    public const string Disconnect = "disconnect";
    public const string Tcpip = "tcpip";
    public const string Usb = "usb";
}

/// <summary>ActivityEvent（MCP 契约 4.1.2）：不可变；payload 只含 id 与摘要。</summary>
public sealed class ActivityEvent
{
    /// <summary>evt_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    /// <summary>activity_type 的 code。</summary>
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    /// <summary>配对事件在设备上线前为 null。</summary>
    [JsonPropertyName("serial")]
    public string? Serial { get; set; }

    /// <summary>activity_source 的 code（client / mcp）。</summary>
    [JsonPropertyName("source")]
    public string Source { get; set; } = string.Empty;

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("at")]
    public string At { get; set; } = string.Empty;

    /// <summary>按 type 取形态（4.1.2 payload 表）；原样持有、摘要层按需解析。</summary>
    [JsonPropertyName("payload")]
    public JsonElement Payload { get; set; }

    /// <summary>MCP 来源 screenshot 事件附加的 PNG 字节（IPC-8：pngBase64 由主进程解码；JSON 帧传 base64）。</summary>
    [JsonPropertyName("png")]
    public byte[]? Png { get; set; }
}
