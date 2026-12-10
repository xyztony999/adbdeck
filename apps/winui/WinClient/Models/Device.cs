// 契约载荷的 C# 镜像（api-client-winui §3「Models」；对象定义 device-console-mcp.md 4.1）。
// 字段与 device-console 契约一一对应（camelCase JSON ↔ PascalCase C#，System.Text.Json 原生映射）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>Device（MCP 契约 4.1：serial / state / transport / connectionMode / model / product）。</summary>
public sealed class Device
{
    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    /// <summary>device_state 的 code。</summary>
    [JsonPropertyName("state")]
    public string State { get; set; } = string.Empty;

    /// <summary>device_transport 的 code。</summary>
    [JsonPropertyName("transport")]
    public string Transport { get; set; } = string.Empty;

    /// <summary>connection_mode 的 code（usb / wireless_pairing / wireless_tcpip）。</summary>
    [JsonPropertyName("connectionMode")]
    public string ConnectionMode { get; set; } = string.Empty;

    [JsonPropertyName("model")]
    public string Model { get; set; } = string.Empty;

    [JsonPropertyName("product")]
    public string Product { get; set; } = string.Empty;
}

/// <summary>设备属性（值对象）：label（常见属性中文名，可缺省）与 group（property_group code）由核心标注、原样透传（IPC-15）。</summary>
public sealed class DeviceProperty
{
    [JsonPropertyName("key")]
    public string Key { get; set; } = string.Empty;

    [JsonPropertyName("value")]
    public string Value { get; set; } = string.Empty;

    [JsonPropertyName("label")]
    public string? Label { get; set; }

    /// <summary>property_group 的 code；每条属性恰有一个。</summary>
    [JsonPropertyName("group")]
    public string Group { get; set; } = string.Empty;
}

/// <summary>DeviceDetail.summary（MCP 契约 4.1；resolution 可缺省）。</summary>
public sealed class DeviceSummary
{
    [JsonPropertyName("model")]
    public string? Model { get; set; }

    [JsonPropertyName("brand")]
    public string? Brand { get; set; }

    [JsonPropertyName("androidVersion")]
    public string? AndroidVersion { get; set; }

    [JsonPropertyName("sdkLevel")]
    public string? SdkLevel { get; set; }

    [JsonPropertyName("resolution")]
    public Resolution? Resolution { get; set; }
}

public sealed class Resolution
{
    [JsonPropertyName("width")]
    public int Width { get; set; }

    [JsonPropertyName("height")]
    public int Height { get; set; }
}

/// <summary>DeviceDetail（ipc:devices.detail 响应 data）：summary + properties（常见属性在前，顺序由核心保证）。</summary>
public sealed class DeviceDetail
{
    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("summary")]
    public DeviceSummary Summary { get; set; } = new();

    [JsonPropertyName("properties")]
    public List<DeviceProperty> Properties { get; set; } = [];
}
