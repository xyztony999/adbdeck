// 系统属性页 ViewModel（PageSpec §4.3）：devices.detail → 常见属性置顶（默认展开）+ 13 组折叠（默认全收）；
// 行 = 中文名 + 键（次要色）+ 值（等宽可复制）；过滤匹配中文名 / 键 / 值（客户端过滤，同 Electron 口径）。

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

/// <summary>属性分组（折叠区）：常见属性区置顶 + 13 组（property_group 显示顺序）。</summary>
public sealed class PropSection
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

    /// <summary>展开状态（Expander IsExpanded 双向绑定）。</summary>
    public bool IsExpanded { get; set; }

    public bool IsCommon { get; }
}

public partial class PropsViewModel : ObservableObject
{
    private readonly ISidecarClient _client;
    private readonly IClipboardService _clipboard;
    private readonly Func<Device?> _currentDevice;
    private readonly IUiDispatcher _dispatcher;
    private DeviceDetail? _detail;

    public PropsViewModel(ISidecarClient client, IClipboardService clipboard, Func<Device?> currentDevice, IUiDispatcher dispatcher)
    {
        _client = client;
        _clipboard = clipboard;
        _currentDevice = currentDevice;
        _dispatcher = dispatcher;
        RefreshCommand = new AsyncRelayCommand(() => LoadAsync());
        CopyValueCommand = new RelayCommand<PropRow>(CopyValue);
    }

    public ObservableCollection<PropSection> Sections { get; } = [];

    /// <summary>过滤关键字（占位「按中文名、属性名或值过滤」，PageSpec §4.3）。</summary>
    [ObservableProperty]
    private string _filterText = string.Empty;

    [ObservableProperty]
    private string? _lastSerial;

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
    private bool _isLoading;

    public IAsyncRelayCommand RefreshCommand { get; }

    public IRelayCommand<PropRow> CopyValueCommand { get; }

    public const string EmptyNoProps = "未读取到属性";
    public const string EmptyNoMatch = "没有匹配的系统属性";
    public const string FilterPlaceholder = "按中文名、属性名或值过滤";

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

        LastSerial = target;
        IsLoading = true;
        ErrorText = null;
        try
        {
            var detail = await _client.RequestAsync<DeviceDetail>("devices.detail", new { serial = target }, cancellationToken).ConfigureAwait(false);
            _detail = detail;
            _dispatcher.Post(() => Rebuild());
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

    partial void OnFilterTextChanged(string value) => Rebuild();

    /// <summary>重建分区：常见属性置顶展开 + 13 组全收；过滤匹配中文名 / 键 / 值（不区分大小写）。</summary>
    internal void Rebuild()
    {
        Sections.Clear();
        var props = _detail?.Properties ?? [];
        if (props.Count == 0)
        {
            EmptyText = EmptyNoProps;
            OnPropertyChanged(nameof(HasSections));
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
            OnPropertyChanged(nameof(HasSections));
            return;
        }

        EmptyText = null;

        // 常见属性置顶（带 label）；其余按 property_group 归组（同 Electron SystemPropsList：
        // label 非空 → common 区；否则进分组区，每条属性只出现一次）
        var commonRows = filtered.Where(p => !string.IsNullOrEmpty(p.Label)).Select(p => new PropRow(p)).ToList();
        if (commonRows.Count > 0)
        {
            Sections.Add(new PropSection("common", "常见属性", commonRows, isCommon: true) { IsExpanded = true });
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
                Sections.Add(new PropSection(code, PropertyGroups.Labels.GetValueOrDefault(code, code), rows, isCommon: false));
            }
        }

        OnPropertyChanged(nameof(HasSections));
    }

    private void CopyValue(PropRow? row)
    {
        if (row is not null)
        {
            _clipboard.Copy(row.Value);
        }
    }
}
