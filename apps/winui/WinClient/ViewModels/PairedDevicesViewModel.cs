// 已配对设备区 ViewModel（批次②，行为基准 device-console PageSpec §4.1 区块 B）：
// pairedDevices.list 加载（lastConnectedAt 倒序由 sidecar 保证）；行操作 连接 / 编辑 / 刷新端口 / 删除（轻确认由 View 承担）；
// online 由广播到达时本地重算（host:port 等于某 state=device 的 tcp 设备 serial）；编辑对话框字段级校验（CFG_PROFILE_VALIDATE_FAILED 同口径）。

using System.Collections.ObjectModel;
using Adbdeck.WinClient.Helpers;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace Adbdeck.WinClient.ViewModels;

/// <summary>已配对设备行（展示派生字段 + 行级 busy，x:Bind 直绑）。</summary>
public sealed class PairedDeviceRow : ObservableObject
{
    public PairedDeviceRow(PairedDeviceView view)
    {
        View = view;
    }

    public PairedDeviceView View { get; private set; }

    public string Id => View.Id;

    /// <summary>别名（空时回退 host:port；PageSpec §4.1：空时取 Device.model 再回退 host:port——型号回退由显示层在设备列表命中时处理）。</summary>
    public string AliasDisplay => string.IsNullOrEmpty(View.Alias) ? $"{View.Host}:{View.Port}" : View.Alias;

    public string AddressText => $"{View.Host}:{View.Port}";

    /// <summary>连接方式 Tag（dict connection_mode）。</summary>
    public string ModeLabel => DictText.LabelOf(DictText.ConnectionMode, View.ConnectionMode);

    /// <summary>无线（TCP 端口）与无线调试（配对）的区分。</summary>
    public bool IsTcpipMode => View.ConnectionMode == ConnectionModeCodes.WirelessTcpip;

    public bool Online => View.Online;

    /// <summary>在线状态点（绿 / 灰）。</summary>
    public bool OfflineDot => !View.Online;

    /// <summary>有上次连接记录（侧栏次行第二个间隔点与相对时间随之显示；从未连接的只留「地址 · 离线」）。</summary>
    public bool HasLastConnected => !string.IsNullOrEmpty(View.LastConnectedAt);

    /// <summary>在线文案（设备页「在线」列：圆点 + 文字）。</summary>
    public string OnlineText => Online ? "在线" : "离线";

    /// <summary>上次连接的相对时间（对照原客户端「3 分钟前」；从未 →「从未」）。</summary>
    public string LastConnectedRelative => TimeText.Relative(View.LastConnectedAt);

    /// <summary>行内主操作文案：在线 = 切换到该设备（不发 adb）；离线 = 连接。</summary>
    public string PrimaryActionText => Online ? "切换到该设备" : "连接";

    private bool _busy;

    /// <summary>行内操作进行中（连接 / 刷新端口转圈）。</summary>
    public bool IsBusy
    {
        get => _busy;
        private set
        {
            _busy = value;
            OnPropertyChanged(nameof(IsBusy));
        }
    }

    public void Update(PairedDeviceView view)
    {
        View = view;
        OnPropertyChanged(nameof(View));
        OnPropertyChanged(nameof(Id));
        OnPropertyChanged(nameof(AliasDisplay));
        OnPropertyChanged(nameof(AddressText));
        OnPropertyChanged(nameof(ModeLabel));
        OnPropertyChanged(nameof(IsTcpipMode));
        OnPropertyChanged(nameof(Online));
        OnPropertyChanged(nameof(OfflineDot));
        OnPropertyChanged(nameof(HasLastConnected));
        OnPropertyChanged(nameof(LastConnectedRelative));
        OnPropertyChanged(nameof(OnlineText));
        OnPropertyChanged(nameof(PrimaryActionText));
    }

    internal void SetBusy(bool busy) => IsBusy = busy;
}

public partial class PairedDevicesViewModel : ObservableObject
{
    public const string EmptyText = "还没有已配对设备。用「配对新设备」完成一次配对，之后会自动出现在这里。";
    public const string EditHint = "手机「无线调试」主页面上「IP 地址和端口」显示的就是这两项";
    public const int AliasMaxLength = 32;

    private readonly ISidecarClient _client;
    private readonly DeviceListViewModel _devices;
    private readonly IUiDispatcher _dispatcher;
    private readonly Action<string>? _log;
    private readonly IDisposable _eventsSubscription;

    public PairedDevicesViewModel(ISidecarClient client, DeviceListViewModel devices, IUiDispatcher dispatcher, Action<string>? log = null)
    {
        _client = client;
        _devices = devices;
        _dispatcher = dispatcher;
        _log = log;
        RefreshCommand = new AsyncRelayCommand(LoadAsync);
        SaveCommand = new AsyncRelayCommand(SaveEditAsync, () => IsEditing && !IsSaving);
        CancelEditCommand = new RelayCommand(CancelEdit);
        _eventsSubscription = _client.DeviceEvents.Subscribe(ApplyDeviceEvent);
        _client.Connected += OnConnected;
    }

    /// <summary>通道（重）连成功：补拉列表（启动时 sidecar 晚于客户端就绪，首拉会因通道未连而失败）。</summary>
    private void OnConnected() => _dispatcher.Post(() => _ = LoadAsync());

    public ObservableCollection<PairedDeviceRow> Items { get; } = [];

    /// <summary>存储损坏警告（CFG_STORE_CORRUPT：warning + 空列表，PageSpec §4.1 区块 B）。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(HasStoreWarning))]
    private string? _storeWarning;

    public bool HasStoreWarning => StoreWarning is not null;

    /// <summary>状态 / 失败文案（连接失败、端口刷新结果、保存结果等）。</summary>
    [ObservableProperty]
    private string? _statusText;

    /// <summary>状态行色调（外壳提示条）。</summary>
    [ObservableProperty]
    private NoticeTone _statusTone = NoticeTone.None;

    /// <summary>列表加载中。</summary>
    [ObservableProperty]
    private bool _isLoading;

    /// <summary>编辑对话框状态。</summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsEditing))]
    private PairedDeviceRow? _editTarget;

    public bool IsEditing => EditTarget is not null;

    [ObservableProperty]
    private string _editAlias = string.Empty;

    [ObservableProperty]
    private string _editHost = string.Empty;

    [ObservableProperty]
    private string _editPort = string.Empty;

    /// <summary>编辑字段级错误（host 必填 / 端口范围 / 别名长度）。</summary>
    [ObservableProperty]
    private string? _editError;

    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(IsSaving))]
    private bool _isSavingEdit;

    public bool IsSaving => IsSavingEdit;

    /// <summary>删除确认文案（轻确认；PageSpec §4.1：删除 <别名>？手机上的配对关系不会被取消）。</summary>
    public static string DeleteConfirm(PairedDeviceRow row) => $"删除 {row.AliasDisplay}？手机上的配对关系不会被取消";

    public IAsyncRelayCommand RefreshCommand { get; }

    public IAsyncRelayCommand SaveCommand { get; }

    public IRelayCommand CancelEditCommand { get; }

    /// <summary>列表空态可见（加载完成且无记录）。</summary>
    public bool IsEmptyList => Items.Count == 0 && !IsLoading;

    /// <summary>加载（启动 / 保存与删除后重取，PageSpec §4.1 区块 B）。</summary>
    public async Task LoadAsync()
    {
        IsLoading = true;
        try
        {
            var list = await _client.RequestAsync<List<PairedDeviceView>>("pairedDevices.list", null).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                StoreWarning = null;
                Items.Clear();
                foreach (var view in list)
                {
                    Items.Add(new PairedDeviceRow(view));
                }

                IsLoading = false;
                OnPropertyChanged(nameof(Items));
                OnPropertyChanged(nameof(IsEmptyList));
            });
        }
        catch (SidecarException e) when (e.Code == "CFG_STORE_CORRUPT")
        {
            _dispatcher.Post(() =>
            {
                StoreWarning = "配置文件损坏，已备份并重置为默认值";
                Items.Clear();
                IsLoading = false;
            });
        }
        catch (SidecarException e)
        {
            _log?.Invoke($"pairedDevices.list 失败：{e.Code ?? e.Kind.ToString()} {e.Message}");
            _dispatcher.Post(() => IsLoading = false);
        }
    }

    /// <summary>连接已配对设备：pairedDevices.connect { id }；成功后设备设为当前（PageSpec §4.1 区块 B 连接行）。</summary>
    public async Task ConnectAsync(PairedDeviceRow row)
    {
        if (row.IsBusy)
        {
            return;
        }

        row.SetBusy(true);
        SetStatus(null, NoticeTone.None);
        try
        {
            var result = await _client.RequestAsync<PairedConnectResult>("pairedDevices.connect", new { id = row.Id }).ConfigureAwait(true);
            _dispatcher.Post(async () =>
            {
                row.SetBusy(false);
                row.Update(result.Device ?? row.View);
                SetStatus($"已连接 {row.AliasDisplay}", NoticeTone.Success);
                // 设备出现在列表并设为当前设备（PageSpec §4.1 连接行）
                await _devices.RefreshAsync().ConfigureAwait(true);
                var device = _devices.Devices.FirstOrDefault(d => d.Serial == result.Result.Serial);
                if (device is not null)
                {
                    _devices.SelectedDevice = device.Device;
                }
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                SetStatus(e.Code switch
                {
                    "DEV_CONNECT_FAILED" => "连接失败。核对 IP 和端口是否变了：可「刷新端口」或「编辑」",
                    "DEV_CONNECT_UNPAIRED" => "这台设备还没配对，先配对一次",
                    "DEV_CONNECT_TIMEOUT" => "连接超时（15 秒）。确认手机 Wi-Fi 已开启",
                    "CFG_PROFILE_NOT_FOUND" => "这台设备已从已配对设备中移除，列表已刷新",
                    _ => ErrorText.Of(e),
                }, NoticeTone.Error);
                if (e.Code == "CFG_PROFILE_NOT_FOUND")
                {
                    _ = LoadAsync();
                }
            });
        }
    }

    /// <summary>进入编辑（View 弹对话框；字段预填）。</summary>
    public void BeginEdit(PairedDeviceRow row)
    {
        EditTarget = row;
        EditAlias = row.View.Alias ?? string.Empty;
        EditHost = row.View.Host;
        EditPort = row.View.Port.ToString();
        EditError = null;
    }

    public void CancelEdit() => EditTarget = null;

    /// <summary>编辑保存：pairedDevices.save { id, alias, host, port }（字段级校验先行）。</summary>
    private async Task SaveEditAsync()
    {
        var target = EditTarget;
        if (target is null)
        {
            return;
        }

        var error = ValidateEdit();
        if (error is not null)
        {
            EditError = error;
            return;
        }

        IsSavingEdit = true;
        try
        {
            var saved = await _client.RequestAsync<PairedDevice>("pairedDevices.save", new
            {
                id = target.Id,
                alias = EditAlias.Length == 0 ? null : EditAlias,
                host = EditHost.Trim(),
                port = int.Parse(EditPort),
            }).ConfigureAwait(true);
            _dispatcher.Post(async () =>
            {
                IsSavingEdit = false;
                EditTarget = null;
                SetStatus("已保存", NoticeTone.Success);
                await LoadAsync().ConfigureAwait(true);
            });
        }
        catch (SidecarException e) when (e.Code == "CFG_PROFILE_VALIDATE_FAILED")
        {
            _dispatcher.Post(() =>
            {
                IsSavingEdit = false;
                EditError = "主机或端口格式不正确";
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                IsSavingEdit = false;
                SetStatus(ErrorText.Of(e), NoticeTone.Error);
            });
        }
    }

    /// <summary>编辑字段校验（与 CFG_PROFILE_VALIDATE_FAILED 字段级口径一致）。</summary>
    private string? ValidateEdit()
    {
        if (EditHost.Trim().Length == 0)
        {
            return "IP 地址必填";
        }

        if (!int.TryParse(EditPort, out var port) || port < 1 || port > 65535)
        {
            return "端口须为 1–65535";
        }

        if (EditAlias.Length > AliasMaxLength)
        {
            return $"别名不超过 {AliasMaxLength} 字符";
        }

        return null;
    }

    /// <summary>刷新连接端口：pairedDevices.refreshPort { id }（发现不可用不算失败）。</summary>
    public async Task RefreshPortAsync(PairedDeviceRow row)
    {
        if (row.IsBusy)
        {
            return;
        }

        row.SetBusy(true);
        SetStatus(null, NoticeTone.None);
        try
        {
            var result = await _client.RequestAsync<RefreshPortResult>("pairedDevices.refreshPort", new { id = row.Id }).ConfigureAwait(true);
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                if (result.Device is not null)
                {
                    row.Update(result.Device);
                }

                if (result.Updated)
                {
                    SetStatus($"已更新端口：{result.Port}", NoticeTone.Success);
                }
                else
                {
                    SetStatus("没有发现这台设备。请确认手机已开启无线调试，或手动修改端口", NoticeTone.Warning);
                }
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() =>
            {
                row.SetBusy(false);
                SetStatus(e.Code == "CFG_PROFILE_NOT_FOUND" ? "这台设备已从已配对设备中移除，列表已刷新" : ErrorText.Of(e), NoticeTone.Error);
                if (e.Code == "CFG_PROFILE_NOT_FOUND")
                {
                    _ = LoadAsync();
                }
            });
        }
    }

    /// <summary>删除（View 轻确认后调用；不取消设备侧配对，ADR-006）。</summary>
    public async Task DeleteAsync(PairedDeviceRow row)
    {
        try
        {
            await _client.RequestAsync<VoidData>("pairedDevices.delete", new { id = row.Id }).ConfigureAwait(true);
            _dispatcher.Post(async () =>
            {
                SetStatus($"已删除 {row.AliasDisplay}", NoticeTone.Success);
                await LoadAsync().ConfigureAwait(true);
            });
        }
        catch (SidecarException e)
        {
            _dispatcher.Post(() => SetStatus(ErrorText.Of(e), NoticeTone.Error));
        }
    }

    private void SetStatus(string? text, NoticeTone tone)
    {
        // 色调先于文字：外壳轻提示监听的是 StatusText，同一次通知里要读到新色调（否则成功提示顶着上一条的色调）
        StatusTone = text is null ? NoticeTone.None : tone;
        StatusText = text;
    }

    /// <summary>点击已配对设备行：在线 → 直接设为当前设备（不发 adb，PageSpec §6.2）；否则发起连接。</summary>
    public Task ActivateAsync(PairedDeviceRow row)
    {
        if (!row.Online)
        {
            return ConnectAsync(row);
        }

        var address = row.AddressText;
        var device = _devices.Devices.FirstOrDefault(d => d.Serial == address || d.Device.Address == address)?.Device;
        if (device is not null)
        {
            _devices.SelectedDevice = device;
        }

        return Task.CompletedTask;
    }

    /// <summary>event.devices 到达时本地重算 online（PageSpec §4.1 区块 B：规则同主进程）。</summary>
    public void ApplyDeviceEvent(DeviceChangeEvent change)
    {
        _dispatcher.Post(() =>
        {
            // 主进程 pairedDevices.list 的 online 是快照；广播到达后按当前设备列表重算
            if (Items.Count == 0)
            {
                return;
            }

            var tcpSerials = _devices.Devices
                .Where(d => d.Device.Transport == DeviceTransportCodes.Tcp && DictText.IsOnline(d.Device.State))
                // serial 或解析地址（mDNS 自动连接的传输）命中即在线
                .SelectMany(d => new[] { d.Serial, d.Device.Address ?? string.Empty })
                .Where(s => s.Length > 0)
                .ToHashSet(StringComparer.Ordinal);
            foreach (var row in Items)
            {
                var address = $"{row.View.Host}:{row.View.Port}";
                var online = tcpSerials.Contains(address);
                if (online != row.View.Online)
                {
                    var view = row.View;
                    view.Online = online;
                    row.Update(view);
                }
            }
        });
    }

    /// <summary>void 响应占位（pairedDevices.delete data 为 void）。</summary>
    private sealed class VoidData
    {
    }
}
