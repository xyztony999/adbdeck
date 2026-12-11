// 日志页载荷镜像（批次②）：LogcatLine / LogcatFilters / LogcatSession（MCP 契约 4.1.1）、
// event.logcat 广播载荷（IPC 契约 4.4.3）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>log_level 的 code（公共枚举，由低到高 V – F）。</summary>
public static class LogLevelCodes
{
    public const string Verbose = "V";
    public const string Debug = "D";
    public const string Info = "I";
    public const string Warn = "W";
    public const string Error = "E";
    public const string Fatal = "F";

    /// <summary>级别顺序（levelMin 比较与过滤下拉顺序）。</summary>
    public static readonly string[] Order = [Verbose, Debug, Info, Warn, Error, Fatal];
}

/// <summary>logcat_end_reason 的 code。</summary>
public static class LogcatEndReasonCodes
{
    public const string Stopped = "stopped";
    public const string Replaced = "replaced";
    public const string DeviceLost = "device_lost";
    public const string HostExit = "host_exit";
    public const string Error = "error";
}

/// <summary>LogcatLine（MCP 契约 4.1.1）。</summary>
public sealed class LogcatLine
{
    /// <summary>ISO 时间（年份取本机当前年；界面按 HH:mm:ss.mmm 显示）。</summary>
    [JsonPropertyName("time")]
    public string Time { get; set; } = string.Empty;

    [JsonPropertyName("pid")]
    public int Pid { get; set; }

    /// <summary>log_level 的 code。</summary>
    [JsonPropertyName("level")]
    public string Level { get; set; } = string.Empty;

    [JsonPropertyName("tag")]
    public string Tag { get; set; } = string.Empty;

    [JsonPropertyName("message")]
    public string Message { get; set; } = string.Empty;
}

/// <summary>LogcatFilters（{ levelMin?, tags?, pid?, keyword? }，MCP 契约 4.1.1）。</summary>
public sealed class LogcatFilters
{
    /// <summary>log_level 的 code。</summary>
    [JsonPropertyName("levelMin")]
    public string? LevelMin { get; set; }

    /// <summary>自由输入 tag 或 tag:level。</summary>
    [JsonPropertyName("tags")]
    public List<string>? Tags { get; set; }

    [JsonPropertyName("pid")]
    public int? Pid { get; set; }

    /// <summary>包含匹配。</summary>
    [JsonPropertyName("keyword")]
    public string? Keyword { get; set; }

    /// <summary>全空 → 不传 filters（省略可选载荷）。</summary>
    public bool IsEmpty =>
        string.IsNullOrEmpty(LevelMin)
        && (Tags is null || Tags.Count == 0)
        && Pid is null
        && string.IsNullOrEmpty(Keyword);
}

/// <summary>LogcatSession（MCP 契约 4.1.1）。</summary>
public sealed class LogcatSession
{
    /// <summary>log_ 前缀。</summary>
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("filters")]
    public LogcatFilters? Filters { get; set; }

    /// <summary>ISO 时间。</summary>
    [JsonPropertyName("startedAt")]
    public string StartedAt { get; set; } = string.Empty;

    [JsonPropertyName("endedAt")]
    public string? EndedAt { get; set; }

    /// <summary>logcat_end_reason 的 code；运行中为 null。</summary>
    [JsonPropertyName("endReason")]
    public string? EndReason { get; set; }

    [JsonPropertyName("droppedLines")]
    public int DroppedLines { get; set; }
}

/// <summary>event.logcat 广播载荷（IPC 契约 4.4.3）：{ sessionId, serial, lines, dropped, ended? }。</summary>
public sealed class LogcatEventPayload
{
    [JsonPropertyName("sessionId")]
    public string SessionId { get; set; } = string.Empty;

    [JsonPropertyName("serial")]
    public string Serial { get; set; } = string.Empty;

    [JsonPropertyName("lines")]
    public List<LogcatLine> Lines { get; set; } = [];

    /// <summary>本批丢弃计数。</summary>
    [JsonPropertyName("dropped")]
    public int Dropped { get; set; }

    /// <summary>会话结束时携带。</summary>
    [JsonPropertyName("ended")]
    public LogcatSession? Ended { get; set; }
}
