// MCP 接入载荷镜像（批次③）：McpRegistration（IPC 契约 4.1.3）、mcp.register / mcp.export 响应（IPC 契约 4.4.2）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>registration_status 的 code（INV-08 比对规则）。</summary>
public static class RegistrationStatusCodes
{
    public const string Registered = "registered";
    public const string Missing = "missing";
    public const string Stale = "stale";
    public const string Failed = "failed";
}

/// <summary>ai_tool 的 code（固定顺序 zcode / cursor / codex）。</summary>
public static class AiToolCodes
{
    public const string Zcode = "zcode";
    public const string Cursor = "cursor";
    public const string Codex = "codex";

    /// <summary>固定顺序（dict.ts aiToolOrder 同源）。</summary>
    public static readonly string[] Order = [Zcode, Cursor, Codex];
}

/// <summary>config_format 的 code（导出片段代码块语言标签）。</summary>
public static class ConfigFormatCodes
{
    public const string Json = "json";
    public const string Toml = "toml";
}

/// <summary>McpRegistration（ipc:mcp.status 响应；状态每次重新检测，不持久化）。</summary>
public sealed class McpRegistration
{
    /// <summary>ai_tool 的 code。</summary>
    [JsonPropertyName("tool")]
    public string Tool { get; set; } = string.Empty;

    /// <summary>解析后的绝对路径。</summary>
    [JsonPropertyName("configPath")]
    public string ConfigPath { get; set; } = string.Empty;

    /// <summary>配置文件是否存在；false →「未检测到配置文件」。</summary>
    [JsonPropertyName("exists")]
    public bool Exists { get; set; }

    /// <summary>当前文件中的本服务条目（missing / failed 时 null）。</summary>
    [JsonPropertyName("command")]
    public string? Command { get; set; }

    [JsonPropertyName("args")]
    public List<string>? Args { get; set; }

    /// <summary>当前安装应有的条目（stale 时并列显示）。</summary>
    [JsonPropertyName("expectedCommand")]
    public string ExpectedCommand { get; set; } = string.Empty;

    [JsonPropertyName("expectedArgs")]
    public List<string> ExpectedArgs { get; set; } = [];

    /// <summary>registration_status 的 code。</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>最近一次成功写入的备份。</summary>
    [JsonPropertyName("backupPath")]
    public string? BackupPath { get; set; }

    [JsonPropertyName("backupAt")]
    public string? BackupAt { get; set; }

    [JsonPropertyName("registeredAt")]
    public string? RegisteredAt { get; set; }

    /// <summary>failed 时的原因。</summary>
    [JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}

/// <summary>mcp.register 响应元素：{ tool, status, configPath, backupPath?, backupAt?, error? }（IPC 契约 4.4.2 O-5）。</summary>
public sealed class McpRegisterResult
{
    [JsonPropertyName("tool")]
    public string Tool { get; set; } = string.Empty;

    /// <summary>registration_status 的 code（写入成功 → registered）。</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("configPath")]
    public string ConfigPath { get; set; } = string.Empty;

    [JsonPropertyName("backupPath")]
    public string? BackupPath { get; set; }

    [JsonPropertyName("backupAt")]
    public string? BackupAt { get; set; }

    [JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}

/// <summary>mcp.export 响应 data：{ tool, format, fragment, entry }（未找到 Node 时 command 为占位 + warning.code=MCP_NODE_NOT_FOUND）。</summary>
public sealed class McpExportResult
{
    [JsonPropertyName("tool")]
    public string Tool { get; set; } = string.Empty;

    /// <summary>config_format 的 code。</summary>
    [JsonPropertyName("format")]
    public string Format { get; set; } = string.Empty;

    [JsonPropertyName("fragment")]
    public string Fragment { get; set; } = string.Empty;

    [JsonPropertyName("entry")]
    public McpExportEntry Entry { get; set; } = new();
}

/// <summary>导出条目（command = 系统 Node 绝对路径或占位符；args = [ mcp.js 绝对路径 ]）。</summary>
public sealed class McpExportEntry
{
    [JsonPropertyName("command")]
    public string Command { get; set; } = string.Empty;

    [JsonPropertyName("args")]
    public List<string> Args { get; set; } = [];
}
