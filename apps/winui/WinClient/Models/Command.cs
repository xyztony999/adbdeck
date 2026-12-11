// 终端页载荷镜像（批次②）：CommandRecord（MCP 契约 4.1.1）、event.command 广播载荷（IPC 契约 4.4.3）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>command_status 的 code（PageSpec §3：running → succeeded / failed / timeout / cancelled）。</summary>
public static class CommandStatusCodes
{
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
    public const string Timeout = "timeout";
    public const string Cancelled = "cancelled";
}

/// <summary>output_stream 的 code（终端渲染样式：stdout 默认色 / stderr 错误色）。</summary>
public static class OutputStreamCodes
{
    public const string Stdout = "stdout";
    public const string Stderr = "stderr";
}

/// <summary>CommandRecord（core.shell.run 返回的终态记录，MCP 契约 4.1.1）。</summary>
public sealed class CommandRecord
{
    /// <summary>cmd_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    /// <summary>activity_source 的 code（client / mcp）。</summary>
    [JsonPropertyName("source")]
    public string Source { get; set; } = string.Empty;

    [JsonPropertyName("command")]
    public string Command { get; set; } = string.Empty;

    [JsonPropertyName("argv")]
    public List<string> Argv { get; set; } = [];

    /// <summary>完整输出（各 ≤ 1 MB；实时输出走 event.command chunk）。</summary>
    [JsonPropertyName("stdout")]
    public string Stdout { get; set; } = string.Empty;

    [JsonPropertyName("stderr")]
    public string Stderr { get; set; } = string.Empty;

    /// <summary>超时 / 取消为 null。</summary>
    [JsonPropertyName("exitCode")]
    public int? ExitCode { get; set; }

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("startedAt")]
    public string StartedAt { get; set; } = string.Empty;

    /// <summary>耗时（ms）。</summary>
    [JsonPropertyName("durationMs")]
    public long DurationMs { get; set; }

    /// <summary>command_status 的 code。</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>输出超过 1 MB 被截断。</summary>
    [JsonPropertyName("truncated")]
    public bool Truncated { get; set; }
}

/// <summary>event.command 广播载荷（IPC 契约 4.4.3）：{ commandId, serial, kind, record?, stream?, text? }。</summary>
public sealed class CommandEvent
{
    /// <summary>kind：'start' | 'chunk' | 'state'（三态流式追加）。</summary>
    [JsonPropertyName("kind")]
    public string Kind { get; set; } = string.Empty;

    [JsonPropertyName("commandId")]
    public string CommandId { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    /// <summary>kind=start / state 时的记录。</summary>
    [JsonPropertyName("record")]
    public CommandRecord? Record { get; set; }

    /// <summary>kind=chunk 时的流别（output_stream code）。</summary>
    [JsonPropertyName("stream")]
    public string? Stream { get; set; }

    /// <summary>kind=chunk 时的输出文本。</summary>
    [JsonPropertyName("text")]
    public string? Text { get; set; }
}

/// <summary>kind 的常量。</summary>
public static class CommandEventKinds
{
    public const string Start = "start";
    public const string Chunk = "chunk";
    public const string State = "state";
}
