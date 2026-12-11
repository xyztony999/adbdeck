// 活动流水 ViewModel（批次③，行为基准 device-console PageSpec §4.8）：
// event.activity 流式（环形 2000 条，最新在上）+ 客户端过滤（来源 / 类型 / 设备 / 时间范围）
// + 摘要规则（4.8 payload 表）+ 截图墙（200 张 / 100 MB 上限，带 png 的事件入墙）+ 未读角标（进页清零，上限 99）
// + command 详情（本机取终端历史同 id 完整 stdout/stderr；MCP 取 payload stdoutPreview/stderrPreview）+ 清空（确认，墙不受影响）。

using System.Collections.ObjectModel;
using System.Text.Json;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>活动流水一行（派生展示字段 + 摘要规则，x:Bind 直绑）。</summary>
public sealed class ActivityRow : ObservableObject
{
    private readonly Func<string, string?> _deviceModel;

    public ActivityRow(ActivityEvent e, Func<string, string?> deviceModel)
    {
        Event = e;
        _deviceModel = deviceModel;
    }

    public ActivityEvent Event { get; }

    public string Id => Event.Id;

    /// <summary>ISO 时间。</summary>
    public string At => Event.At;

    public string TimeText => FormatTime(Event.At);

    /// <summary>activity_type 的 code（类型 Tag）。</summary>
    public string Type => Event.Type;

    public string TypeLabel => DictText.LabelOf(DictText.ActivityType, Event.Type);

    /// <summary>来源：mcp 紫色 Tag（本机灰）。</summary>
    public bool IsMcp => Event.Source == ActivitySourceCodes.Mcp;

    public string SourceLabel => DictText.LabelOf(DictText.ActivitySource, Event.Source);

    /// <summary>设备（serial → 型号；无设备「—」）。</summary>
    public string DeviceDisplay => Event.Serial is null ? "—" : _deviceModel(Event.Serial) ?? Event.Serial;

    /// <summary>摘要（PageSpec §4.8 payload 表）。</summary>
    public string Summary => Event.Type switch
    {
        ActivityTypeCodes.Screenshot => ScreenshotSummary(),
        ActivityTypeCodes.Command => CommandSummary(),
        ActivityTypeCodes.Input => InputSummary(),
        ActivityTypeCodes.App => AppSummary(),
        ActivityTypeCodes.File => FileSummary(),
        ActivityTypeCodes.Connection => ConnectionSummary(),
        _ => string.Empty,
    };

    /// <summary>command 行（点击看详情抽屉）。</summary>
    public bool IsCommand => Event.Type == ActivityTypeCodes.Command;

    /// <summary>缩略图（带 png 的 screenshot 事件）。</summary>
    public bool HasThumbnail => Event.Type == ActivityTypeCodes.Screenshot && Event.Png is { Length: > 0 };

    public byte[]? Thumbnail => Event.Png;

    /// <summary>command 行右侧状态胶囊可见（其余类型状态已并入摘要）。</summary>
    public bool HasStatus => IsCommand && StatusOf(Event.Payload) is not null;

    /// <summary>command 行状态文案（dict command_status）。</summary>
    public string StatusLabel => StatusOf(Event.Payload) is { } s ? DictText.LabelOf(DictText.CommandStatus, s) : string.Empty;

    public PillTone StatusTone => DictText.StatusTone(StatusOf(Event.Payload));

    private static string? StatusOf(JsonElement p) => TextOf(p, "status") is { Length: > 0 } s ? s : null;

    private string ScreenshotSummary()
    {
        var p = Event.Payload;
        var w = IntOf(p, "width");
        var h = IntOf(p, "height");
        var ms = IntOf(p, "tookMs");
        return $"截图 {w} × {h} · {DictText.DurationText(ms)}";
    }

    private string CommandSummary()
    {
        var p = Event.Payload;
        var command = TextOf(p, "command");
        if (command.Length > 256)
        {
            command = command[..256] + "…";
        }

        var status = TextOf(p, "status");
        var exit = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("exitCode", out var exitEl) && exitEl.ValueKind == JsonValueKind.Number
            ? exitEl.GetRawText()
            : "—";
        var duration = IntOf(p, "durationMs");
        return $"{command} · {DictText.LabelOf(DictText.CommandStatus, status)} · 退出码 {exit} · {DictText.DurationText(duration)}";
    }

    private string InputSummary()
    {
        var p = Event.Payload;
        var inputType = TextOf(p, "inputType");
        return $"{DictText.LabelOf(DictText.InputType, inputType)} {ArgsSummary(p)}";
    }

    private static string ArgsSummary(JsonElement p)
    {
        if (p.ValueKind != JsonValueKind.Object || !p.TryGetProperty("args", out var args) || args.ValueKind != JsonValueKind.Object)
        {
            return string.Empty;
        }

        var parts = new List<string>();
        foreach (var prop in args.EnumerateObject())
        {
            parts.Add($"{prop.Name}={prop.Value.ToString()}");
        }

        return string.Join(" ", parts);
    }

    private string AppSummary()
    {
        var p = Event.Payload;
        var action = TextOf(p, "action");
        var package = TextOf(p, "package");
        var ok = BoolOf(p, "ok");
        var message = TextOf(p, "message");
        return $"{DictText.LabelOf(DictText.AppAction, action)} {package} · {(ok ? "成功" : "失败")}"
            + (message.Length > 0 && !ok ? $"（{message}）" : string.Empty);
    }

    private string FileSummary()
    {
        var p = Event.Payload;
        var direction = TextOf(p, "direction");
        var remote = TextOf(p, "remote");
        var bytes = LongOf(p, "bytes");
        var status = TextOf(p, "status");
        return $"{DictText.LabelOf(DictText.TransferDirection, direction)} {remote} · {BytesText.Format(bytes)} · {DictText.LabelOf(DictText.TransferStatus, status)}";
    }

    private string ConnectionSummary()
    {
        var p = Event.Payload;
        var action = TextOf(p, "action");
        var host = TextOf(p, "host");
        var port = IntOf(p, "port");
        var ok = BoolOf(p, "ok");
        var message = TextOf(p, "message");
        return $"{DictText.LabelOf(DictText.ConnectionAction, action)} {host}:{port} · {(ok ? "成功" : "失败")}"
            + (message.Length > 0 && !ok ? $"（{message}）" : string.Empty);
    }

    // —— payload 宽松取值（缺失 / 类型不符时给中性默认，不抛异常） ——

    private static string TextOf(JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var el) && el.ValueKind is JsonValueKind.String
            ? el.GetString() ?? string.Empty
            : string.Empty;

    private static long IntOf(JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var v)
            ? v
            : 0;

    private static long LongOf(JsonElement p, string name) => IntOf(p, name);

    private static bool BoolOf(JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.True;

    private static string FormatTime(string iso)
    {
        if (!DateTimeOffset.TryParse(iso, out var t))
        {
            return iso;
        }

        return t.LocalDateTime.Date == DateTime.Today
            ? t.LocalDateTime.ToString("HH:mm:ss")
            : t.LocalDateTime.ToString("MM-dd HH:mm:ss");
    }
}

/// <summary>截图墙一项（带 png 的 screenshot 事件；角标 来源 + 时间）。</summary>
public sealed class WallItem
{
    public WallItem(ActivityEvent e)
    {
        Event = e;
    }

    public ActivityEvent Event { get; }

    public string Id => Event.Id;

    public byte[] Png => Event.Png ?? [];

    public bool IsMcp => Event.Source == ActivitySourceCodes.Mcp;

    public string SourceLabel => DictText.LabelOf(DictText.ActivitySource, Event.Source);

    public string TimeText => DateTimeOffset.TryParse(Event.At, out var t) ? t.LocalDateTime.ToString("MM-dd HH:mm:ss") : Event.At;

    /// <summary>保存建议名（adbdeck-<serial>-<yyyyMMddHHmmss>.png，PageSpec §4.3 同口径）。</summary>
    public string SuggestedName => $"adbdeck-{Event.Serial ?? "unknown"}-{DateTime.Now:yyyyMMddHHmmss}.png";
}

public partial class ActivityViewModel : ObservableObject
{
    public const int RingMax = 2000;
    public const int WallMax = 200;
    public const long WallBytesMax = 100L * 1024 * 1024;
    public const int UnreadMax = 99;
    public const string EmptyText = "还没有活动。操作设备或让 AI 编码代理调用 MCP 工具后，这里会出现记录。";
    public const string ClearConfirm = "清空活动流水？截图墙不受影响";

    private readonly ISidecarClient _client;
    private readonly IUiDispatcher _dispatcher;
    private readonly IScreenshotSaver? _saver;
    private readonly Func<string, string?> _deviceModel;
    private readonly Func<string, CommandRecord?> _commandLookup;
    private readonly IDisposable _activitySubscription;

    /// <summary>环形流水（最新在上；2000 条上限；含未过滤全量）。</summary>
    private readonly List<ActivityRow> _all = [];

    private long _wallBytes;

    public ActivityViewModel(
        ISidecarClient client,
        IUiDispatcher dispatcher,
        Func<string, string?> deviceModel,
        Func<string, CommandRecord?> commandLookup,
        IScreenshotSaver? saver = null)
    {
        _client = client;
        _dispatcher = dispatcher;
        _deviceModel = deviceModel;
        _commandLookup = commandLookup;
        _saver = saver;
        ClearCommand = new RelayCommand(Clear);
        SaveWallItemCommand = new AsyncRelayCommand<WallItem>(item => SaveWallItemAsync(item!), item => item is not null);
        RemoveWallItemCommand = new RelayCommand<WallItem>(RemoveWallItem, item => item is not null);
        _activitySubscription = _client.ActivityEvents.Subscribe(ApplyActivityEvent);
    }

    /// <summary>流水（过滤后视图，最新在上）。</summary>
    public ObservableCollection<ActivityRow> Rows { get; } = [];

    /// <summary>截图墙（200 张 / 100 MB，最新在前）。</summary>
    public ObservableCollection<WallItem> Wall { get; } = [];

    /// <summary>非当前设备收到 MCP 截图时在侧栏打圆点（对照原客户端 mcpDots；设为当前设备时清除）。</summary>
    private readonly HashSet<string> _mcpDots = new(StringComparer.Ordinal);

    /// <summary>圆点集合变化（外壳同步到设备行）。</summary>
    public event Action? McpDotsChanged;

    public bool HasMcpDot(string serial) => _mcpDots.Contains(serial);

    public void ClearMcpDot(string serial)
    {
        if (_mcpDots.Remove(serial))
        {
            McpDotsChanged?.Invoke();
        }
    }

    // —— 过滤（客户端过滤，PageSpec §4.8 查询条件） ——

    /// <summary>来源：all / client / mcp。</summary>
    [ObservableProperty]
    private string _sourceFilter = "all";

    /// <summary>类型：all / activity_type code。</summary>
    [ObservableProperty]
    private string _typeFilter = "all";

    /// <summary>设备：all / serial。</summary>
    [ObservableProperty]
    private string _serialFilter = "all";

    /// <summary>时间范围（可选；WinUI DatePicker 等价 RangePicker）。</summary>
    [ObservableProperty]
    private DateTimeOffset? _fromDate;

    [ObservableProperty]
    private DateTimeOffset? _toDate;

    /// <summary>未读角标（自上次进入页面以来；最大显示 99，PageSpec §4.8 区块 C）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(UnreadBadge))]
    private int _unreadCount;

    /// <summary>页面是否激活（未激活时累计未读）。</summary>
    public bool IsActive { get; private set; }

    /// <summary>保存进行中（大图「保存」）。</summary>
    [ObservableProperty]
    private bool _isSaving;

    /// <summary>保存 / 删除反馈（已保存到 <path>；SCR_SAVE_FAILED；截图仍留在墙中）。</summary>
    [ObservableProperty]
    private string? _wallStatusText;

    /// <summary>角标文本（0 → 空；>99 → 99+）。</summary>
    public string UnreadBadge => UnreadCount <= 0 ? string.Empty : UnreadCount > UnreadMax ? "99+" : UnreadCount.ToString();

    public bool HasBadge => UnreadCount > 0;

    /// <summary>流水空态（过滤后无行也按空态处理）。</summary>
    public bool IsEmpty => Rows.Count == 0;

    /// <summary>截图墙非空。</summary>
    public bool HasWall => Wall.Count > 0;

    public IRelayCommand ClearCommand { get; }

    public IAsyncRelayCommand<WallItem> SaveWallItemCommand { get; }

    public IRelayCommand<WallItem> RemoveWallItemCommand { get; }

    /// <summary>来源过滤项（全部 + dict activity_source）。</summary>
    public IReadOnlyList<(string Code, string Label)> SourceOptions { get; } =
    [
        ("all", "全部来源"),
        (ActivitySourceCodes.Client, "本机"),
        (ActivitySourceCodes.Mcp, "MCP 代理"),
    ];

    /// <summary>类型过滤项（全部 + dict activity_type）。</summary>
    public IReadOnlyList<(string Code, string Label)> TypeOptions { get; } =
    [
        ("all", "全部类型"),
        .. ActivityTypeCodes.All.Select(t => (t, DictText.LabelOf(DictText.ActivityType, t))),
    ];

    /// <summary>页面激活：清未读（PageSpec §4.8 区块 C）。</summary>
    public void Activate()
    {
        IsActive = true;
        UnreadCount = 0;
    }

    public void Deactivate() => IsActive = false;

    /// <summary>清空流水（确认由 View 承担；截图墙不受影响）。</summary>
    public void Clear()
    {
        _all.Clear();
        Refilter();
    }

    /// <summary>过滤条件变更（任一 Picker / DatePicker 变更时调用）。</summary>
    public void OnFiltersChanged() => Refilter();

    /// <summary>command 详情抽屉数据（PageSpec §4.8：本机取终端同 id 完整 stdout/stderr；MCP 取 payload 预览）。</summary>
    public (string Stdout, string Stderr) GetCommandDetail(ActivityRow row)
    {
        if (row.Event.Source == ActivitySourceCodes.Mcp)
        {
            var p = row.Event.Payload;
            return (TextField(p, "stdoutPreview"), TextField(p, "stderrPreview"));
        }

        var record = _commandLookup(row.Event.Payload.ValueKind == JsonValueKind.Object
            && row.Event.Payload.TryGetProperty("commandId", out var idEl)
            && idEl.ValueKind == JsonValueKind.String
                ? idEl.GetString() ?? string.Empty
                : string.Empty);
        if (record is not null)
        {
            return (record.Stdout, record.Stderr);
        }

        return (string.Empty, string.Empty);
    }

    private static string TextField(JsonElement p, string name) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? el.GetString() ?? string.Empty
            : string.Empty;

    /// <summary>event.activity 流式：环形入列 + 墙 + 未读（IPC 契约 4.4.3）。</summary>
    public void ApplyActivityEvent(ActivityEvent e)
    {
        _dispatcher.Post(() =>
        {
            var row = new ActivityRow(e, _deviceModel);
            _all.Insert(0, row);
            while (_all.Count > RingMax)
            {
                _all.RemoveAt(_all.Count - 1);
            }

            // 截图墙：带 png 的事件（MCP 来源解码链路；IPC-8）
            if (e.Type == ActivityTypeCodes.Screenshot && e.Png is { Length: > 0 } png)
            {
                Wall.Insert(0, new WallItem(e));
                _wallBytes += png.Length;
                TrimWall();
                OnPropertyChanged(nameof(HasWall));
            }

            // 代理截图圆点（侧栏设备行：非当前设备收到 MCP 截图时提示）
            if (e.Type == ActivityTypeCodes.Screenshot && e.Source == ActivitySourceCodes.Mcp && e.Serial is { } dotSerial && _mcpDots.Add(dotSerial))
            {
                McpDotsChanged?.Invoke();
            }

            if (!IsActive && UnreadCount <= UnreadMax)
            {
                UnreadCount++;
            }

            if (MatchesFilters(row))
            {
                Rows.Insert(0, row);
                while (Rows.Count > RingMax)
                {
                    Rows.RemoveAt(Rows.Count - 1);
                }

                OnPropertyChanged(nameof(IsEmpty));
            }
        });
    }

    private void TrimWall()
    {
        while (Wall.Count > WallMax || (_wallBytes > WallBytesMax && Wall.Count > 1))
        {
            var last = Wall[^1];
            _wallBytes -= last.Png.Length;
            Wall.RemoveAt(Wall.Count - 1);
        }
    }

    private bool MatchesFilters(ActivityRow row)
    {
        if (SourceFilter != "all" && row.Event.Source != SourceFilter)
        {
            return false;
        }

        if (TypeFilter != "all" && row.Event.Type != TypeFilter)
        {
            return false;
        }

        if (SerialFilter != "all" && row.Event.Serial != SerialFilter)
        {
            return false;
        }

        if (FromDate is { } from && DateTimeOffset.TryParse(row.Event.At, out var at))
        {
            if (at.LocalDateTime.Date < from.Date)
            {
                return false;
            }
        }

        if (ToDate is { } to && DateTimeOffset.TryParse(row.Event.At, out var at2))
        {
            if (at2.LocalDateTime.Date > to.Date)
            {
                return false;
            }
        }

        return true;
    }

    private void Refilter()
    {
        Rows.Clear();
        foreach (var row in _all.Where(MatchesFilters))
        {
            Rows.Add(row);
        }

        OnPropertyChanged(nameof(IsEmpty));
    }

    /// <summary>大图保存（本地 picker + 写文件；失败 → SCR_SAVE_FAILED 文案，截图留在墙中）。</summary>
    private async Task SaveWallItemAsync(WallItem item)
    {
        if (_saver is null)
        {
            return;
        }

        IsSaving = true;
        try
        {
            var path = await _saver.PickSavePathAsync(item.SuggestedName).ConfigureAwait(true);
            if (path is null)
            {
                return; // 取消无提示
            }

            var ok = await _saver.WritePngAsync(path, item.Png).ConfigureAwait(true);
            _dispatcher.Post(() => WallStatusText = ok ? $"已保存到 {path}" : "保存失败，检查目标路径");
        }
        finally
        {
            IsSaving = false;
        }
    }

    /// <summary>删除（仅本地墙）。</summary>
    private void RemoveWallItem(WallItem? item)
    {
        if (item is null)
        {
            return;
        }

        var existing = Wall.FirstOrDefault(w => w.Id == item.Id);
        if (existing is null)
        {
            return;
        }

        _wallBytes -= existing.Png.Length;
        Wall.Remove(existing);
        OnPropertyChanged(nameof(HasWall));
    }
}
