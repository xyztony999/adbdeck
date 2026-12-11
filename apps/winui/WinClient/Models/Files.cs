// 文件页载荷镜像（批次③）：FileEntry / FileListResult / FileTransfer（MCP 契约 4.1.1、4.4.2 core.files.*）、
// event.transfer 广播载荷（IPC 契约 4.4.3 = FileTransfer）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>transfer_direction 的 code（文件页传输队列方向 Tag）。</summary>
public static class TransferDirectionCodes
{
    public const string Push = "push";
    public const string Pull = "pull";
}

/// <summary>transfer_status 的 code（running / succeeded / failed）。</summary>
public static class TransferStatusCodes
{
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
}

/// <summary>FileEntry（core.files.list，MCP 契约 4.1.1）。</summary>
public sealed class FileEntry
{
    /// <summary>完整路径。</summary>
    [JsonPropertyName("path")]
    public string Path { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    /// <summary>字节（目录显示「—」由界面层处理）。</summary>
    [JsonPropertyName("size")]
    public long Size { get; set; }

    [JsonPropertyName("isDir")]
    public bool IsDir { get; set; }

    /// <summary>ISO 时间；null →「—」。</summary>
    [JsonPropertyName("mtime")]
    public string? Mtime { get; set; }
}

/// <summary>FileListResult（core.files.list）：当前目录 + 条目（目录优先、按名称排序由核心保证）。</summary>
public sealed class FileListResult
{
    [JsonPropertyName("path")]
    public string Path { get; set; } = string.Empty;

    [JsonPropertyName("entries")]
    public List<FileEntry> Entries { get; set; } = [];
}

/// <summary>FileTransfer（core.files.push / pull；进度经 event.transfer 每 200 ms 与终态广播）。</summary>
public sealed class FileTransfer
{
    /// <summary>ft_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    /// <summary>transfer_direction 的 code（push / pull）。</summary>
    [JsonPropertyName("direction")]
    public string Direction { get; set; } = string.Empty;

    /// <summary>本机绝对路径。</summary>
    [JsonPropertyName("local")]
    public string Local { get; set; } = string.Empty;

    /// <summary>设备路径（push 时为 remoteDir 下目标，pull 时为远端来源）。</summary>
    [JsonPropertyName("remote")]
    public string Remote { get; set; } = string.Empty;

    /// <summary>已传输字节。</summary>
    [JsonPropertyName("bytes")]
    public long Bytes { get; set; }

    /// <summary>transfer_status 的 code。</summary>
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("startedAt")]
    public string StartedAt { get; set; } = string.Empty;

    [JsonPropertyName("endedAt")]
    public string? EndedAt { get; set; }

    /// <summary>耗时（终态）。</summary>
    [JsonPropertyName("durationMs")]
    public long? DurationMs { get; set; }

    /// <summary>失败原因（failed 时行内显示）。</summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }
}
