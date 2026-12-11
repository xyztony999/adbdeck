// MCP 接入 ViewModel（批次③，行为基准 device-console PageSpec §4.9）：
// 注册状态表（固定顺序 zcode / cursor / codex；mcp.status 重新检测，不失败——failed 在行内）
// + 一键注册（勾选 ≥1 → 确认框列出 configPath 与将写入条目 → mcp.register → 「已注册 N 个工具」+ backupPath）
// + 导出片段弹窗（mcp.export → fragment / entry / warning.code=MCP_NODE_NOT_FOUND 占位提示 → 复制 / 保存为文件）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>注册状态表一行（固定三行；勾选 + 派生展示，x:Bind 直绑）。</summary>
public sealed class McpRow : ObservableObject
{
    public McpRow(McpRegistration registration)
    {
        Registration = registration;
    }

    public McpRegistration Registration { get; private set; }

    /// <summary>ai_tool 的 code。</summary>
    public string Tool => Registration.Tool;

    public string ToolLabel => DictText.AiTools.FirstOrDefault(t => t.Code == Registration.Tool).Label;

    /// <summary>registration_status 的 code。</summary>
    public string Status => Registration.Status;

    public string StatusLabel => DictText.LabelOf(DictText.RegistrationStatus, Registration.Status);

    /// <summary>状态胶囊色调（已注册 = 绿；未注册 = 描线；需更新 = 黄；失败 = 红）。</summary>
    public PillTone StatusTone => DictText.RegistrationStatusTone(Registration.Status);

    /// <summary>行内主操作文案（需更新 = 更新；其余 = 注册）。</summary>
    public string ActionText => IsStale ? "更新" : "注册";

    /// <summary>当前条目（command + args；未注册时为空不显示）。</summary>
    public string EntryLine => Registration.Command is null ? string.Empty : Registration.Command + (Registration.Args is { Count: > 0 } args ? " " + string.Join(' ', args) : string.Empty);

    /// <summary>应有条目（stale 时并列显示）。</summary>
    public string ExpectedLine => string.Join(' ', new[] { Registration.ExpectedCommand }.Concat(Registration.ExpectedArgs));

    public bool IsRegistered => Registration.Status == RegistrationStatusCodes.Registered;

    public bool IsMissing => Registration.Status == RegistrationStatusCodes.Missing;

    public bool IsStale => Registration.Status == RegistrationStatusCodes.Stale;

    public bool IsFailed => Registration.Status == RegistrationStatusCodes.Failed;

    /// <summary>stale 附注（PageSpec §4.9：「安装路径已变化，需更新」）。</summary>
    public string StaleHint => IsStale ? "安装路径已变化，需更新" : string.Empty;

    /// <summary>failed 行内 error.message。</summary>
    public string? ErrorText => Registration.Error?.Message;

    /// <summary>配置文件路径（exists=false →「未检测到配置文件」）。</summary>
    public string ConfigPathDisplay => Registration.Exists ? Registration.ConfigPath : "未检测到配置文件";

    /// <summary>当前条目（command + args 折叠等宽；missing / failed →「—」）。</summary>
    public string EntryDisplay => Registration.Command is null
        ? "—"
        : $"{Registration.Command} {string.Join(' ', Registration.Args ?? [])}".TrimEnd();

    /// <summary>stale 时并列显示期望条目。</summary>
    public string ExpectedDisplay => IsStale
        ? $"{Registration.ExpectedCommand} {string.Join(' ', Registration.ExpectedArgs)}".TrimEnd()
        : string.Empty;

    /// <summary>上次注册（空 →「—」）。</summary>
    public string RegisteredAtDisplay => FormatTime(Registration.RegisteredAt) ?? "—";

    /// <summary>备份路径（空 →「—」）。</summary>
    public string BackupDisplay => Registration.BackupPath ?? "—";

    private bool _isSelected;

    /// <summary>勾选（一键注册 ≥1）。</summary>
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

    /// <summary>行级写入中（确认框内逐行「写入中…」语义的行内反馈）。</summary>
    public bool IsRegistering { get; private set; }

    public event Action? SelectionChanged;

    public void Update(McpRegistration registration)
    {
        Registration = registration;
        OnPropertyChanged(nameof(Registration));
        OnPropertyChanged(nameof(Tool));
        OnPropertyChanged(nameof(Status));
        OnPropertyChanged(nameof(StatusLabel));
        OnPropertyChanged(nameof(IsRegistered));
        OnPropertyChanged(nameof(IsMissing));
        OnPropertyChanged(nameof(IsStale));
        OnPropertyChanged(nameof(IsFailed));
        OnPropertyChanged(nameof(StaleHint));
        OnPropertyChanged(nameof(ErrorText));
        OnPropertyChanged(nameof(ConfigPathDisplay));
        OnPropertyChanged(nameof(EntryDisplay));
        OnPropertyChanged(nameof(ExpectedDisplay));
        OnPropertyChanged(nameof(RegisteredAtDisplay));
        OnPropertyChanged(nameof(BackupDisplay));
    }

    internal void SetRegistering(bool registering) => IsRegistering = registering;

    private static string? FormatTime(string? iso)
    {
        if (iso is null || !DateTimeOffset.TryParse(iso, out var t))
        {
            return null;
        }

        return t.LocalDateTime.Date == DateTime.Today
            ? t.LocalDateTime.ToString("HH:mm:ss")
            : t.LocalDateTime.ToString("MM-dd HH:mm:ss");
    }
}

public partial class McpViewModel : ObservableObject
{
    public const string IntroText = "把 adbdeck 的 MCP 服务登记到 AI 编码工具。写入前会备份配置文件，只新增或更新本服务的条目，其他内容保持不变；失败时自动恢复原文件。";

    private readonly ISidecarClient _client;
    private readonly IUiDispatcher _dispatcher;
    private readonly IClipboardService _clipboard;
    private readonly ILocalFileStore _fileStore;

    public McpViewModel(ISidecarClient client, IUiDispatcher dispatcher, IClipboardService clipboard, ILocalFileStore fileStore)
    {
        _client = client;
        _dispatcher = dispatcher;
        _clipboard = clipboard;
        _fileStore = fileStore;
        RefreshCommand = new AsyncRelayCommand(LoadAsync);
        RegisterCommand = new AsyncRelayCommand(() => RegisterAsync(SelectedTools), () => SelectedCount > 0 && !IsRegistering);
        _client.Connected += OnConnected;
    }

    /// <summary>通道（重）连成功：重新检测（首拉若早于通道就绪会以「通道未连接」收场）。</summary>
    private void OnConnected() => _dispatcher.Post(() => _ = LoadAsync());

    /// <summary>注册状态表（固定三行 zcode / cursor / codex）。</summary>
    public ObservableCollection<McpRow> Rows { get; } = [];

    /// <summary>加载 / 检测中。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsDetecting))]
    private bool _isLoading;

    public bool IsDetecting => IsLoading;

    /// <summary>状态反馈（已注册 N 个工具 / 已复制 / 已保存到 <path>）。</summary>
    [ObservableProperty]
    private string? _statusText;

    /// <summary>失败反馈（MCP_* 文案 / SYS_WRITE_FAILED）。</summary>
    [ObservableProperty]
    private string? _failureText;

    /// <summary>一键注册进行中。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsRegistering))]
    private bool _isRegisteringNow;

    public bool IsRegistering => IsRegisteringNow;

    /// <summary>选中工具数（注册按钮可用条件）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasSelection))]
    private int _selectedCount;

    public bool HasSelection => SelectedCount > 0;

    /// <summary>导出片段结果（View 弹窗展示 fragment / entry / 占位提示）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasExport))]
    private McpExportResult? _exportResult;

    public bool HasExport => ExportResult is not null;

    /// <summary>导出弹窗占位提示（warning.code = MCP_NODE_NOT_FOUND）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasNodePlaceholderHint))]
    private string? _exportNodeHint;

    public bool HasNodePlaceholderHint => ExportNodeHint is not null;

    /// <summary>保存片段的本地选择器（View 注入 FileSavePicker；dialog.* 不经 sidecar）。</summary>
    public Func<Task<string?>>? PickSaveFragmentPathAsync { get; set; }

    public IAsyncRelayCommand RefreshCommand { get; }

    public IAsyncRelayCommand RegisterCommand { get; }

    private int Count(Func<McpRow, bool> predicate) => Rows.Count(predicate);

    /// <summary>页面激活 / 重新检测：mcp.status（不失败，failed 在行内）。</summary>
    public async Task LoadAsync()
    {
        IsLoading = true;
        try
        {
            var registrations = await _client.RequestAsync<List<McpRegistration>>("mcp.status", null).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                FailureText = null;
                Rows.Clear();
                // 固定顺序 zcode / cursor / codex（dict aiToolOrder 同源）
                foreach (var tool in AiToolCodes.Order)
                {
                    var reg = registrations.FirstOrDefault(r => r.Tool == tool)
                        ?? new McpRegistration { Tool = tool, Status = RegistrationStatusCodes.Missing };
                    var row = new McpRow(reg);
                    row.SelectionChanged += RecountSelection;
                    Rows.Add(row);
                }

                SelectedCount = 0;
                IsLoading = false;
            });
        }
        catch (SidecarException e)
        {
            // 契约「不失败」；通道层错误仍按文案呈现
            _dispatcher.Post(() =>
            {
                FailureText = ErrorText.Of(e);
                IsLoading = false;
            });
        }
    }

    private void RecountSelection() => SelectedCount = Count(r => r.IsSelected);

    /// <summary>勾选工具的 code 列表（非空才发通道，MCP_TOOL_UNKNOWN 整体拒绝前置）。</summary>
    public List<string> SelectedTools => Rows.Where(r => r.IsSelected).Select(r => r.Tool).ToList();

    /// <summary>一键注册：mcp.register { tools } → 行内更新 + 「已注册 N 个工具」（IPC 契约 4.4.2 O-5；MCP_TOOL_UNKNOWN 整体拒绝）。</summary>
    public async Task RegisterAsync(List<string> tools)
    {
        if (tools.Count == 0 || IsRegistering)
        {
            return;
        }

        IsRegisteringNow = true;
        FailureText = null;
        StatusText = null;
        foreach (var row in Rows.Where(r => tools.Contains(r.Tool)))
        {
            row.SetRegistering(true);
        }

        RegisterCommand.NotifyCanExecuteChanged();
        try
        {
            var results = await _client.RequestAsync<List<McpRegisterResult>>("mcp.register", new { tools }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                foreach (var result in results)
                {
                    var row = Rows.FirstOrDefault(r => r.Tool == result.Tool);
                    if (row is null)
                    {
                        continue;
                    }

                    row.SetRegistering(false);
                    // 以响应刷新（无广播）——重检一次拿到完整行；响应字段就地合并保底
                    row.Update(new McpRegistration
                    {
                        Tool = result.Tool,
                        Status = result.Status,
                        ConfigPath = result.ConfigPath,
                        Exists = true,
                        Command = result.Status == RegistrationStatusCodes.Registered ? row.Registration.ExpectedCommand : row.Registration.Command,
                        Args = result.Status == RegistrationStatusCodes.Registered ? row.Registration.ExpectedArgs : row.Registration.Args,
                        ExpectedCommand = row.Registration.ExpectedCommand,
                        ExpectedArgs = row.Registration.ExpectedArgs,
                        BackupPath = result.BackupPath ?? row.Registration.BackupPath,
                        BackupAt = result.BackupAt ?? row.Registration.BackupAt,
                        RegisteredAt = result.Status == RegistrationStatusCodes.Registered ? (result.BackupAt ?? DateTime.Now.ToString("O")) : row.Registration.RegisteredAt,
                        Error = result.Error ?? row.Registration.Error,
                    });
                }

                var okCount = results.Count(r => r.Status == RegistrationStatusCodes.Registered);
                StatusText = $"已注册 {okCount} 个工具";
                IsRegisteringNow = false;
                RegisterCommand.NotifyCanExecuteChanged();
            });
            // 响应只带 {tool, status, configPath, backup...}；完整行（expected 条目等）重新检测补齐
            await LoadAsync().ConfigureAwait(true);
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                foreach (var row in Rows)
                {
                    row.SetRegistering(false);
                }

                FailureText = RegisterErrorText(e);
                IsRegisteringNow = false;
                RegisterCommand.NotifyCanExecuteChanged();
            });
        }
    }

    /// <summary>注册错误文案（PageSpec §4.9 MCP_* 表）。</summary>
    private static string RegisterErrorText(SidecarException e) => e.Code switch
    {
        "MCP_NODE_NOT_FOUND" => "找不到 Node.js。安装 Node 22+ 并确保在 PATH 中后重试",
        "MCP_CONFIG_INVALID" => $"配置文件解析失败，未写入：{ExtractPath(e.Message)}。修复格式后重试",
        "MCP_CONFIG_UNSUPPORTED" => "Codex 配置用了本工具暂不支持的 TOML 写法，未写入。可点「导出片段」手工添加",
        "MCP_BACKUP_FAILED" => "备份失败，未写入。检查目录权限",
        "MCP_WRITE_FAILED" => "写入失败，已恢复原文件。关闭占用该文件的程序后重试",
        "MCP_VALIDATION_FAILED" => "写入后校验失败，已恢复原文件",
        "MCP_CONFIG_UNREADABLE" => "配置文件不可读，检查文件权限",
        "MCP_TOOL_UNKNOWN" => "未知工具",
        _ => ErrorText.Of(e),
    };

    private static string ExtractPath(string message)
    {
        // error.message 形如「配置文件解析失败：<path>」——尽力提取；取不到则回原 message
        var idx = message.IndexOf('：');
        return idx >= 0 && idx < message.Length - 1 ? message[(idx + 1)..] : message;
    }

    /// <summary>导出片段：mcp.export { tool }（warning.code = MCP_NODE_NOT_FOUND → 占位提示）。</summary>
    public async Task ExportAsync(string tool)
    {
        FailureText = null;
        try
        {
            var (data, warning) = await _client.RequestWithWarningAsync<McpExportResult>("mcp.export", new { tool }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                ExportResult = data;
                ExportNodeHint = warning is { Code: "MCP_NODE_NOT_FOUND" }
                    ? "未找到 Node.js，片段中 command 为占位符，请替换为本机 node 路径"
                    : null;
                if (data is null)
                {
                    FailureText = "导出片段为空";
                }
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => FailureText = e.Code == "MCP_TOOL_UNKNOWN" ? "未知工具" : ErrorText.Of(e));
        }
    }

    /// <summary>关闭导出弹窗。</summary>
    public void CloseExport() => ExportResult = null;

    /// <summary>复制片段（clipboard.write 语义；「已复制」）。</summary>
    public void CopyFragment()
    {
        if (ExportResult is null)
        {
            return;
        }

        _clipboard.Copy(ExportResult.Fragment);
        StatusText = "已复制";
    }

    /// <summary>保存片段为文件（本地 FileSavePicker + 写 UTF-8 文本；「已保存到 <path>」/ SYS_WRITE_FAILED 文案）。</summary>
    public async Task SaveFragmentAsync()
    {
        if (ExportResult is null || PickSaveFragmentPathAsync is null)
        {
            return;
        }

        var format = ExportResult.Format == ConfigFormatCodes.Toml ? "toml" : "json";
        var path = await PickSaveFragmentPathAsync().ConfigureAwait(true);
        if (string.IsNullOrEmpty(path))
        {
            return; // 取消
        }

        var ok = await _fileStore.WriteTextAsync(path, ExportResult.Fragment).ConfigureAwait(true);
        _dispatcher.Post(() =>
        {
            if (ok)
            {
                StatusText = $"已保存到 {path}";
            }
            else
            {
                FailureText = "保存失败，检查目标路径"; // SYS_WRITE_FAILED 文案
            }
        });
    }
}
