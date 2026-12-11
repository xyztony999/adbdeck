// 设备详情页 ViewModel（PageSpec §4.3 + 对照原客户端 DeviceDetailView）：设备身份（头卡与接入操作）+ 设备概要
// + 系统属性（常见属性置顶默认展开 + 13 组默认全收；过滤匹配中文名 / 键 / 值，过滤中一律展开；
// 标题行与属性行摊平成一张虚拟化列表）。详情页按路由 serial 定位设备，与「当前设备」相互独立。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>属性行：中文名（或键）+ 键 + 值。</summary>
public sealed class PropRow
{
    public PropRow(DeviceProperty property)
    {
        Property = property;
    }

    public DeviceProperty Property { get; }

    public string Key => Property.Key;

    public string Value => Property.Value;

    /// <summary>常见属性中文名（无 label 时显示键本身）。</summary>
    public string DisplayName => Property.Label ?? Property.Key;

    public bool HasLabel => !string.IsNullOrEmpty(Property.Label);
}

/// <summary>属性分组：可折叠区（常见属性区置顶 + 13 组）。IsOpen = 手动展开 或 过滤中强制展开。</summary>
public sealed partial class PropSection : ObservableObject
{
    public PropSection(string code, string title, IReadOnlyList<PropRow> rows, bool isCommon)
    {
        Code = code;
        Title = title;
        Rows = [.. rows];
        IsCommon = isCommon;
        // 常见属性区默认展开；13 组默认全收（PageSpec §4.3）
        IsExpanded = isCommon;
    }

    public string Code { get; }

    public string Title { get; }

    public IReadOnlyList<PropRow> Rows { get; }

    /// <summary>区标题 = 名称 + 条数（同 Electron 的分组折叠标题）。</summary>
    public string Header => $"{Title}（{Rows.Count}）";

    /// <summary>条数（标题行右侧小字）。</summary>
    public string CountText => Rows.Count.ToString();

    /// <summary>手动展开状态。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsOpen))]
    private bool _isExpanded;

    /// <summary>过滤中强制展开（由 VM 写入）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsOpen))]
    private bool _forceOpen;

    /// <summary>行列表是否可见。</summary>
    public bool IsOpen => IsExpanded || ForceOpen;

    public bool IsCommon { get; }
}

/// <summary>扁平列表的标题行（对照原客户端 SystemPropsList：标题行与属性行同高 28px）。</summary>
public sealed record PropHeadItem(PropSection Section);

/// <summary>扁平列表的属性行。</summary>
public sealed record PropRowItem(PropRow Row);

public partial class PropsViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly IClipboardService _clipboard;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;

    /// <summary>按 serial 取设备（设备列表注入；详情页按路由 serial 定位，不依赖当前设备）。</summary>
    private readonly Func<string, Device?>? _deviceOf;

    private DeviceDetail? _detail;

    /// <summary>手动展开的分组（重建分区时保留；换设备回到默认）。</summary>
    private HashSet<string> _openCodes = new(StringComparer.Ordinal) { "common" };

    public PropsViewModel(
        ISidecarClient client,
        IClipboardService clipboard,
        Func<Device?> currentDevice,
        IUiDispatcher dispatcher,
        Func<string, Device?>? deviceOf = null)
    {
        _client = client;
        _clipboard = clipboard;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        _deviceOf = deviceOf;
        RefreshCommand = new AsyncRelayCommand(() => LoadAsync());
        CopyValueCommand = new RelayCommand<PropRow>(CopyValue);
    }

    public ObservableCollection<PropSection> Sections { get; } = [];

    /// <summary>扁平行（标题行 + 展开区的属性行）：属性上千条，交给虚拟化列表按需建树。</summary>
    public ObservableCollection<object> FlatRows { get; } = [];

    /// <summary>过滤关键字（占位「按中文名、属性名或值过滤」，PageSpec §4.3）。</summary>
    [ObservableProperty]
    private string _filterText = string.Empty;

    [ObservableProperty]
    private string? _lastSerial;

    /// <summary>被查看的设备（头卡 / 概要 / 接入操作的数据源；设备不在列表里时为 null = 已不在线）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsDetailOnline))]
    [NotifyPropertyChangedFor(nameof(ShowOffline))]
    [NotifyPropertyChangedFor(nameof(IsDetailCurrent))]
    [NotifyPropertyChangedFor(nameof(CanDetailTcpip))]
    [NotifyPropertyChangedFor(nameof(IsDetailTcp))]
    [NotifyPropertyChangedFor(nameof(DetailName))]
    [NotifyPropertyChangedFor(nameof(DetailDisplaySerial))]
    [NotifyPropertyChangedFor(nameof(DetailStateLabel))]
    [NotifyPropertyChangedFor(nameof(DetailStateTone))]
    [NotifyPropertyChangedFor(nameof(DetailTransportLabel))]
    [NotifyPropertyChangedFor(nameof(DetailModeLabel))]
    [NotifyPropertyChangedFor(nameof(DetailModeTone))]
    [NotifyPropertyChangedFor(nameof(DetailProductDisplay))]
    [NotifyPropertyChangedFor(nameof(SummaryModel))]
    [NotifyPropertyChangedFor(nameof(SummaryProduct))]
    private Device? _detailDevice;

    /// <summary>加载失败文案（三态之一；空 = 正常）。</summary>
    [ObservableProperty]
    private string? _errorText;

    /// <summary>空态文案：未读取到属性 / 没有匹配的系统属性；null = 有内容。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasEmptyText))]
    private string? _emptyText;

    /// <summary>空态可见（x:Bind 函数绑定用 bool）。</summary>
    public bool HasEmptyText => EmptyText is not null;

    public bool HasSections => Sections.Count > 0;

    /// <summary>加载中（可观察：属性页 ProgressRing 绑定；INPC 必须通知，否则加载指示永不更新）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ShowOffline))]
    private bool _isLoading;

    /// <summary>不在线空态可见（读取结束且设备不在列表 / 非 device 态）。</summary>
    public bool ShowOffline => !IsDetailOnline && !IsLoading;

    /// <summary>过滤中（分组一律展开，「全部展开 / 折叠」不可用）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(CanToggleAll))]
    private bool _isFiltering;

    public bool CanToggleAll => Sections.Count > 0 && !IsFiltering;

    public IAsyncRelayCommand RefreshCommand { get; }

    public IRelayCommand<PropRow> CopyValueCommand { get; }

    public const string EmptyNoProps = "未读取到属性";
    public const string EmptyNoMatch = "没有匹配的系统属性";
    public const string FilterPlaceholder = "按中文名、属性名或值过滤";

    // —— 设备身份（头卡）——

    public bool IsDetailOnline => DetailDevice is not null && DictText.IsOnline(DetailDevice.State);

    public bool IsDetailCurrent => DetailDevice is not null && DetailDevice.Serial == _currentDevice()?.Serial;

    /// <summary>USB 在线设备：可「切换到 TCP 端口 …」。</summary>
    public bool CanDetailTcpip => DetailDevice is { Transport: DeviceTransportCodes.Usb, State: DeviceStateCodes.Device };

    public bool IsDetailTcp => DetailDevice?.Transport == DeviceTransportCodes.Tcp;

    public string DetailName => DetailDevice is null ? (LastSerial ?? string.Empty) : ShellViewModel.DisplayName(DetailDevice);

    public string DetailDisplaySerial => DetailDevice?.DisplaySerial ?? LastSerial ?? string.Empty;

    public string DetailSerial => DetailDevice?.Serial ?? LastSerial ?? string.Empty;

    public string DetailStateLabel => DictText.StateLabel(DetailDevice?.State);

    public PillTone DetailStateTone => DictText.StateTone(DetailDevice?.State);

    public string DetailTransportLabel => DetailDevice is null ? "—" : DictText.TransportLabel(DetailDevice.Transport);

    public string DetailModeLabel => IsDetailTcp ? DictText.LabelOf(DictText.ConnectionMode, DetailDevice!.ConnectionMode) : string.Empty;

    public PillTone DetailModeTone => IsDetailTcp ? DictText.ConnectionModeTone(DetailDevice!.ConnectionMode) : PillTone.Neutral;

    public string DetailProductDisplay => DetailDevice?.Product ?? string.Empty;

    // —— 设备概要 ——

    private static string OrDash(string? value) => string.IsNullOrEmpty(value) ? "—" : value;

    public string SummaryModel => OrDash(_detail?.Summary.Model is { Length: > 0 } m ? m : DetailDevice?.Model);

    public string SummaryAndroid => OrDash(_detail?.Summary.AndroidVersion);

    public string SummaryBrand => OrDash(_detail?.Summary.Brand);

    public string SummarySdk => OrDash(_detail?.Summary.SdkLevel);

    public string SummaryResolution => _detail?.Summary.Resolution is { Width: > 0, Height: > 0 } r ? $"{r.Width} × {r.Height}" : "—";

    public string SummaryProduct => OrDash(DetailDevice?.Product);

    // —— 上抛到窗口接线的动作（VM 保持纯状态，WV-01）——

    /// <summary>设为当前设备请求。</summary>
    public event Action<Device>? SetCurrentRequested;

    /// <summary>请求打开配对向导（配对新设备 / 切换到 TCP 端口 …）。</summary>
    public event Action<string?>? PairingRequested;

    /// <summary>请求导航（返回设备列表）。</summary>
    public event Action<string>? NavigateRequested;

    /// <summary>接入操作上抛（动作名 disconnect / usb，设备 = 被查看的设备）。</summary>
    public event Action<string, Device>? DeviceActionRequested;

    public void SetAsCurrent()
    {
        if (DetailDevice is not null)
        {
            SetCurrentRequested?.Invoke(DetailDevice);
        }
    }

    public void RequestPairing(string? method = null) => PairingRequested?.Invoke(method);

    public void RequestNavigate(string route) => NavigateRequested?.Invoke(route);

    public void RequestDeviceAction(string action)
    {
        if (DetailDevice is not null)
        {
            DeviceActionRequested?.Invoke(action, DetailDevice);
        }
    }

    /// <summary>页面激活 / 刷新：拉取 devices.detail（常见属性置顶 + 分组，顺序由核心保证）。</summary>
    public async Task LoadAsync(string? serial = null, CancellationToken cancellationToken = default)
    {
        var target = serial ?? _currentDevice()?.Serial ?? LastSerial;
        if (string.IsNullOrEmpty(target))
        {
            return;
        }

        if (IsLoading)
        {
            return;
        }

        if (target != LastSerial)
        {
            // 换设备：展开状态回到默认
            _openCodes = new HashSet<string>(StringComparer.Ordinal) { "common" };
        }

        LastSerial = target;
        IsLoading = true;
        ErrorText = null;
        RebindDevice();
        try
        {
            var detail = await _client.RequestAsync<DeviceDetail>("devices.detail", new { serial = target }, cancellationToken).ConfigureAwait(true);
            _detail = detail;
            _dispatcher.Post(() =>
            {
                RebindDevice();
                Rebuild();
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => ErrorText = Services.ErrorText.Of(e));
        }
        finally
        {
            IsLoading = false;
        }
    }

    /// <summary>按 LastSerial 重新定位设备（设备列表变化后调用：状态 / 传输 / 地址跟随最新）。</summary>
    public void RebindDevice()
    {
        var serial = LastSerial;
        if (string.IsNullOrEmpty(serial))
        {
            return;
        }

        DetailDevice = _deviceOf?.Invoke(serial);
    }

    partial void OnFilterTextChanged(string value)
    {
        IsFiltering = value.Trim().Length > 0;
        Rebuild();
    }

    /// <summary>折叠区开关（过滤中不可点）。</summary>
    public void ToggleSection(PropSection section)
    {
        if (IsFiltering)
        {
            return;
        }

        section.IsExpanded = !section.IsExpanded;
        if (section.IsExpanded)
        {
            _openCodes.Add(section.Code);
        }
        else
        {
            _openCodes.Remove(section.Code);
        }

        RebuildFlat();
    }

    /// <summary>全部展开（含常见属性区）。</summary>
    public void ExpandAll() => SetAllOpen(true);

    /// <summary>全部折叠（含常见属性区）。</summary>
    public void CollapseAll() => SetAllOpen(false);

    private void SetAllOpen(bool open)
    {
        if (IsFiltering)
        {
            return;
        }

        foreach (var section in Sections)
        {
            section.IsExpanded = open;
            if (open)
            {
                _openCodes.Add(section.Code);
            }
            else
            {
                _openCodes.Remove(section.Code);
            }
        }

        RebuildFlat();
    }

    /// <summary>重建扁平行（分区重建 / 折叠切换后调用）。</summary>
    private void RebuildFlat()
    {
        FlatRows.Clear();
        foreach (var section in Sections)
        {
            FlatRows.Add(new PropHeadItem(section));
            if (section.IsOpen)
            {
                foreach (var row in section.Rows)
                {
                    FlatRows.Add(new PropRowItem(row));
                }
            }
        }
    }

    /// <summary>重建分区：常见属性置顶展开 + 13 组全收；过滤匹配中文名 / 键 / 值（不区分大小写）。</summary>
    internal void Rebuild()
    {
        Sections.Clear();
        var props = _detail?.Properties ?? [];
        if (props.Count == 0)
        {
            EmptyText = EmptyNoProps;
            NotifyRebuilt();
            return;
        }

        var filter = FilterText.Trim();
        var filtered = filter.Length == 0
            ? props
            : props.Where(p =>
                    (p.Label?.Contains(filter, StringComparison.OrdinalIgnoreCase) ?? false)
                    || p.Key.Contains(filter, StringComparison.OrdinalIgnoreCase)
                    || p.Value.Contains(filter, StringComparison.OrdinalIgnoreCase))
                .ToList();

        if (filtered.Count == 0)
        {
            EmptyText = EmptyNoMatch;
            NotifyRebuilt();
            return;
        }

        EmptyText = null;

        // 常见属性置顶（带 label）；其余按 property_group 归组（同 Electron SystemPropsList：
        // label 非空 → common 区；否则进分组区，每条属性只出现一次）
        var commonRows = filtered.Where(p => !string.IsNullOrEmpty(p.Label)).Select(p => new PropRow(p)).ToList();
        if (commonRows.Count > 0)
        {
            Sections.Add(MakeSection("common", "常见属性", commonRows, isCommon: true));
        }

        var grouped = filtered.Where(p => string.IsNullOrEmpty(p.Label)).ToList();

        // 13 组按 property_group 显示顺序（未知 group code 归入「其他」兜底，Electron 同语义）
        foreach (var code in PropertyGroups.DisplayOrder)
        {
            var rows = grouped
                .Where(p => p.Group == code || (code == "other" && !PropertyGroups.DisplayOrder.Contains(p.Group)))
                .Select(p => new PropRow(p))
                .ToList();
            if (rows.Count > 0)
            {
                Sections.Add(MakeSection(code, PropertyGroups.Labels.GetValueOrDefault(code, code), rows, isCommon: false));
            }
        }

        NotifyRebuilt();
    }

    private PropSection MakeSection(string code, string title, List<PropRow> rows, bool isCommon) => new(code, title, rows, isCommon)
    {
        IsExpanded = isCommon || _openCodes.Contains(code),
        ForceOpen = IsFiltering,
    };

    private void NotifyRebuilt()
    {
        OnPropertyChanged(nameof(HasSections));
        OnPropertyChanged(nameof(CanToggleAll));
        RebuildFlat();
    }

    private void CopyValue(PropRow? row)
    {
        if (row is not null)
        {
            _clipboard.Copy(row.Value);
        }
    }
}
