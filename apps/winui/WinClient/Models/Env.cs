// 环境与宿主载荷镜像（批次③）：AdbEnv（MCP 契约 4.1）、hub.status / event.hub、app.info（IPC 契约 4.4.2）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>adb_source 的 code（环境来源 Tag）。</summary>
public static class AdbSourceCodes
{
    public const string Manual = "manual";
    public const string Env = "env";
    public const string Path = "path";
}

/// <summary>platform 的 code（关于卡）。</summary>
public static class PlatformCodes
{
    public const string Win32 = "win32";
    public const string Darwin = "darwin";
    public const string Linux = "linux";
}

/// <summary>AdbEnv（core.env.detect / ipc:env.detect / event.env）：ok=false 时 error 携带原因。</summary>
public sealed class AdbEnv
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    /// <summary>null = 自动探测（未找到时也为 null）。</summary>
    [JsonPropertyName("path")]
    public string? Path { get; set; }

    [JsonPropertyName("version")]
    public string? Version { get; set; }

    /// <summary>adb_source 的 code。</summary>
    [JsonPropertyName("source")]
    public string? Source { get; set; }

    [JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}

/// <summary>hub.status / event.hub 载荷（不含 token，INV-12）。</summary>
public sealed class HubStatus
{
    /// <summary>null = 未监听。</summary>
    [JsonPropertyName("port")]
    public int? Port { get; set; }

    [JsonPropertyName("connections")]
    public int Connections { get; set; }

    /// <summary>listening / stopped。</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;
}

/// <summary>app.info 响应（设置页关于卡）。</summary>
public sealed class AppInfoModel
{
    [JsonPropertyName("version")]
    public string Version { get; set; } = string.Empty;

    [JsonPropertyName("coreVersion")]
    public string CoreVersion { get; set; } = string.Empty;

    [JsonPropertyName("nodeVersion")]
    public string NodeVersion { get; set; } = string.Empty;

    /// <summary>WinUI3 客户端无 Electron——通道契约字段保留，值为空时界面显示「—」。</summary>
    [JsonPropertyName("electron")]
    public string Electron { get; set; } = string.Empty;

    /// <summary>platform 的 code。</summary>
    [JsonPropertyName("platform")]
    public string Platform { get; set; } = string.Empty;
}
