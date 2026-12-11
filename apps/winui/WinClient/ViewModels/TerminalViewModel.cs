// 终端页 ViewModel（批次②，行为基准 device-console PageSpec §4.6）：
// 命令输入（≤ 4 096；超时秒 1–600）+ 输出区（event.command 三态流式追加：start 回显 / chunk 按流着色 / state 尾行）
// + 历史面板（本设备会话内 200 条：状态 / 耗时 / 开始时间 / 重跑 / 清空）+ 取消 + ↑↓ 历史导航 + 运行中计数（上限 4）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;


/// <summary>输出区一行（echo / chunk / 尾行；IsError 控制错误色，WV-02；Kind 决定行样式）。</summary>
public sealed class TerminalLine
{
    public TerminalLine(string text, bool isError = false, TerminalLineKind kind = TerminalLineKind.Output)
    {
        Text = text;
        IsError = isError;
        Kind = kind;
    }

    public string Text { get; }

    public bool IsError { get; }

    public TerminalLineKind Kind { get; }
}

/// <summary>历史面板一行（CommandRecord + 派生展示字段，x:Bind 直绑）。</summary>
public sealed class TerminalHistoryRow : ObservableObject
{
    public TerminalHistoryRow(CommandRecord record, int timeoutMs)
    {
        Record = record;
        TimeoutMs = timeoutMs;
    }

    public CommandRecord Record { get; private set; }

    /// <summary>运行时使用的超时（重跑沿用原 timeoutMs，PageSpec §4.6；CommandRecord 无此字段，随行记忆）。</summary>
    public int TimeoutMs { get; }

    /// <summary>命令（截断 80 字符，PageSpec §4.6 区块 C）。</summary>
    public string CommandPreview => Record.Command.Length <= 80 ? Record.Command : Record.Command[..80] + "…";

    public string StatusLabel => DictText.LabelOf(DictText.CommandStatus, Record.Status);

    /// <summary>状态色：成功绿 / 失败红 / 超时黄 / 其他灰。</summary>
    public bool IsOk => Record.Status == CommandStatusCodes.Succeeded;

    public bool IsBad => Record.Status is CommandStatusCodes.Failed or CommandStatusCodes.Timeout;

    public string DurationText => DictText.DurationText(Record.DurationMs);

    public string StartedAtText => FormatTime(Record.StartedAt);

    public void Update(CommandRecord record)
    {
        Record = record;
        OnPropertyChanged(nameof(Record));
        OnPropertyChanged(nameof(CommandPreview));
        OnPropertyChanged(nameof(StatusLabel));
        OnPropertyChanged(nameof(IsOk));
        OnPropertyChanged(nameof(IsBad));
        OnPropertyChanged(nameof(DurationText));
        OnPropertyChanged(nameof(StartedAtText));
    }

    private static string FormatTime(string iso)
    {
        // DateTimeOffset 取发射时的钟面时间（不随本机时区平移）
        if (!DateTimeOffset.TryParse(iso, out var t))
        {
            return iso;
        }

        return t.LocalDateTime.Date == DateTime.Today ? t.LocalDateTime.ToString("HH:mm:ss") : t.LocalDateTime.ToString("MM-dd HH:mm:ss");
    }
}

public partial class TerminalViewModel : ObservableObject
{
    public const int HistoryMax = 200;
    public const int RunningLimit = 4;
    public const int OutputMax = 5000;
    public const int TimeoutMinSeconds = 1;
    public const int TimeoutMaxSeconds = 600;
    public const string EmptyText = "输入一条 shell 命令，回车运行。↑ ↓ 浏览历史。";

    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private readonly IDisposable _eventsSubscription;

    /// <summary>每设备会话内历史（I-09：渲染层按设备保存，200 条，倒序最新在上）。</summary>
    private readonly Dictionary<string, List<CommandRecord>> _historyBySerial = [];

    /// <summary>进行中的命令（commandId → serial）。</summary>
    private readonly Dictionary<string, string> _runningByCommandId = [];

    /// <summary>已回显 / 已写尾行的命令 id（start 事件与 invoke 终态去重）。</summary>
    private readonly HashSet<string> _echoDone = [];
    private readonly HashSet<string> _tailDone = [];

    public TerminalViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher, Action<string>? log = null)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _log = log;
        RunCommand = new AsyncRelayCommand(RunAsync, () => CanRun);
        CancelCommand = new AsyncRelayCommand(CancelAsync, () => HasRunning);
        ClearHistoryCommand = new RelayCommand(ClearHistory);
        _eventsSubscription = _client.CommandEvents.Subscribe(ApplyCommandEvent);
    }

    /// <summary>输出区（当前设备）。</summary>
    public ObservableCollection<TerminalLine> Lines { get; } = [];

    /// <summary>历史面板（当前设备）。</summary>
    public ObservableCollection<TerminalHistoryRow> History { get; } = [];

    [ObservableProperty]
    private string _commandText = string.Empty;

    /// <summary>超时文本（秒，默认 30，1–600 → timeoutMs；TextBox 直绑字符串，解析见 TimeoutSeconds）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(TimeoutHint))]
    private string _timeoutText = "30";

    /// <summary>超时（秒；非法输入返回 0，由 CanRun / 提示拦下）。</summary>
    public int TimeoutSeconds => int.TryParse(TimeoutText, out var t) ? t : 0;

    /// <summary>历史导航指针（-1 = 不在历史中；↑↓ 移动并填充输入框）。</summary>
    private int _historyNavIndex = -1;

    /// <summary>当前设备 serial（门控与按设备分流）。</summary>
    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>输入区进行中（「运行中」；PageSpec §4.6）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsBusy))]
    private bool _isRunningRequest;

    /// <summary>状态 / 失败提示（CMD_ARG_* / 设备通用错误等）。</summary>
    [ObservableProperty]
    private string? _statusText;

    public bool IsBusy => IsRunningRequest;

    /// <summary>当前设备运行中命令数（「运行中 N」，上限 4）。</summary>
    public int RunningCount => CountRunningForSerial(LastSerial);

    public string RunningText => $"运行中 {RunningCount}";

    /// <summary>是否有运行中命令（取消按钮可用）。</summary>
    public bool HasRunning => RunningCount > 0;

    /// <summary>输出区非空（空态文案切换）。</summary>
    public bool HasLines => Lines.Count > 0;

    /// <summary>历史非空（清空按钮可见）。</summary>
    public bool HasHistory => History.Count > 0;

    /// <summary>运行可用：设备可用、非空 ≤ 4096、超时范围、运行数未达上限、不在请求中。</summary>
    public bool CanRun =>
        HasUsableDevice
        && !IsRunningRequest
        && CommandText.Length > 0
        && CommandText.Length <= 4096
        && TimeoutSeconds >= TimeoutMinSeconds
        && TimeoutSeconds <= TimeoutMaxSeconds
        && RunningCount < RunningLimit;

    /// <summary>超时范围提示。</summary>
    public string TimeoutHint =>
        TimeoutSeconds is >= TimeoutMinSeconds and <= TimeoutMaxSeconds ? string.Empty : $"超时须在 {TimeoutMinSeconds}–{TimeoutMaxSeconds} 秒";

    /// <summary>设备门控（同控制台页）。</summary>
    public bool HasUsableDevice => _currentDevice()?.State == DeviceStateCodes.Device;

    public string? GateBannerText => GateText(_currentDevice());

    public bool ShowGate => !HasUsableDevice;

    public IAsyncRelayCommand RunCommand { get; }

    public IAsyncRelayCommand CancelCommand { get; }

    public IRelayCommand ClearHistoryCommand { get; }

    /// <summary>清空历史确认文案（View 弹确认；PageSpec §4.6「清空本设备的命令历史？」）。</summary>
    public const string ClearHistoryConfirm = "清空本设备的命令历史？";

    /// <summary>页面激活：切设备 → 输出清空 + 载入该设备历史。</summary>
    public void Activate()
    {
        var serial = _currentDevice()?.Serial;
        LastSerial = serial;
        OnPropertyChanged(nameof(HasUsableDevice));
        OnPropertyChanged(nameof(ShowGate));
        OnPropertyChanged(nameof(GateBannerText));
        OnPropertyChanged(nameof(RunningCount));
        OnPropertyChanged(nameof(RunningText));
        OnPropertyChanged(nameof(HasRunning));
        Lines.Clear();
        History.Clear();
        _historyNavIndex = -1;
        if (serial is not null && _historyBySerial.TryGetValue(serial, out var list))
        {
            foreach (var record in list)
            {
                History.Add(new TerminalHistoryRow(record, TimeoutFromRecord(record.Id) ?? TimeoutSeconds * 1000));
            }
        }

        RunCommand.NotifyCanExecuteChanged();
        CancelCommand.NotifyCanExecuteChanged();
    }

    /// <summary>运行（回车 / 「运行」）：shell.run { serial, command, timeoutMs }；响应为终态记录。</summary>
    private async Task RunAsync()
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !CanRun)
        {
            return;
        }

        var command = CommandText;
        var timeoutMs = TimeoutSeconds * 1000;
        IsRunningRequest = true;
        StatusText = null;
        RunCommand.NotifyCanExecuteChanged();
        try
        {
            var record = await _client.RequestAsync<CommandRecord>(
                "shell.run", new { serial, command, timeoutMs },
                timeout: TimeSpan.FromMilliseconds(timeoutMs + 30_000)).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                FinishRecord(record, timeoutMs);
                IsRunningRequest = false;
                RunCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                StatusText = ErrorText.Of(e);
                IsRunningRequest = false;
                RunCommand.NotifyCanExecuteChanged();
            });
        }
        catch (OperationCanceledException)
        {
            _dispatcher.Post(() =>
            {
                IsRunningRequest = false;
                RunCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>取消运行中命令：shell.cancel { commandId }（终态经广播；PageSpec §4.6「不失败」）。</summary>
    private async Task CancelAsync()
    {
        var commandId = FirstRunningIdForSerial(LastSerial);
        if (commandId is null)
        {
            return;
        }

        try
        {
            await _client.RequestAsync<bool>("shell.cancel", new { commandId }).ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"shell.cancel 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
        }
    }

    /// <summary>重跑：shell.run（原 command 与 timeoutMs，PageSpec §4.6；timeoutMs 无记录时沿用输入框当前值）。</summary>
    public async Task RerunAsync(TerminalHistoryRow row)
    {
        CommandText = row.Record.Command;
        var remembered = TimeoutFromRecord(row.Record.Id);
        if (remembered is not null)
        {
            TimeoutText = Math.Clamp(remembered.Value / 1000, TimeoutMinSeconds, TimeoutMaxSeconds).ToString();
        }

        await RunAsync().ConfigureAwait(true);
    }

    /// <summary>按命令 id 查记录（活动流水 command 行详情抽屉：本机命令完整 stdout/stderr，PageSpec §4.8）。</summary>
    public CommandRecord? FindRecord(string commandId)
    {
        foreach (var list in _historyBySerial.Values)
        {
            var record = list.FirstOrDefault(r => r.Id == commandId);
            if (record is not null)
            {
                return record;
            }
        }

        return null;
    }

    /// <summary>清空历史（本设备，store 本地操作；确认由 View 承担）。</summary>
    public void ClearHistory()
    {
        var serial = LastSerial;
        if (serial is null)
        {
            return;
        }

        _historyBySerial.Remove(serial);
        History.Clear();
    }

    /// <summary>↑ / ↓ 历史导航：返回应填入输入框的命令（无变化返回 null；↓ 走到头回空）。</summary>
    public string? NavigateHistory(int direction)
    {
        var serial = LastSerial;
        if (serial is null || !_historyBySerial.TryGetValue(serial, out var list) || list.Count == 0)
        {
            return null;
        }

        // 最新在上（list 倒序）；导航指针 = 距最新几步（0 = 最新，max = 最旧）；↓ 走过头回空并退出导航
        var max = list.Count - 1;
        int next;
        if (_historyNavIndex < 0)
        {
            next = direction < 0 ? 0 : -1;
        }
        else
        {
            next = direction < 0
                ? Math.Min(max, _historyNavIndex + 1)
                : _historyNavIndex - 1;
        }

        if (next == _historyNavIndex)
        {
            return null;
        }

        _historyNavIndex = next;
        return next < 0 ? string.Empty : list[next].Command;
    }

    /// <summary>event.command 三态流式（IPC 契约 4.4.3；start 回显 / chunk 追加 / state 尾行 + 历史）。</summary>
    public void ApplyCommandEvent(CommandEvent e)
    {
        _dispatcher.Post(() =>
        {
            switch (e.Kind)
            {
                case CommandEventKinds.Start when e.Record is not null:
                    if (e.Record.Status == CommandStatusCodes.Running)
                    {
                        _runningByCommandId[e.CommandId] = e.Serial;
                    }

                    if (!_echoDone.Contains(e.CommandId))
                    {
                        _echoDone.Add(e.CommandId);
                        if (e.Serial == LastSerial)
                        {
                            AppendEcho(e.Record.Command);
                        }
                    }

                    UpdateHistory(e.Record);
                    break;

                case CommandEventKinds.Chunk when e.Text is not null:
                    if (e.Serial == LastSerial)
                    {
                        AppendChunk(e.Text, e.Stream == OutputStreamCodes.Stderr);
                    }

                    break;

                case CommandEventKinds.State when e.Record is not null:
                    _runningByCommandId.Remove(e.CommandId);
                    if (!_tailDone.Contains(e.CommandId))
                    {
                        _tailDone.Add(e.CommandId);
                        if (e.Serial == LastSerial)
                        {
                            AppendTail(e.Record);
                        }
                    }

                    UpdateHistory(e.Record);
                    break;
            }

            NotifyRunStateChanged();
        });
    }

    /// <summary>shell.run 的终态响应落地（事件先行；此处补齐缺失的回显 / 尾行，去重）。</summary>
    private void FinishRecord(CommandRecord record, int timeoutMs)
    {
        _timeoutsById[record.Id] = timeoutMs;
        _runningByCommandId.Remove(record.Id);
        if (!_echoDone.Contains(record.Id))
        {
            _echoDone.Add(record.Id);
            if (record.Serial == LastSerial)
            {
                AppendEcho(record.Command);
            }
        }

        if (!_tailDone.Contains(record.Id))
        {
            _tailDone.Add(record.Id);
            if (record.Serial == LastSerial)
            {
                AppendTail(record);
            }
        }

        UpdateHistory(record);
        NotifyRunStateChanged();
    }

    private readonly Dictionary<string, int> _timeoutsById = [];

    private int? TimeoutFromRecord(string id) => _timeoutsById.TryGetValue(id, out var t) ? t : null;

    /// <summary>输出区：回显行（$ <command>，PageSpec §4.6）。</summary>
    private void AppendEcho(string command) => AddLine(new TerminalLine($"$ {command}", kind: TerminalLineKind.Echo));

    /// <summary>输出区：chunk 拆行追加（stdout 默认色 / stderr 错误色；长输出裁到 OutputMax）。</summary>
    private void AppendChunk(string text, bool isStderr)
    {
        var normalized = text.Replace("\r\n", "\n").TrimEnd('\n');
        foreach (var line in normalized.Split('\n'))
        {
            AddLine(new TerminalLine(line, isStderr, isStderr ? TerminalLineKind.Error : TerminalLineKind.Output));
        }
    }

    /// <summary>输出区：尾行（timeout →「超过 N 秒未结束，已终止」/ cancelled →「已取消」/ 其余「退出码 · 耗时 · 状态」；truncated 附注）。</summary>
    private void AppendTail(CommandRecord record)
    {
        var tail = record.Status switch
        {
            CommandStatusCodes.Timeout => $"超过 {Math.Max(1, record.DurationMs / 1000)} 秒未结束，已终止",
            CommandStatusCodes.Cancelled => "已取消",
            _ => $"退出码 {record.ExitCode?.ToString() ?? "—"} · {DictText.DurationText(record.DurationMs)} · {DictText.LabelOf(DictText.CommandStatus, record.Status)}",
        };
        if (record.Truncated)
        {
            tail += " · 输出超过 1 MB，已截断";
        }

        AddLine(new TerminalLine(tail, record.Status is CommandStatusCodes.Failed or CommandStatusCodes.Timeout, TerminalLineKind.Tail));
    }

    private void AddLine(TerminalLine line)
    {
        Lines.Add(line);
        while (Lines.Count > OutputMax)
        {
            Lines.RemoveAt(0);
        }
    }

    /// <summary>历史：插入 / 更新（倒序最新在上，200 条上限；仅当前设备刷新面板）。</summary>
    private void UpdateHistory(CommandRecord record)
    {
        var serial = record.Serial;
        if (!_historyBySerial.TryGetValue(serial, out var list))
        {
            list = [];
            _historyBySerial[serial] = list;
        }

        var existing = list.FindIndex(r => r.Id == record.Id);
        if (existing >= 0)
        {
            list[existing] = record;
        }
        else
        {
            list.Insert(0, record);
            if (list.Count > HistoryMax)
            {
                list.RemoveAt(list.Count - 1);
            }
        }

        if (serial != LastSerial)
        {
            return;
        }

        var rowIndex = -1;
        for (var i = 0; i < History.Count; i++)
        {
            if (History[i].Record.Id == record.Id)
            {
                rowIndex = i;
                break;
            }
        }

        if (rowIndex >= 0)
        {
            History[rowIndex].Update(record);
        }
        else
        {
            History.Insert(0, new TerminalHistoryRow(record, TimeoutFromRecord(record.Id) ?? TimeoutSeconds * 1000));
            while (History.Count > HistoryMax)
            {
                History.RemoveAt(History.Count - 1);
            }
        }
    }

    private void NotifyRunStateChanged()
    {
        OnPropertyChanged(nameof(RunningCount));
        OnPropertyChanged(nameof(RunningText));
        OnPropertyChanged(nameof(HasRunning));
        CancelCommand.NotifyCanExecuteChanged();
        RunCommand.NotifyCanExecuteChanged();
    }

    private int CountRunningForSerial(string? serial) =>
        serial is null ? 0 : _runningByCommandId.Values.Count(v => v == serial);

    private string? FirstRunningIdForSerial(string? serial)
    {
        foreach (var kv in _runningByCommandId)
        {
            if (kv.Value == serial)
            {
                return kv.Key;
            }
        }

        return null;
    }

    /// <summary>门控文案（共用口径见 Services/DeviceGate）。</summary>
    internal static string? GateText(Device? device) => DeviceGate.Text(device);
}
