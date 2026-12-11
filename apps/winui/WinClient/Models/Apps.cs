// 应用页载荷镜像（批次②）：AppInfo / AppListResult / AppOpResult（MCP 契约 4.1.1、4.4.2 core.apps.*）。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>app_scope 的 code（应用页范围切换：第三方 / 全部）。</summary>
public static class AppScopeCodes
{
    public const string ThirdParty = "third_party";
    public const string All = "all";
}

/// <summary>AppInfo（MCP 契约 4.1.1）：name v1 取包名（显示名经 apps.label 按需获取，IPC-16）。</summary>
public sealed class AppInfo
{
    [JsonPropertyName("package")]
    public string Package { get; set; } = string.Empty;

    /// <summary>v1 取包名。</summary>
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("versionName")]
    public string? VersionName { get; set; }

    [JsonPropertyName("versionCode")]
    public int? VersionCode { get; set; }

    [JsonPropertyName("system")]
    public bool System { get; set; }

    [JsonPropertyName("enabled")]
    public bool Enabled { get; set; }
}

/// <summary>AppListResult（core.apps.list）：partial=true 表示部分包的版本信息未解析完（PageSpec §4.4 partial 提示条）。</summary>
public sealed class AppListResult
{
    [JsonPropertyName("items")]
    public List<AppInfo> Items { get; set; } = [];

    [JsonPropertyName("partial")]
    public bool Partial { get; set; }
}

/// <summary>AppOpResult（core.apps.install / uninstall / start / stop）。</summary>
public sealed class AppOpResult
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    /// <summary>app_action 的 code（install / uninstall / start / stop）。</summary>
    [JsonPropertyName("action")]
    public string Action { get; set; } = string.Empty;

    [JsonPropertyName("package")]
    public string Package { get; set; } = string.Empty;

    /// <summary>start 时为启动的 component。</summary>
    [JsonPropertyName("message")]
    public string? Message { get; set; }

    [JsonPropertyName("durationMs")]
    public long DurationMs { get; set; }
}
