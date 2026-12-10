// Screenshot / AppLabel / DeviceChangeEvent / SettingsInfo：契约载荷镜像（device-console-mcp.md 4.1、
// ipc:event.devices 广播载荷、ClientConfig 聚合根）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>Screenshot（ipc:screen.capture 响应 data；png 以 base64 字符串经 JSON 帧传输，STJ 原生解码为 byte[]）。</summary>
public sealed class Screenshot
{
    /// <summary>scr_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("width")]
    public int Width { get; set; }

    [JsonPropertyName("height")]
    public int Height { get; set; }

    /// <summary>字节数。</summary>
    [JsonPropertyName("bytes")]
    public long Bytes { get; set; }

    /// <summary>核心侧耗时（ms）。</summary>
    [JsonPropertyName("tookMs")]
    public long TookMs { get; set; }

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("takenAt")]
    public string TakenAt { get; set; } = string.Empty;

    /// <summary>activity_source 的 code（client / mcp）。</summary>
    [JsonPropertyName("source")]
    public string Source { get; set; } = string.Empty;

    /// <summary>PNG 字节（契约 Uint8Array ↔ JSON base64 字符串）。</summary>
    [JsonPropertyName("png")]
    public byte[] Png { get; set; } = [];
}

/// <summary>应用显示名（core.apps.label / ipc:apps.label 响应，IPC 契约 v1.5）。</summary>
public sealed class AppLabel
{
    [JsonPropertyName("package")]
    public string Package { get; set; } = string.Empty;

    /// <summary>APK 内声明的显示名。</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;
}

/// <summary>DeviceChangeEvent（ipc:event.devices 广播载荷：{ kind, device?, at }）。</summary>
public sealed class DeviceChangeEvent
{
    /// <summary>device_change_kind 的 code（added / removed / changed / tracking / untracked）。</summary>
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = string.Empty;

    [JsonPropertyName("device")]
    public Device? Device { get; set; }

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("at")]
    public string At { get; set; } = string.Empty;
}

/// <summary>客户端设置（ipc:settings.get 响应 data = ClientConfig，IPC 契约 4.1.1）。</summary>
public sealed class SettingsInfo
{
    /// <summary>adb 路径；null = 自动探测。</summary>
    [JsonPropertyName("adbPath")]
    public string? AdbPath { get; set; }

    /// <summary>locale 的 code（v1 固定 zh-CN）。</summary>
    [JsonPropertyName("locale")]
    public string Locale { get; set; } = "zh-CN";

    /// <summary>上次设备 serial（弱引用，INV-04）；null = 无。</summary>
    [JsonPropertyName("lastSerial")]
    public string? LastSerial { get; set; }

    /// <summary>hub 端口；null = 随机。</summary>
    [JsonPropertyName("hubPort")]
    public int? HubPort { get; set; }

    [JsonPropertyName("rememberLastDevice")]
    public bool RememberLastDevice { get; set; } = true;
}
