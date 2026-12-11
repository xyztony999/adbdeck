// 日志页 ViewModel（批次②，行为基准 device-console PageSpec §4.7）：
// 进入自动 logcat.start（沿用上次过滤）、离开 / 切设备自动 stop；过滤栏（级别 / 标签 / 进程 / 关键字）防抖 300 ms
// → logcat.updateFilters（会话 id 不变）；event.logcat 流式行批 → 渲染缓冲尾部 2 000 行 + 接收 / 丢弃计数 + 自动滚动。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>日志表一行（派生展示字段，x:Bind 直绑；时间按 HH:mm:ss.mmm）。</summary>
public sealed class LogcatRow
{
    public LogcatRow(LogcatLine line)
    {
        TimeText = FormatTime(line.Time);
        PidText = line.Pid.ToString();
        Level = line.Level;
        LevelLabel = DictText.LabelOf(DictText.LogLevel, line.Level);
        IsErrorLevel = line.Level is LogLevelCodes.Error or LogLevelCodes.Fatal;
        Tag = line.Tag;
        Message = line.Message;
    }

    public string TimeText { get; }

    public string PidText { get; }

    /// <summary>log_level 的 code（级别 Tag）。</summary>
    public string Level { get; }

    public string LevelLabel { get; }

    /// <summary>E / F 用错误色（dict log_level 颜色映射；F 加粗）。</summary>
    public bool IsErrorLevel { get; }

    /// <summary>级别色调（dict log_level 颜色映射：D 蓝 / I 绿 / W 黄 / E·F 红 / V 灰）。</summary>
    public PillTone LevelTone => DictText.LogLevelTone(Level);

    public string Tag { get; }

    public string Message { get; }

    private static string FormatTime(string iso)
    {
        // DateTimeOffset 取发射时的钟面时间（不随本机时区平移）
        if (!DateTimeOffset.TryParse(iso, out var t))
        {
            return iso;
        }

        return t.LocalDateTime.ToString("HH:mm:ss.fff");
    }
}

public partial class LogsViewModel : ObservableObject
{
    public const int RenderMax = 2000;
    public const int FilterDebounceMs = 300;
    public const string WaitingText = "等待日志…";
    public const string FilterEmptyText = "当前过滤条件下暂无日志";

    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private readonly IDisposable _eventsSubscription;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    private CancellationTokenSource? _debounceCts;

    public LogsViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher, Action<string>? log = null, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _log = log;
        _delay = delay ?? ((t, ct) => Task.Delay(t, ct));
        StartCommand = new AsyncRelayCommand(StartAsync, () => CanStart);
        StopCommand = new AsyncRelayCommand(StopAsync, () => IsRunning);
        ClearScreenCommand = new RelayCommand(ClearScreen);
        _eventsSubscription = _client.LogcatEvents.Subscribe(ApplyLogcatEvent);
    }

    /// <summary>渲染缓冲尾部 2 000 行（PageSpec §4.7 区块 C）。</summary>
    public ObservableCollection<LogcatRow> Lines { get; } = [];

    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>最低级别（V–F，默认 V；dict log_level 顺序）。</summary>
    [ObservableProperty]
    private string _levelMin = LogLevelCodes.Verbose;

    /// <summary>标签（自由输入，逗号 / 空格分隔，可 tag 或 tag:level；WinUI 无 tags 多选控件——文本框替代，deviations 登记）。</summary>
    [ObservableProperty]
    private string _tagsText = string.Empty;

    /// <summary>进程号（可空）。</summary>
    [ObservableProperty]
    private string _pidText = string.Empty;

    /// <summary>关键字（包含匹配，防抖）。</summary>
    [ObservableProperty]
    private string _keyword = string.Empty;

    /// <summary>会话 id（log_ 前缀；null = 无会话）。</summary>
    [ObservableProperty]
    private string? _sessionId;

    /// <summary>会话运行中。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsStopped))]
    private bool _isRunning;

    /// <summary>已接收行数（会话累计）。</summary>
    [ObservableProperty]
    private int _receivedCount;

    /// <summary>已丢弃行数（核心滚动缓冲溢出的累计值，event.logcat.dropped 每批带当前总数）。</summary>
    [ObservableProperty]
    private int _droppedCount;

    /// <summary>会话结束原因文案（ended 时非空）。</summary>
    [ObservableProperty]
    private string? _endText;

    /// <summary>失败文案（LOG_START_FAILED / LOG_ARG_INVALID）。</summary>
    [ObservableProperty]
    private string? _failureText;

    /// <summary>自动滚动（默认开；滚到底部恢复由 View 上报）。</summary>
    [ObservableProperty]
    private bool _autoScroll = true;

    /// <summary>启动 / 停止请求进行中。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsBusy))]
    private bool _isStartingOrStopping;

    public bool IsBusy => IsStartingOrStopping;

    public bool IsStopped => !IsRunning;

    /// <summary>设备门控。</summary>
    public bool HasUsableDevice => _currentDevice()?.State == DeviceStateCodes.Device;

    public string? GateBannerText => GateText(_currentDevice());

    public bool ShowGate => !HasUsableDevice;

    /// <summary>状态行（PageSpec §4.7 区块 B）：运行中「运行中 · 已接收 N 行 · 已丢弃 N 行」；ended 按原因。</summary>
    public string StatusLine
    {
        get
        {
            if (IsRunning)
            {
                return $"运行中 · 已接收 {ReceivedCount} 行" + (DroppedCount > 0 ? $" · 已丢弃 {DroppedCount} 行" : string.Empty);
            }

            if (EndText is not null)
            {
                return $"已停止 · 已接收 {ReceivedCount} 行" + (DroppedCount > 0 ? $" · 已丢弃 {DroppedCount} 行" : string.Empty);
            }

            return "未开始";
        }
    }

    /// <summary>空态：运行中缓冲为空 → 「等待日志…」；已结束且无行 → 「当前过滤条件下暂无日志」（PageSpec §4.7）。</summary>
    public string EmptyStateText => IsRunning ? WaitingText : FilterEmptyText;

    /// <summary>空态可见。</summary>
    public bool IsEmpty => Lines.Count == 0;

    /// <summary>级别下拉（V–F，dict log_level 同源顺序）。</summary>
    public IReadOnlyList<KeyCodeItem> Levels { get; } =
        LogLevelCodes.Order.Select(code => new KeyCodeItem(code, DictText.LabelOf(DictText.LogLevel, code))).ToList();

    public bool CanStart => HasUsableDevice && !IsRunning && !IsStartingOrStopping;

    public IAsyncRelayCommand StartCommand { get; }

    public IAsyncRelayCommand StopCommand { get; }

    public IRelayCommand ClearScreenCommand { get; }

    /// <summary>清屏（本地操作：清空渲染缓冲，PageSpec §4.7）。</summary>
    public void ClearScreen() => Lines.Clear();

    /// <summary>页面激活：进入且 state=device 自动开始（沿用上次过滤条件，PageSpec §4.7 进入行为）。</summary>
    public async Task ActivateAsync()
    {
        var serial = _currentDevice()?.Serial;
        var deviceChanged = serial != LastSerial;
        LastSerial = serial;
        OnPropertyChanged(nameof(HasUsableDevice));
        OnPropertyChanged(nameof(ShowGate));
        OnPropertyChanged(nameof(GateBannerText));
        StartCommand.NotifyCanExecuteChanged();
        if (deviceChanged)
        {
            Lines.Clear();
            ReceivedCount = 0;
            DroppedCount = 0;
            EndText = null;
            OnPropertyChanged(nameof(StatusLine));
            OnPropertyChanged(nameof(IsEmpty));
        }

        if (HasUsableDevice && !IsRunning)
        {
            await StartAsync().ConfigureAwait(true);
        }
    }

    /// <summary>页面离开：自动停止（PageSpec §4.7 离开行为；切换设备亦然）。</summary>
    public async Task DeactivateAsync()
    {
        if (IsRunning)
        {
            await StopAsync().ConfigureAwait(true);
        }
    }

    /// <summary>开始：logcat.start { serial, filters }（无过滤时不传 filters）。</summary>
    public async Task StartAsync()
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || IsRunning || IsStartingOrStopping)
        {
            return;
        }

        IsStartingOrStopping = true;
        FailureText = null;
        StartCommand.NotifyCanExecuteChanged();
        try
        {
            var filters = BuildFilters();
            var payload = filters is null
                ? (object)new Dictionary<string, object?> { ["serial"] = serial }
                : new Dictionary<string, object?> { ["serial"] = serial, ["filters"] = filters };
            var session = await _client.RequestAsync<LogcatSession>("logcat.start", payload).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                SessionId = session.Id;
                IsRunning = true;
                EndText = null;
                OnPropertyChanged(nameof(StatusLine));
                StartCommand.NotifyCanExecuteChanged();
                StopCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                FailureText = ErrorText.Of(e);
                StartCommand.NotifyCanExecuteChanged();
            });
        }
        finally
        {
            _dispatcher.Post(() =>
            {
                IsStartingOrStopping = false;
                StartCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>停止：logcat.stop { sessionId }（PageSpec §4.7「不失败」）。</summary>
    private async Task StopAsync()
    {
        var sessionId = SessionId;
        if (sessionId is null || IsStartingOrStopping)
        {
            return;
        }

        IsStartingOrStopping = true;
        StopCommand.NotifyCanExecuteChanged();
        try
        {
            await _client.RequestAsync<LogcatSession>("logcat.stop", new { sessionId }).ConfigureAwait(true);
            // ended 载荷会经 event.logcat 到达并驱动状态；响应到达即视为停止兜底
            _dispatcher.Post(() =>
            {
                if (IsRunning)
                {
                    IsRunning = false;
                    EndText ??= DictText.LabelOf(DictText.LogcatEndReason, LogcatEndReasonCodes.Stopped);
                    OnPropertyChanged(nameof(StatusLine));
                }

                StopCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"logcat.stop 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
        }
        finally
        {
            _dispatcher.Post(() =>
            {
                IsStartingOrStopping = false;
                StartCommand.NotifyCanExecuteChanged();
                StopCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>过滤变更入口（View 在文本变更时调用）：防抖 300 ms → logcat.updateFilters（会话 id 不变，IPC-9）。</summary>
    public void OnFiltersChanged()
    {
        _debounceCts?.Cancel();
        if (!IsRunning || SessionId is null)
        {
            return;
        }

        var cts = new CancellationTokenSource();
        _debounceCts = cts;
        _ = DebounceUpdateAsync(cts);
    }

    private async Task DebounceUpdateAsync(CancellationTokenSource cts)
    {
        try
        {
            await _delay(TimeSpan.FromMilliseconds(FilterDebounceMs), cts.Token).ConfigureAwait(true);
            var sessionId = SessionId;
            var filters = BuildFilters();
            if (sessionId is null || filters is null || cts.IsCancellationRequested)
            {
                return;
            }

            await _client.RequestAsync<LogcatSession>("logcat.updateFilters", new { sessionId, filters }, cts.Token).ConfigureAwait(true);
            _dispatcher.Post(() => FailureText = null);
        }
        catch (OperationCanceledException)
        {
            // 新的过滤变更接管
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => FailureText = ErrorText.Of(e));
        }
        finally
        {
            if (_debounceCts == cts)
            {
                _debounceCts = null;
                cts.Dispose();
            }
        }
    }

    /// <summary>组装 LogcatFilters（全空 → null，省略可选载荷）。</summary>
    private LogcatFilters? BuildFilters()
    {
        var tags = TagsText
            .Split([',', ' ', ';', '，'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Distinct(StringComparer.Ordinal)
            .ToList();
        int? pid = int.TryParse(PidText, out var p) && p > 0 ? p : null;
        var filters = new LogcatFilters
        {
            LevelMin = LevelMin,
            Tags = tags.Count > 0 ? tags : null,
            Pid = pid,
            Keyword = string.IsNullOrWhiteSpace(Keyword) ? null : Keyword.Trim(),
        };
        return filters.IsEmpty && filters.LevelMin == LogLevelCodes.Verbose ? null : filters;
    }

    /// <summary>event.logcat 流式：行批追加（尾部 2 000 行）+ 计数 + ended 终态（IPC 契约 4.4.3）。</summary>
    public void ApplyLogcatEvent(LogcatEventPayload e)
    {
        _dispatcher.Post(() =>
        {
            if (e.SessionId != SessionId)
            {
                return; // 旧会话残留批次（切换 / 重启后到达）不入缓冲
            }

            foreach (var line in e.Lines)
            {
                Lines.Add(new LogcatRow(line));
            }

            while (Lines.Count > RenderMax)
            {
                Lines.RemoveAt(0);
            }

            ReceivedCount += e.Lines.Count;
            // dropped 是会话累计值（核心滚动缓冲的溢出计数，每批都带当前总数），不是本批增量：累加会滚雪球
            if (e.Dropped > DroppedCount)
            {
                DroppedCount = e.Dropped;
            }

            if (e.Ended is not null)
            {
                IsRunning = false;
                if (e.Ended.DroppedLines > DroppedCount)
                {
                    DroppedCount = e.Ended.DroppedLines;
                }

                // device_lost →「设备离线，日志已停止」（PageSpec §4.7 区块 B）；其余用字典文案
                EndText = e.Ended.EndReason == LogcatEndReasonCodes.DeviceLost
                    ? "设备离线，日志已停止"
                    : DictText.LabelOf(DictText.LogcatEndReason, e.Ended.EndReason);
                StartCommand.NotifyCanExecuteChanged();
                StopCommand.NotifyCanExecuteChanged();
            }

            OnPropertyChanged(nameof(StatusLine));
            OnPropertyChanged(nameof(IsEmpty));
        });
    }

    /// <summary>门控文案（共用口径见 Services/DeviceGate）。</summary>
    internal static string? GateText(Device? device) => DeviceGate.Text(device);
}
