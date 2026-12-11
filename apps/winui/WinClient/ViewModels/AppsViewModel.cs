// 应用页 ViewModel（批次②，行为基准 device-console PageSpec §4.4 全量）：
// 范围（第三方 / 全部，默认第三方）+ 关键字（300 ms 防抖）+ 刷新（每次实读无缓存）+ partial 提示条；
// 行操作 启动 / 停止 / 卸载（system 隐藏卸载）；安装（FileOpenPicker 本地多选 → 确认 → apps.install → 自动刷新）；
// 应用名列默认包名，显示名**自动按视口拉取**（2026-12-11 用户指示，ADR-019 修订）：行进入视口即入队，
// 串行队列逐个 apps.label（区间读轻量但不并发，队列有上限防快滑洪泛——看不到的丢弃，滚回来会再入队），
// 会话内存缓存（换设备清空，IPC-16），失败的应用本次会话不自动重试、点按名称可手动重试。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>应用行（显示名会话缓存 + 行级 busy；x:Bind 直绑）。</summary>
public sealed class AppRow : ObservableObject
{
    public AppRow(AppInfo info, string displayName)
    {
        Info = info;
        _displayName = displayName;
    }

    public AppInfo Info { get; private set; }

    public string Package => Info.Package;

    /// <summary>显示名（默认包名；apps.label 成功后替换，title 仍为包名）。</summary>
    private string _displayName;

    public string DisplayName
    {
        get => _displayName;
        private set
        {
            _displayName = value;
            OnPropertyChanged(nameof(DisplayName));
            OnPropertyChanged(nameof(IsLabeled));
        }
    }

    /// <summary>已取得显示名（区别于默认包名；卸载确认 / 启动成功提示用它）。</summary>
    public bool IsLabeled => DisplayName != Package;

    public bool IsSystem => Info.System;

    /// <summary>卸载仅对非系统应用可见（PageSpec §6.2）。</summary>
    public bool CanUninstall => !Info.System;

    public string VersionDisplay => Info.VersionName is null && Info.VersionCode is null
        ? "—"
        : $"{Info.VersionName ?? "—"}（{Info.VersionCode?.ToString() ?? "—"}）";

    public bool Enabled => Info.Enabled;

    public string EnabledLabel => Info.Enabled ? "已启用" : "已停用";

    /// <summary>行级操作进行中（启动 / 停止 / 卸载 / 显示名解析）。</summary>
    private bool _busy;

    public bool IsBusy
    {
        get => _busy;
        private set
        {
            _busy = value;
            OnPropertyChanged(nameof(IsBusy));
        }
    }

    /// <summary>名称列解析进行中（转圈）。</summary>
    private bool _labelLoading;

    public bool IsLabelLoading
    {
        get => _labelLoading;
        private set
        {
            _labelLoading = value;
            OnPropertyChanged(nameof(IsLabelLoading));
        }
    }

    public void UpdateInfo(AppInfo info, string displayName)
    {
        Info = info;
        _displayName = displayName;
        OnPropertyChanged(nameof(Info));
        OnPropertyChanged(nameof(Package));
        OnPropertyChanged(nameof(DisplayName));
        OnPropertyChanged(nameof(IsLabeled));
        OnPropertyChanged(nameof(IsSystem));
        OnPropertyChanged(nameof(CanUninstall));
        OnPropertyChanged(nameof(VersionDisplay));
        OnPropertyChanged(nameof(Enabled));
        OnPropertyChanged(nameof(EnabledLabel));
    }

    internal void SetBusy(bool busy)
    {
        IsBusy = busy;
    }

    internal void SetLabelLoading(bool loading)
    {
        IsLabelLoading = loading;
    }

    internal void SetDisplayName(string name) => DisplayName = name;
}

public partial class AppsViewModel : ObservableObject
{
    /// <summary>未注入持久缓存时的空实现（测试与旧路径保持原行为；App 装配时传真 store）。</summary>
    private sealed class NoLabelStore : IAppLabelStore
    {
        public static readonly NoLabelStore Instance = new();

        public AppLabelEntry? Lookup(string pkg, int? versionCode) => null;

        public void Put(string pkg, AppLabelEntry entry)
        {
        }
    }

    public const int KeywordDebounceMs = 300;
    public const string EmptyAllText = "设备上没有应用";
    public const string EmptyFilteredText = "没有匹配的应用";
    public const string PartialHint = "部分应用的版本信息未读取完整。";

    /// <summary>显示名自动拉取的队列上限（约两个视口行数）：快滑时不追着滚过去的位置拉，滚回来会再次入队。</summary>
    public const int LabelQueueCap = 60;

    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;

    /// <summary>显示名会话缓存（serial → (pkg → name)；换设备清空，IPC-16）。</summary>
    private readonly Dictionary<string, Dictionary<string, string>> _labelCache = new();

    /// <summary>显示名自动拉取的待办队列（视口实化入队，FIFO；超过上限丢最旧的）。</summary>
    private readonly Queue<AppRow> _labelQueue = new();

    /// <summary>队列成员判定（AppRow 引用去重；LoadAsync 重建行后旧引用留在集合里无害——出队时按缓存/失败表过滤）。</summary>
    private readonly HashSet<AppRow> _labelQueued = new();

    /// <summary>本会话拉取失败的包（serial → pkgs）：自动路径不再重试，点按可手动重试；换设备清空。</summary>
    private readonly Dictionary<string, HashSet<string>> _labelFailed = new(StringComparer.Ordinal);

    /// <summary>拉取工作循环在跑（单消费者：同一时刻只有一个 apps.label 在途，不与列表滚动争 adb）。</summary>
    private bool _labelWorkerRunning;

    /// <summary>工作循环任务句柄（观察口：测试等队列清空用；业务代码不等待它）。</summary>
    private Task _labelWorkerTask = Task.CompletedTask;

    /// <summary>当前（或最近一轮）拉取工作循环；队列清空后完成。</summary>
    public Task LabelWorkerIdle => _labelWorkerTask;

    /// <summary>显示名持久缓存（跨会话复用拉取结果；负缓存挡住解析不了的应用反复重拉，ADR-019 修订）。</summary>
    private readonly IAppLabelStore _labelStore;

    private CancellationTokenSource? _keywordCts;

    public AppsViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher, Action<string>? log = null, Func<TimeSpan, CancellationToken, Task>? delay = null, IAppLabelStore? labelStore = null)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _log = log;
        _delay = delay ?? ((t, ct) => Task.Delay(t, ct));
        _labelStore = labelStore ?? NoLabelStore.Instance;
        RefreshCommand = new AsyncRelayCommand(LoadAsync, () => HasUsableDevice && !IsLoading);
        UninstallCommand = new AsyncRelayCommand<AppRow>(row => UninstallAsync(row!), row => row is not null && !row.IsBusy && HasUsableDevice);
        StartCommand = new AsyncRelayCommand<AppRow>(row => StartAsync(row!), row => row is not null && !row.IsBusy && HasUsableDevice);
        StopCommand = new AsyncRelayCommand<AppRow>(row => StopAsync(row!), row => row is not null && !row.IsBusy && HasUsableDevice);
        FetchLabelCommand = new AsyncRelayCommand<AppRow>(row => FetchLabelAsync(row!), row => row is not null && HasUsableDevice);
    }

    public ObservableCollection<AppRow> Items { get; } = [];

    /// <summary>范围（third_party 默认 / all；PageSpec §4.4 查询条件）。</summary>
    [ObservableProperty]
    private string _scope = AppScopeCodes.ThirdParty;

    /// <summary>关键字（按包名子串；300 ms 防抖后重查）。</summary>
    [ObservableProperty]
    private string _keyword = string.Empty;

    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>加载中（表格加载态）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsLoading))]
    [NotifyPropertyChangedFor(nameof(ShowEmpty))]
    private bool _isLoadingList;

    public bool IsLoading => IsLoadingList;

    /// <summary>partial 提示条（AppListResult.partial=true）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowPartialHint))]
    private bool _isPartial;

    public bool ShowPartialHint => IsPartial;

    /// <summary>失败文案（APP_LIST_TIMEOUT 等）。</summary>
    [ObservableProperty]
    private string? _failureText;

    /// <summary>成功反馈（已安装 N 个应用 / 已卸载 / 已启动 <name> / 已停止）。</summary>
    [ObservableProperty]
    private string? _statusText;

    /// <summary>设备门控。</summary>
    public bool HasUsableDevice => DeviceGate.IsUsable(_currentDevice());

    public string? GateBannerText => DeviceGate.Text(_currentDevice());

    public bool ShowGate => !HasUsableDevice;

    /// <summary>空态文案（无应用 / 无匹配，PageSpec §4.4）。</summary>
    public string EmptyText => Keyword.Length > 0 ? EmptyFilteredText : EmptyAllText;

    public bool IsEmpty => Items.Count == 0;

    /// <summary>空态文案的可见性：读取中不显示（对照原 v-if="!loading && …"），否则真机上应用多时要读十几秒，会先闪一下「设备上没有应用」。</summary>
    public bool ShowEmpty => !IsLoadingList && Items.Count == 0;

    /// <summary>安装流程的待确认文件（View 弹确认框列出；确认后 ConfirmInstallAsync）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasPendingInstall))]
    private List<string>? _pendingInstallFiles;

    public bool HasPendingInstall => PendingInstallFiles is { Count: > 0 };

    /// <summary>APP_START_NO_LAUNCHER 时记录待补组件名的包（View 弹组件输入框）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasNoLauncherTarget))]
    private string? _noLauncherPackage;

    public bool HasNoLauncherTarget => NoLauncherPackage is not null;

    /// <summary>无入口应用的组件输入（pkg/activity）。</summary>
    [ObservableProperty]
    private string _componentText = string.Empty;

    public IAsyncRelayCommand RefreshCommand { get; }

    public IAsyncRelayCommand<AppRow> UninstallCommand { get; }

    public IAsyncRelayCommand<AppRow> StartCommand { get; }

    public IAsyncRelayCommand<AppRow> StopCommand { get; }

    public IAsyncRelayCommand<AppRow> FetchLabelCommand { get; }

    /// <summary>页面激活 / 切范围 / 搜索 / 刷新：apps.list { serial, scope, keyword }。</summary>
    public async Task LoadAsync()
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !HasUsableDevice)
        {
            return;
        }

        if (serial != LastSerial)
        {
            _labelCache.Clear(); // 换设备清空显示名缓存（IPC-16：会话内存、不持久化）
            _labelFailed.Clear(); // 换设备失败表同样作废
            _labelQueue.Clear(); // 丢弃旧设备的待拉取队列（滚回来会重新入队）
            _labelQueued.Clear();
            LastSerial = serial;
        }

        IsLoadingList = true;
        FailureText = null;
        RefreshCommand.NotifyCanExecuteChanged();
        var startedAt = DateTimeOffset.UtcNow;
        _log?.Invoke($"apps.list 发起 serial={serial} scope={Scope}");
        try
        {
            var keyword = Keyword.Trim();
            var payload = new Dictionary<string, object?> { ["serial"] = serial, ["scope"] = Scope };
            if (keyword.Length > 0)
            {
                payload["keyword"] = keyword;
            }

            // 核心对每个包各跑一次 dumpsys（整体 20 s 上限，启动期 adb 还被设备跟踪 / 环境检测争用），默认 30 s 的请求超时不够：放宽到 90 s
            var result = await _client.RequestAsync<AppListResult>("apps.list", payload, timeout: TimeSpan.FromSeconds(90)).ConfigureAwait(true);
            _log?.Invoke($"apps.list 返回 {result.Items.Count} 项 partial={result.Partial}，耗时 {(DateTimeOffset.UtcNow - startedAt).TotalMilliseconds:F0} ms");
            _dispatcher.Post(() =>
            {
                var cache = SessionCache(serial);
                Items.Clear();
                foreach (var info in result.Items)
                {
                    var name = cache.TryGetValue(info.Package, out var cached) ? cached : info.Package;
                    if (name == info.Package)
                    {
                        // 会话缓存没有：查持久缓存（ok → 直接用；unresolvable → 本会话不自动拉，点按可重试）
                        var entry = _labelStore.Lookup(info.Package, info.VersionCode);
                        if (entry is not null && entry.Status == AppLabelStore.StatusOk)
                        {
                            name = entry.Name;
                            cache[info.Package] = name;
                        }
                        else if (entry is not null && entry.Status == AppLabelStore.StatusUnresolvable)
                        {
                            FailedLabels(serial).Add(info.Package);
                        }
                    }

                    Items.Add(new AppRow(info, name));
                }

                IsPartial = result.Partial;
                OnPropertyChanged(nameof(IsEmpty));
                OnPropertyChanged(nameof(ShowEmpty));
                OnPropertyChanged(nameof(EmptyText));
                IsLoadingList = false;
                RefreshCommand.NotifyCanExecuteChanged();
            });
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"apps.list 失败：{e.Code ?? e.Kind.ToString()} {e.Message}，耗时 {(DateTimeOffset.UtcNow - startedAt).TotalMilliseconds:F0} ms");
            _dispatcher.Post(() =>
            {
                FailureText = ErrorText.Of(e);
                IsLoadingList = false;
                RefreshCommand.NotifyCanExecuteChanged();
            });
        }
        catch (Exception e)
        {
            // 响应解码等非通道错误：同样要落地成失败态，否则加载态一直转圈
            _log?.Invoke($"apps.list 异常：{e}");
            _dispatcher.Post(() =>
            {
                FailureText = $"应用列表加载失败：{e.Message}";
                IsLoadingList = false;
                RefreshCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>关键字变更（View 调用）：300 ms 防抖重查（PageSpec §4.4）。</summary>
    public void OnKeywordChanged()
    {
        _keywordCts?.Cancel();
        var cts = new CancellationTokenSource();
        _keywordCts = cts;
        _ = DebouncedLoadAsync(cts);
    }

    private async Task DebouncedLoadAsync(CancellationTokenSource cts)
    {
        try
        {
            await _delay(TimeSpan.FromMilliseconds(KeywordDebounceMs), cts.Token).ConfigureAwait(true);
            if (cts.IsCancellationRequested)
            {
                return;
            }

            await LoadAsync().ConfigureAwait(true);
        }
        catch (OperationCanceledException)
        {
            // 新输入接管
        }
        finally
        {
            if (_keywordCts == cts)
            {
                _keywordCts = null;
                cts.Dispose();
            }
        }
    }

    /// <summary>切换范围：立即重查（不防抖）。</summary>
    public async Task SetScopeAsync(string scope)
    {
        Scope = scope;
        await LoadAsync().ConfigureAwait(true);
    }

    /// <summary>点按应用名称 → 手动拉取（自动拉取失败后的重试口；缓存命中直接用；APP_LABEL_NOT_FOUND → 提示刷新；PARSE_FAILED → 提示继续用包名）。</summary>
    public async Task FetchLabelAsync(AppRow row)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || row is null || row.IsLabelLoading)
        {
            return;
        }

        if (_labelCache.TryGetValue(serial, out var cache) && cache.TryGetValue(row.Package, out var cached))
        {
            row.SetDisplayName(cached);
            return;
        }

        // 持久缓存命中（ok）→ 免拉取直接用；unresolvable → 继续走手动重试（结果覆盖负缓存）
        var storeEntry = _labelStore.Lookup(row.Package, row.Info.VersionCode);
        if (storeEntry is not null && storeEntry.Status == AppLabelStore.StatusOk)
        {
            SessionCache(serial)[row.Package] = storeEntry.Name;
            row.SetDisplayName(storeEntry.Name);
            return;
        }

        row.SetLabelLoading(true);
        try
        {
            var label = await _client.RequestAsync<AppLabel>("apps.label", new { serial, pkg = row.Package }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                SessionCache(serial)[row.Package] = label.Name;
                FailedLabels(serial).Remove(row.Package);
                _labelStore.Put(row.Package, new AppLabelEntry(label.Name, row.Info.VersionCode, AppLabelStore.StatusOk, Now()));
                row.SetDisplayName(label.Name);
                row.SetLabelLoading(false);
                StatusText = null;
            });
        }
        catch (SidecarException e) when (e.Code == "APP_LABEL_NOT_FOUND")
        {
            _dispatcher.Post(() =>
            {
                FailedLabels(serial).Add(row.Package);
                _labelStore.Put(row.Package, new AppLabelEntry(row.Package, row.Info.VersionCode, AppLabelStore.StatusUnresolvable, Now()));
                StatusText = "应用不存在，刷新列表";
                row.SetLabelLoading(false);
            });
        }
        catch (SidecarException e) when (e.Code == "APP_LABEL_PARSE_FAILED")
        {
            _dispatcher.Post(() =>
            {
                FailedLabels(serial).Add(row.Package);
                _labelStore.Put(row.Package, new AppLabelEntry(row.Package, row.Info.VersionCode, AppLabelStore.StatusUnresolvable, Now()));
                StatusText = "无法解析显示名，继续用包名";
                row.SetLabelLoading(false);
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                FailedLabels(serial).Add(row.Package);
                _labelStore.Put(row.Package, new AppLabelEntry(row.Package, row.Info.VersionCode, AppLabelStore.StatusUnresolvable, Now()));
                StatusText = ErrorText.Of(e) + "（重试可再点名称）";
                row.SetLabelLoading(false);
            });
        }
    }

    /// <summary>本设备的会话显示名缓存（懒建；换设备清空，IPC-16）。</summary>
    private Dictionary<string, string> SessionCache(string serial)
    {
        if (!_labelCache.TryGetValue(serial, out var c))
        {
            c = [];
            _labelCache[serial] = c;
        }

        return c;
    }

    private static string Now() => DateTimeOffset.UtcNow.ToString("O");

    /// <summary>本设备的失败包表（懒建）。</summary>
    private HashSet<string> FailedLabels(string serial)
    {
        if (!_labelFailed.TryGetValue(serial, out var set))
        {
            set = new HashSet<string>(StringComparer.Ordinal);
            _labelFailed[serial] = set;
        }

        return set;
    }

    /// <summary>
    /// 行进入视口（View 的 ListView.ContainerContentChanging 调用）：没名字、不在途、不在失败表 → 入队。
    /// 实化是按列表顺序成批触发的（视口行最先进队），队列满时**丢最新**——先入队的是用户最先看到的行；
    /// 被丢的缓冲行滚动时会随容器回收 / 重实化再次入队。串行工作循环见 RunLabelWorkerAsync。
    /// </summary>
    public void RequestLabelOnVisible(AppRow? row)
    {
        if (row is null || row.IsLabelLoading || row.IsLabeled)
        {
            return;
        }

        var serial = _currentDevice()?.Serial;
        if (serial is null || !HasUsableDevice)
        {
            return;
        }

        if (_labelCache.TryGetValue(serial, out var cache) && cache.TryGetValue(row.Package, out var cached))
        {
            row.SetDisplayName(cached);
            return;
        }

        // 持久缓存：ok → 直接用（顺带写回会话缓存）；unresolvable → 本会话不再自动拉（点按手动重试会重新解析）
        var entry = _labelStore.Lookup(row.Package, row.Info.VersionCode);
        if (entry is not null)
        {
            if (entry.Status == AppLabelStore.StatusOk)
            {
                SessionCache(serial)[row.Package] = entry.Name;
                row.SetDisplayName(entry.Name);
                return;
            }

            FailedLabels(serial).Add(row.Package);
            return;
        }

        if (FailedLabels(serial).Contains(row.Package) || _labelQueued.Contains(row))
        {
            return;
        }

        if (_labelQueue.Count >= LabelQueueCap)
        {
            // 上限防洪泛：丢最新（新来的缓冲行），保住先入队的视口行
            return;
        }

        _labelQueue.Enqueue(row);
        _labelQueued.Add(row);
        _log?.Invoke($"label 入队 pkg={row.Package} queue={_labelQueue.Count} cap={LabelQueueCap}");
        StartLabelWorker();
    }

    private void StartLabelWorker()
    {
        if (_labelWorkerRunning)
        {
            return;
        }

        _labelWorkerRunning = true;
        _labelWorkerTask = RunLabelWorkerAsync();
    }

    /// <summary>串行拉取循环：一次一个 apps.label（区间读轻量但走 adb 带宽，不并发也不一口气拉完），队列空即停。</summary>
    private async Task RunLabelWorkerAsync()
    {
        try
        {
            while (_labelQueue.Count > 0)
            {
                var row = _labelQueue.Dequeue();
                _labelQueued.Remove(row);
                var serial = _currentDevice()?.Serial;
                if (serial is null || !HasUsableDevice || serial != LastSerial)
                {
                    // 设备切走 / 失效：丢弃整个队列（新设备的列表重建后按视口重新入队）
                    _labelQueue.Clear();
                    _labelQueued.Clear();
                    return;
                }

                if (row.IsLabeled || FailedLabels(serial).Contains(row.Package))
                {
                    continue;
                }

                if (_labelCache.TryGetValue(serial, out var cache) && cache.TryGetValue(row.Package, out var cached))
                {
                    row.SetDisplayName(cached);
                    continue;
                }

                row.SetLabelLoading(true);
                try
                {
                    var label = await _client.RequestAsync<AppLabel>("apps.label", new { serial, pkg = row.Package }).ConfigureAwait(true);
                    _log?.Invoke($"apps.label 自动拉取成功 serial={serial} pkg={row.Package} name={label.Name}");
                    _dispatcher.Post(() =>
                    {
                        SessionCache(serial)[row.Package] = label.Name;
                        row.SetDisplayName(label.Name);
                        row.SetLabelLoading(false);
                        _labelStore.Put(row.Package, new AppLabelEntry(label.Name, row.Info.VersionCode, AppLabelStore.StatusOk, Now()));
                    });
                }
                catch (Exception e)
                {
                    // 自动路径静默失败：包名兜底，失败表挡住本会话的自动重试（点按名称可手动重试并看到错误文案）；
                    // 负缓存落盘，下次会话不再重拉（版本码更新后失效）
                    _log?.Invoke($"apps.label 自动拉取失败 serial={serial} pkg={row.Package}: {e.Message}");
                    _dispatcher.Post(() =>
                    {
                        FailedLabels(serial).Add(row.Package);
                        _labelStore.Put(row.Package, new AppLabelEntry(row.Package, row.Info.VersionCode, AppLabelStore.StatusUnresolvable, Now()));
                        row.SetLabelLoading(false);
                    });
                }
            }
        }
        finally
        {
            _labelWorkerRunning = false;
        }
    }

    /// <summary>安装确认后：apps.install { serial, apkPaths, replace: true } →「已安装 N 个应用」+ 自动刷新。</summary>
    public async Task ConfirmInstallAsync()
    {
        var serial = _currentDevice()?.Serial;
        var apkPaths = PendingInstallFiles;
        PendingInstallFiles = null;
        if (serial is null || apkPaths is not { Count: > 0 })
        {
            return;
        }

        IsLoadingList = false;
        StatusText = null;
        FailureText = null;
        try
        {
            var results = await _client.RequestAsync<List<AppOpResult>>(
                "apps.install", new { serial, apkPaths, replace = true },
                timeout: TimeSpan.FromMinutes(3)).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                StatusText = $"已安装 {results.Count} 个应用";
                OnPropertyChanged(nameof(StatusText));
            });
            await LoadAsync().ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => FailureText = ErrorText.Of(e));
        }
    }

    /// <summary>取消安装确认（清空待确认列表）。</summary>
    public void CancelInstall() => PendingInstallFiles = null;

    /// <summary>卸载（确认文案见 UninstallConfirm(row)；行移除后刷新）。</summary>
    public async Task UninstallAsync(AppRow row)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || row.IsBusy)
        {
            return;
        }

        row.SetBusy(true);
        StatusText = null;
        FailureText = null;
        try
        {
            await _client.RequestAsync<AppOpResult>("apps.uninstall", new { serial, pkg = row.Package }, timeout: TimeSpan.FromMinutes(2)).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                StatusText = "已卸载";
                OnPropertyChanged(nameof(StatusText));
            });
            await LoadAsync().ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                FailureText = ErrorText.Of(e);
            });
        }
    }

    /// <summary>卸载确认文案（显示名优先，PageSpec v1.8）。</summary>
    public static string UninstallConfirm(AppRow row) => $"卸载 {row.DisplayName}？应用数据会一并删除";

    /// <summary>启动（无入口 → 记录包名待补组件，View 弹输入框）。</summary>
    public async Task StartAsync(AppRow row)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || row.IsBusy)
        {
            return;
        }

        row.SetBusy(true);
        StatusText = null;
        FailureText = null;
        try
        {
            var result = await _client.RequestAsync<AppOpResult>("apps.start", new { serial, pkg = row.Package }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                StatusText = $"已启动 {row.DisplayName}";
                OnPropertyChanged(nameof(StatusText));
            });
        }
        catch (SidecarException e) when (e.Code == "APP_START_NO_LAUNCHER")
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                NoLauncherPackage = row.Package;
                ComponentText = $"{row.Package}/";
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                FailureText = ErrorText.Of(e);
            });
        }
    }

    /// <summary>无入口应用补组件名后启动（弹窗确定后调用）。</summary>
    public async Task ConfirmStartWithComponentAsync()
    {
        var serial = _currentDevice()?.Serial;
        var pkg = NoLauncherPackage;
        var component = ComponentText.Trim();
        NoLauncherPackage = null;
        if (serial is null || pkg is null || component.Length == 0)
        {
            return;
        }

        try
        {
            var result = await _client.RequestAsync<AppOpResult>("apps.start", new { serial, pkg, component }).ConfigureAwait(true);
            _dispatcher.Post(() => StatusText = $"已启动 {pkg}");
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => FailureText = ErrorText.Of(e));
        }
    }

    /// <summary>取消无入口弹窗。</summary>
    public void CancelStartWithComponent() => NoLauncherPackage = null;

    /// <summary>停止。</summary>
    public async Task StopAsync(AppRow row)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || row.IsBusy)
        {
            return;
        }

        row.SetBusy(true);
        StatusText = null;
        FailureText = null;
        try
        {
            await _client.RequestAsync<AppOpResult>("apps.stop", new { serial, pkg = row.Package }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                StatusText = "已停止";
                OnPropertyChanged(nameof(StatusText));
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                FailureText = ErrorText.Of(e);
            });
        }
    }
}
