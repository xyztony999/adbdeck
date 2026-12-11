// 文件页 ViewModel（批次③，行为基准 device-console PageSpec §4.5）：
// 路径栏（默认 /sdcard，回车「前往」）+ 快捷目录 + 返回上级 + 目录列表（目录优先按名称，多选批量拉取）
// + 推送（FileOpenPicker 多选 → 确认框目标目录预填可改 → files.push）/ 拉取（选中 ≥1 → FolderPicker → 逐项 files.pull）
// + 传输队列（event.transfer 每 200 ms 进度流式；最近 50 条；无总量不画满格冒充进度——running 细进度条 / 终态满格）。
// v1 契约没有传输取消通道，队列不提供取消（PageSpec §4.5 / 待跟进）。

using System.Collections.ObjectModel;
using System.Text.Json;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>字节显示（PageSpec §1.4：1024 进制，保留 1 位小数，如 1.4 MB）。</summary>
public static class BytesText
{
    private static readonly string[] Units = ["B", "KB", "MB", "GB", "TB"];

    public static string Format(long bytes)
    {
        if (bytes < 1024)
        {
            return $"{bytes} B";
        }

        double value = bytes;
        var unit = 0;
        while (value >= 1024 && unit < Units.Length - 1)
        {
            value /= 1024;
            unit++;
        }

        return $"{value:0.#} {Units[unit]}";
    }
}

/// <summary>目录条目行（多选 Checkbox 用于批量拉取；x:Bind 直绑）。</summary>
public sealed class FileRow : ObservableObject
{
    public FileRow(FileEntry entry)
    {
        Entry = entry;
    }

    public FileEntry Entry { get; }

    public string Path => Entry.Path;

    public string Name => Entry.Name;

    public bool IsDir => Entry.IsDir;

    /// <summary>大小：目录「—」，文件 1024 进制 1 位小数（PageSpec §4.5）。</summary>
    public string SizeDisplay => Entry.IsDir ? "—" : BytesText.Format(Entry.Size);

    /// <summary>修改时间：null →「—」。</summary>
    public string MtimeDisplay => Entry.Mtime is null ? "—" : FormatMtime(Entry.Mtime);

    private bool _isSelected;

    /// <summary>多选（批量拉取）。</summary>
    public bool IsSelected
    {
        get => _isSelected;
        set
        {
            if (SetProperty(ref _isSelected, value))
            {
                SelectionChanged?.Invoke();
            }
        }
    }

    /// <summary>选择计数联动（VM 订阅）。</summary>
    public event Action? SelectionChanged;

    private static string FormatMtime(string iso)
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

/// <summary>传输队列一行（紧凑块：方向 + 来源文件名 + 路由 + 细进度条 + 状态 + 用时；PageSpec §4.5 v1.5 版式）。</summary>
public sealed class TransferRow : ObservableObject
{
    public TransferRow(FileTransfer transfer)
    {
        Transfer = transfer;
    }

    public FileTransfer Transfer { get; private set; }

    public string Id => Transfer.Id;

    public string DirectionLabel => DictText.LabelOf(DictText.TransferDirection, Transfer.Direction);

    /// <summary>来源文件名（push 取本地名，pull 取远端名）。</summary>
    public string NameDisplay
    {
        get
        {
            var source = Transfer.Direction == TransferDirectionCodes.Push ? Transfer.Local : Transfer.Remote;
            return source.Split('/', '\\').LastOrDefault() ?? source;
        }
    }

    /// <summary>本地 ⇄ 设备（完整路径在 title）。</summary>
    public string RouteDisplay => Transfer.Direction == TransferDirectionCodes.Push
        ? $"{Transfer.Local} → {Transfer.Remote}"
        : $"{Transfer.Remote} → {Transfer.Local}";

    /// <summary>已传输字节。</summary>
    public string BytesDisplay => BytesText.Format(Transfer.Bytes);

    public bool IsRunning => Transfer.Status == TransferStatusCodes.Running;

    public bool IsSucceeded => Transfer.Status == TransferStatusCodes.Succeeded;

    public bool IsFailed => Transfer.Status == TransferStatusCodes.Failed;

    public string StatusLabel => DictText.LabelOf(DictText.TransferStatus, Transfer.Status);

    /// <summary>方向胶囊色调（推送 = 蓝；拉取 = 绿）。</summary>
    public PillTone DirectionTone => DictText.TransferDirectionTone(Transfer.Direction);

    /// <summary>状态胶囊色调（进行中 = 蓝；成功 = 绿；失败 = 红）。</summary>
    public PillTone StatusTone => DictText.StatusTone(Transfer.Status);

    /// <summary>本地 ⇄ 设备的两端路径（队列行：上行本地、下行远端）。</summary>
    public string LocalDisplay => Transfer.Local;

    public string RemoteDisplay => Transfer.Remote;

    /// <summary>源文件所在目录（队列行第二行：本地目录 ⇄ 远端目录）。</summary>
    public string LocalDirDisplay
    {
        get
        {
            var idx = Math.Max(Transfer.Local.LastIndexOf('/'), Transfer.Local.LastIndexOf('\\'));
            return idx > 0 ? Transfer.Local[..idx] : Transfer.Local;
        }
    }

    public string RemoteDirDisplay
    {
        get
        {
            var idx = Math.Max(Transfer.Remote.LastIndexOf('/'), Transfer.Remote.LastIndexOf('\\'));
            return idx > 0 ? Transfer.Remote[..idx] : Transfer.Remote;
        }
    }

    /// <summary>用时（终态显示；PageSpec §4.5 区块 B）。</summary>
    public string DurationText => Transfer.DurationMs is { } ms ? DictText.DurationText(ms) : string.Empty;

    /// <summary>失败原因（failed 行内显示）。</summary>
    public string? Message => Transfer.Message;

    public void Update(FileTransfer transfer)
    {
        Transfer = transfer;
        OnPropertyChanged(nameof(Transfer));
        OnPropertyChanged(nameof(DirectionLabel));
        OnPropertyChanged(nameof(NameDisplay));
        OnPropertyChanged(nameof(RouteDisplay));
        OnPropertyChanged(nameof(BytesDisplay));
        OnPropertyChanged(nameof(IsRunning));
        OnPropertyChanged(nameof(IsSucceeded));
        OnPropertyChanged(nameof(IsFailed));
        OnPropertyChanged(nameof(StatusLabel));
        OnPropertyChanged(nameof(DirectionTone));
        OnPropertyChanged(nameof(StatusTone));
        OnPropertyChanged(nameof(DurationText));
        OnPropertyChanged(nameof(Message));
    }
}

public partial class FilesViewModel : ObservableObject
{
    public const int QueueMax = 50;
    public const string DefaultPath = "/sdcard";
    public const string EmptyDirText = "目录为空";
    public const string PushConfirmTitle = "推送文件";
    public const string QuickDirSdcard = "/sdcard";
    public const string QuickDirDownload = "/sdcard/Download";
    public const string QuickDirDcim = "/sdcard/DCIM";

    private readonly ISidecarClient _client;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private readonly IDisposable _transferSubscription;

    public FilesViewModel(ISidecarClient client, Func<Device?> currentDevice, IUiDispatcher dispatcher, Action<string>? log = null)
    {
        _client = client;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _log = log;
        GoCommand = new AsyncRelayCommand(() => LoadAsync(PathText), () => HasUsableDevice && !IsLoading);
        UpCommand = new AsyncRelayCommand(UpAsync, () => HasUsableDevice && !IsLoading && !IsAtRoot);
        _transferSubscription = _client.TransferEvents.Subscribe(ApplyTransferEvent);
    }

    public ObservableCollection<FileRow> Entries { get; } = [];

    /// <summary>传输队列（最近 50 条，最新在上；按 id 原位更新进度）。</summary>
    public ObservableCollection<TransferRow> Transfers { get; } = [];

    /// <summary>当前目录（files.list 响应回填；输入联动返回上级可用性）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsAtRoot))]
    private string _pathText = DefaultPath;

    partial void OnPathTextChanged(string value)
    {
        UpCommand.NotifyCanExecuteChanged();
        GoCommand.NotifyCanExecuteChanged();
    }

    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>目录加载中（表格加载态）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsLoading))]
    private bool _isLoadingDir;

    public bool IsLoading => IsLoadingDir;

    /// <summary>失败文案（FIL_PATH_* / FIL_*）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowDirError))]
    [NotifyPropertyChangedFor(nameof(ShowDirEmpty))]
    [NotifyPropertyChangedFor(nameof(HasListFailure))]
    private string? _failureText;

    /// <summary>成功反馈（已推送 N 项 / 已拉取 N 项）。</summary>
    [ObservableProperty]
    private string? _statusText;

    /// <summary>推送待确认文件（View 弹确认框，目标目录预填当前路径可改）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasPendingPush))]
    private List<string>? _pendingPushFiles;

    public bool HasPendingPush => PendingPushFiles is { Count: > 0 };

    /// <summary>确认框中的目标目录（预填当前路径，可改）。</summary>
    [ObservableProperty]
    private string _pushTargetDir = DefaultPath;

    /// <summary>选中条目数（拉取按钮可用条件；多选 Checkbox 联动）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasSelection))]
    private int _selectedCount;

    public bool HasSelection => SelectedCount > 0;

    /// <summary>是否在根目录（返回上级禁用）。</summary>
    public bool IsAtRoot => NormalizedPath(PathText) == "/";

    /// <summary>空态（目录为空 / 错误文案由 FailureText 另列）。</summary>
    public bool IsEmpty => Entries.Count == 0;

    /// <summary>队列非空（空队列提示切换）。</summary>
    public bool HasTransfers => Transfers.Count > 0;

    /// <summary>目录区错误态（列表区居中呈现 FIL_* 文案）。</summary>
    public bool ShowDirError => IsEmpty && FailureText is not null;

    /// <summary>目录区空态（「目录为空」，PageSpec §4.5）。</summary>
    public bool ShowDirEmpty => IsEmpty && FailureText is null;

    /// <summary>已选计数（「已选 N 项」，>0 才显示）。</summary>
    public string SelectedCountText => SelectedCount > 0 ? $"已选 {SelectedCount} 项" : string.Empty;

    /// <summary>列表失败标志（XAML 空态/错误态切换用）。</summary>
    public bool HasListFailure => FailureText is not null;

    /// <summary>设备门控（requiresDevice）。</summary>
    public bool HasUsableDevice => DeviceGate.IsUsable(_currentDevice());

    public string? GateBannerText => DeviceGate.Text(_currentDevice());

    public bool ShowGate => !HasUsableDevice;

    /// <summary>快捷目录（PageSpec §4.5：/sdcard、/sdcard/Download、/sdcard/DCIM）。</summary>
    public IReadOnlyList<(string Path, string Label)> QuickDirs { get; } =
    [
        (QuickDirSdcard, "内部存储"),
        (QuickDirDownload, "Download"),
        (QuickDirDcim, "DCIM"),
    ];

    public IAsyncRelayCommand GoCommand { get; }

    public IAsyncRelayCommand UpCommand { get; }

    public void Activate()
    {
        var serial = _currentDevice()?.Serial;
        if (serial != LastSerial)
        {
            LastSerial = serial;
            OnPropertyChanged(nameof(HasUsableDevice));
            OnPropertyChanged(nameof(ShowGate));
            OnPropertyChanged(nameof(GateBannerText));
            GoCommand.NotifyCanExecuteChanged();
            UpCommand.NotifyCanExecuteChanged();
            _ = LoadAsync(PathText);
        }
    }

    private static string NormalizedPath(string path)
    {
        var trimmed = path.Trim();
        if (trimmed.Length == 0)
        {
            return "/";
        }

        return trimmed.EndsWith('/') && trimmed.Length > 1 ? trimmed.TrimEnd('/') : trimmed;
    }

    /// <summary>前往 / 进入目录：files.list { serial, path }（FIL_* 错误码 → 文案表）。</summary>
    public async Task LoadAsync(string path)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null || !HasUsableDevice)
        {
            return;
        }

        var target = NormalizedPath(path);
        IsLoadingDir = true;
        FailureText = null;
        StatusText = null;
        GoCommand.NotifyCanExecuteChanged();
        try
        {
            var result = await _client.RequestAsync<FileListResult>("files.list", new { serial, path = target }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                PathText = result.Path;
                Entries.Clear();
                foreach (var entry in result.Entries)
                {
                    var row = new FileRow(entry);
                    row.SelectionChanged += RecountSelection;
                    Entries.Add(row);
                }

                SelectedCount = 0;
                OnPropertyChanged(nameof(IsEmpty));
                OnPropertyChanged(nameof(ShowDirError));
                OnPropertyChanged(nameof(ShowDirEmpty));
                OnPropertyChanged(nameof(IsAtRoot));
                IsLoadingDir = false;
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                FailureText = e.Code switch
                {
                    "FIL_PATH_NOT_FOUND" => $"目录不存在：{target}",
                    "FIL_PATH_PERMISSION_DENIED" => "该目录需要 root 权限，v1 不提供提权",
                    "FIL_PATH_NOT_DIR" => "这不是目录",
                    _ => ErrorText.Of(e),
                };
                IsLoadingDir = false;
            });
        }
    }

    /// <summary>返回上级（根时禁用）。</summary>
    private async Task UpAsync()
    {
        var current = NormalizedPath(PathText);
        if (current == "/")
        {
            return;
        }

        var parent = current[..current.LastIndexOf('/')];
        await LoadAsync(parent.Length == 0 ? "/" : parent).ConfigureAwait(true);
    }

    /// <summary>快捷目录（chips）。</summary>
    public Task OpenQuickDirAsync(string path) => LoadAsync(path);

    /// <summary>进入目录（点目录名链接）。</summary>
    public Task OpenDirectoryAsync(FileRow row) => LoadAsync(row.Path);

    private void RecountSelection()
    {
        SelectedCount = Entries.Count(r => r.IsSelected);
        OnPropertyChanged(nameof(SelectedCountText));
    }

    /// <summary>推送确认后：files.push { serial, localPaths, remoteDir }（可多选顺序传输，IPC-7）。</summary>
    public async Task ConfirmPushAsync(string remoteDir)
    {
        var serial = _currentDevice()?.Serial;
        var localPaths = PendingPushFiles;
        PendingPushFiles = null;
        if (serial is null || localPaths is not { Count: > 0 })
        {
            return;
        }

        FailureText = null;
        try
        {
            var transfers = await _client.RequestAsync<List<FileTransfer>>(
                "files.push", new { serial, localPaths, remoteDir },
                timeout: TimeSpan.FromMinutes(30)).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                StatusText = $"已推送 {transfers.Count} 项";
                foreach (var transfer in transfers)
                {
                    InsertTransfer(transfer);
                }
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => FailureText = e.Code switch
            {
                "FIL_LOCAL_NOT_FOUND" => "本地路径不存在",
                "FIL_PUSH_FAILED" => $"推送失败：{e.Message}（目标目录是否存在？）",
                "FIL_TRANSFER_TIMEOUT" => "传输超时，大文件可分批",
                _ => ErrorText.Of(e),
            });
        }
    }

    /// <summary>取消推送确认。</summary>
    public void CancelPush() => PendingPushFiles = null;

    /// <summary>拉取：逐项 files.pull { serial, remotePath, localDir }（第一个失败即停，IPC-7 语义）。</summary>
    public async Task ConfirmPullAsync(string localDir)
    {
        var serial = _currentDevice()?.Serial;
        if (serial is null)
        {
            return;
        }

        var selected = Entries.Where(r => r.IsSelected).ToList();
        if (selected.Count == 0)
        {
            return;
        }

        FailureText = null;
        var succeeded = 0;
        foreach (var row in selected)
        {
            try
            {
                var transfer = await _client.RequestAsync<FileTransfer>(
                    "files.pull", new { serial, remotePath = row.Path, localDir },
                    timeout: TimeSpan.FromMinutes(30)).ConfigureAwait(true);
                var captured = transfer;
                _dispatcher.Post(() => InsertTransfer(captured));
                succeeded++;
            }
            catch (SidecarException e)
            {
                _dispatcher.Post(() => FailureText = e.Code switch
                {
                    "FIL_LOCAL_UNWRITABLE" => "本地目录不可写，换一个目录",
                    "FIL_PULL_FAILED" => $"拉取失败：{e.Message}",
                    "FIL_TRANSFER_TIMEOUT" => "传输超时，大文件可分批",
                    _ => ErrorText.Of(e),
                });
                break;
            }
        }

        var done = succeeded;
        _dispatcher.Post(() =>
        {
            if (done > 0)
            {
                StatusText = $"已拉取 {done} 项";
            }

            // 清空多选（已完成的条目）
            foreach (var row in Entries)
            {
                row.IsSelected = false;
            }

            RecountSelection();
        });
    }

    /// <summary>event.transfer 进度流式：按 id 原位更新（新传输插入队首，最近 50 条，PageSpec §4.5 区块 B）。</summary>
    public void ApplyTransferEvent(FileTransfer transfer)
    {
        _dispatcher.Post(() => InsertTransfer(transfer));
    }

    private void InsertTransfer(FileTransfer transfer)
    {
        var existing = Transfers.FirstOrDefault(t => t.Id == transfer.Id);
        if (existing is not null)
        {
            existing.Update(transfer);
            return;
        }

        Transfers.Insert(0, new TransferRow(transfer));
        OnPropertyChanged(nameof(HasTransfers));
        while (Transfers.Count > QueueMax)
        {
            Transfers.RemoveAt(Transfers.Count - 1);
        }

        OnPropertyChanged(nameof(HasTransfers));
    }
}
