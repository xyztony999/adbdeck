// 应用显示名持久缓存（ADR-019 修订 2026-12-11）：pkg → 显示名 + 版本码 + 状态，跨会话复用拉取结果。
// 正缓存省掉每次会话的重复区间读；负缓存（unresolvable）挡住解析不了的应用反复重拉（如百度地图 / 翼支付的
// 既有解析限制）。只存派生数据、放客户端自己的 LocalApplicationData（不碰 sidecar 的配置目录，P-07）；
// 版本码不匹配视为失效（应用更新后重新解析）。写入原子（临时文件 + 覆盖移动）；上限 5000 条，满按时间淘汰最旧。

using System.Text.Json;
using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Services;

/// <summary>单条缓存记录：status = ok（name 可用）| unresolvable（本版本解析不出，负缓存）。</summary>
public sealed record AppLabelEntry(
    string Name,
    int? VersionCode,
    string Status,
    string ResolvedAt);

public interface IAppLabelStore
{
    /// <summary>查缓存：命中且版本码匹配（或记录无版本码）→ 返回记录，否则 null（重新解析）。</summary>
    AppLabelEntry? Lookup(string pkg, int? versionCode);

    /// <summary>写入 / 覆盖并落盘。</summary>
    void Put(string pkg, AppLabelEntry entry);
}

public sealed class AppLabelStore : IAppLabelStore
{
    public const string StatusOk = "ok";
    public const string StatusUnresolvable = "unresolvable";
    public const int MaxEntries = 5000;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        WriteIndented = false,
    };

    private readonly string _filePath;
    private readonly Dictionary<string, AppLabelEntry> _entries;
    private readonly object _gate = new();

    public AppLabelStore(string? filePath = null, int maxEntries = MaxEntries)
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        _filePath = filePath ?? Path.Combine(local, "adbdeck", "app-labels.json");
        _maxEntries = maxEntries;
        _entries = Load(_filePath);
    }

    private readonly int _maxEntries;

    /// <summary>缓存文件路径（诊断用）。</summary>
    public string FilePath => _filePath;

    private static Dictionary<string, AppLabelEntry> Load(string path)
    {
        try
        {
            if (!File.Exists(path))
            {
                return new Dictionary<string, AppLabelEntry>(StringComparer.Ordinal);
            }

            var file = JsonSerializer.Deserialize<CacheFile>(File.ReadAllText(path), JsonOptions);
            return file?.Entries is { Count: > 0 } entries
                ? new Dictionary<string, AppLabelEntry>(entries, StringComparer.Ordinal)
                : [];
        }
        catch (Exception)
        {
            // 损坏的缓存当作不存在（派生数据，重建即可），与设置缓存的容错口径一致
            return new Dictionary<string, AppLabelEntry>(StringComparer.Ordinal);
        }
    }

    public AppLabelEntry? Lookup(string pkg, int? versionCode)
    {
        lock (_gate)
        {
            if (!_entries.TryGetValue(pkg, out var entry))
            {
                return null;
            }

            // 记录无版本码（旧数据 / 行无版本码无法判定）→ 沿用；版本码明确不匹配（应用更新）→ 失效重解析
            return entry.VersionCode is null || versionCode is null || entry.VersionCode == versionCode ? entry : null;
        }
    }

    public void Put(string pkg, AppLabelEntry entry)
    {
        lock (_gate)
        {
            _entries[pkg] = entry;
            while (_entries.Count > _maxEntries)
            {
                var oldest = _entries.OrderBy(e => e.Value.ResolvedAt, StringComparer.Ordinal).First().Key;
                _entries.Remove(oldest);
            }

            Save();
        }
    }

    private void Save()
    {
        var dir = Path.GetDirectoryName(_filePath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }

        var temp = _filePath + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(new CacheFile { Version = 1, Entries = _entries }, JsonOptions));
        File.Move(temp, _filePath, overwrite: true);
    }

    private sealed class CacheFile
    {
        [JsonPropertyName("version")]
        public int Version { get; set; }

        [JsonPropertyName("entries")]
        public Dictionary<string, AppLabelEntry> Entries { get; set; } = [];
    }
}
