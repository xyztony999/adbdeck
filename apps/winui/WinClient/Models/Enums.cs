// 通道载荷枚举 code：与 device-console 契约的枚举池取值一一对应（字符串原样透传，客户端不判值表之外的码）。
// 来源：device-console-mcp.md 3.4.1 枚举引用清单 + apps/desktop/src/shared/types.ts（Electron 侧同源镜像）。

namespace Adbdeck.WinClient.Models;

/// <summary>胶囊色调（dict 颜色映射：success / processing / warning / error / purple / cyan / geekblue / gold）。</summary>
public enum PillTone
{
    Neutral,
    Success,
    Info,
    Warning,
    Danger,
    Purple,
    Cyan,
    Indigo,
    Gold,
    Accent,
}

/// <summary>轻提示色调（外壳提示条 / 状态行成败）。</summary>
public enum NoticeTone
{
    None,
    Success,
    Info,
    Warning,
    Error,
}

/// <summary>配对向导步骤胶囊的状态（对照原客户端步骤条）。</summary>
public enum StepState
{
    Wait,
    Process,
    Finish,
    Error,
}


/// <summary>device_state：不含 connecting（连接进度态只出现在配对事件）。</summary>
public static class DeviceStateCodes
{
    public const string Device = "device";
    public const string Offline = "offline";
    public const string Unauthorized = "unauthorized";
    public const string Recovery = "recovery";
    public const string Connecting = "connecting";
}

/// <summary>device_transport：由 serial 推断（usb / tcp）。</summary>
public static class DeviceTransportCodes
{
    public const string Usb = "usb";
    public const string Tcp = "tcp";
}

/// <summary>device_change_kind：core.devices.track 广播的变化类型。</summary>
public static class DeviceChangeKindCodes
{
    public const string Added = "added";
    public const string Removed = "removed";
    public const string Changed = "changed";
    public const string Tracking = "tracking";
    public const string Untracked = "untracked";
}

/// <summary>property_group：系统属性分组 13 个 code，顺序即界面分组显示顺序（MCP 契约 3.4.4）。</summary>
public static class PropertyGroups
{
    /// <summary>分组显示顺序（同 Electron 客户端 dict.propertyGroup）。</summary>
    public static readonly string[] DisplayOrder =
    [
        "build", "hardware", "product", "boot", "storage", "services", "network",
        "media", "runtime", "debug", "vendor", "config", "other",
    ];

    /// <summary>分组中文名（同 Electron 客户端 dict.propertyGroup，文案同源 WC-06）。</summary>
    public static readonly Dictionary<string, string> Labels = new()
    {
        ["build"] = "系统版本与构建",
        ["hardware"] = "硬件平台",
        ["product"] = "产品信息",
        ["boot"] = "启动与安全",
        ["storage"] = "存储与加密",
        ["services"] = "系统服务状态",
        ["network"] = "网络与通话",
        ["media"] = "多媒体与外设",
        ["runtime"] = "运行时与兼容性",
        ["debug"] = "调试与日志",
        ["vendor"] = "厂商定制",
        ["config"] = "系统配置与状态",
        ["other"] = "其他",
    };
}

/// <summary>device_state 等枚举的中文字典（与 Electron 客户端 dict.ts 同源；界面文案 WC-06）。</summary>
public static class DictText
{
    public static readonly Dictionary<string, string> DeviceState =
    new()
    {
        [DeviceStateCodes.Device] = "已连接",
        [DeviceStateCodes.Offline] = "离线",
        [DeviceStateCodes.Unauthorized] = "未授权",
        [DeviceStateCodes.Recovery] = "Recovery",
        [DeviceStateCodes.Connecting] = "连接中",
    };

    public static readonly Dictionary<string, string> DeviceTransport = new()
    {
        [DeviceTransportCodes.Usb] = "USB",
        [DeviceTransportCodes.Tcp] = "TCP",
    };

    /// <summary>connection_mode（dict.ts 同源）。</summary>
    public static readonly Dictionary<string, string> ConnectionMode = new()
    {
        [ConnectionModeCodes.Usb] = "USB",
        [ConnectionModeCodes.WirelessPairing] = "无线调试（配对）",
        [ConnectionModeCodes.WirelessTcpip] = "无线（TCP 端口）",
    };

    /// <summary>pairing_status（进度文案，PageSpec §3）。</summary>
    public static readonly Dictionary<string, string> PairingStatus = new()
    {
        [PairingStatusCodes.Idle] = "未开始",
        [PairingStatusCodes.Waiting] = "等待扫码",
        [PairingStatusCodes.Pairing] = "配对中",
        [PairingStatusCodes.Paired] = "已配对",
        [PairingStatusCodes.Discovering] = "发现端口中",
        [PairingStatusCodes.Connecting] = "连接中",
        [PairingStatusCodes.Failed] = "失败",
    };

    /// <summary>command_status（终端输出尾行与历史 Tag）。</summary>
    public static readonly Dictionary<string, string> CommandStatus = new()
    {
        [CommandStatusCodes.Running] = "执行中",
        [CommandStatusCodes.Succeeded] = "成功",
        [CommandStatusCodes.Failed] = "失败",
        [CommandStatusCodes.Timeout] = "超时",
        [CommandStatusCodes.Cancelled] = "已取消",
    };

    /// <summary>log_level（日志页级别过滤与级别标签）。</summary>
    public static readonly Dictionary<string, string> LogLevel = new()
    {
        [LogLevelCodes.Verbose] = "Verbose",
        [LogLevelCodes.Debug] = "Debug",
        [LogLevelCodes.Info] = "Info",
        [LogLevelCodes.Warn] = "Warn",
        [LogLevelCodes.Error] = "Error",
        [LogLevelCodes.Fatal] = "Fatal",
    };

    /// <summary>logcat_end_reason（日志页会话状态行；device_lost →「设备离线，日志已停止」另拼装）。</summary>
    public static readonly Dictionary<string, string> LogcatEndReason = new()
    {
        [LogcatEndReasonCodes.Stopped] = "用户停止",
        [LogcatEndReasonCodes.Replaced] = "被替换",
        [LogcatEndReasonCodes.DeviceLost] = "设备丢失",
        [LogcatEndReasonCodes.HostExit] = "宿主退出",
        [LogcatEndReasonCodes.Error] = "错误",
    };

    /// <summary>transfer_direction（文件页传输队列）。</summary>
    public static readonly Dictionary<string, string> TransferDirection = new()
    {
        [TransferDirectionCodes.Push] = "推送",
        [TransferDirectionCodes.Pull] = "拉取",
    };

    /// <summary>transfer_status（传输队列状态 Tag）。</summary>
    public static readonly Dictionary<string, string> TransferStatus = new()
    {
        [TransferStatusCodes.Running] = "进行中",
        [TransferStatusCodes.Succeeded] = "成功",
        [TransferStatusCodes.Failed] = "失败",
    };

    /// <summary>activity_type（活动流水类型 Tag）。</summary>
    public static readonly Dictionary<string, string> ActivityType = new()
    {
        [ActivityTypeCodes.Screenshot] = "截图",
        [ActivityTypeCodes.Command] = "命令",
        [ActivityTypeCodes.Input] = "输入",
        [ActivityTypeCodes.App] = "应用",
        [ActivityTypeCodes.File] = "文件",
        [ActivityTypeCodes.Connection] = "连接",
    };

    /// <summary>activity_source（本机 / MCP 代理）。</summary>
    public static readonly Dictionary<string, string> ActivitySource = new()
    {
        [ActivitySourceCodes.Client] = "本机",
        [ActivitySourceCodes.Mcp] = "MCP 代理",
    };

    /// <summary>input_type（活动流水 input 摘要）。</summary>
    public static readonly Dictionary<string, string> InputType = new()
    {
        ["tap"] = "点按",
        ["swipe"] = "滑动",
        ["text"] = "文本",
        ["keyevent"] = "按键",
    };

    /// <summary>connection_action（活动流水 connection 摘要）。</summary>
    public static readonly Dictionary<string, string> ConnectionAction = new()
    {
        [ConnectionActionCodes.Pair] = "配对",
        [ConnectionActionCodes.Connect] = "连接",
        [ConnectionActionCodes.Disconnect] = "断开",
        [ConnectionActionCodes.Tcpip] = "切换端口",
        [ConnectionActionCodes.Usb] = "切回 USB",
    };

    /// <summary>app_action（活动流水 app 摘要）。</summary>
    public static readonly Dictionary<string, string> AppAction = new()
    {
        ["install"] = "安装",
        ["uninstall"] = "卸载",
        ["start"] = "启动",
        ["stop"] = "停止",
    };

    /// <summary>adb_source（设置页环境来源 Tag）。</summary>
    public static readonly Dictionary<string, string> AdbSource = new()
    {
        [AdbSourceCodes.Manual] = "手动指定",
        [AdbSourceCodes.Env] = "环境变量",
        [AdbSourceCodes.Path] = "系统路径",
    };

    /// <summary>registration_status（MCP 接入状态 Tag）。</summary>
    public static readonly Dictionary<string, string> RegistrationStatus = new()
    {
        [RegistrationStatusCodes.Registered] = "已注册",
        [RegistrationStatusCodes.Missing] = "未注册",
        [RegistrationStatusCodes.Stale] = "需更新",
        [RegistrationStatusCodes.Failed] = "失败",
    };

    /// <summary>ai_tool（MCP 接入固定顺序与显示名）。</summary>
    public static readonly (string Code, string Label)[] AiTools =
    [
        (AiToolCodes.Zcode, "ZCode"),
        (AiToolCodes.Cursor, "Cursor"),
        (AiToolCodes.Codex, "Codex"),
    ];

    /// <summary>app_scope（应用页范围切换）。</summary>
    public static readonly Dictionary<string, string> AppScope = new()
    {
        [AppScopeCodes.ThirdParty] = "第三方",
        [AppScopeCodes.All] = "全部",
    };

    /// <summary>android_keycode 的 code 与中文标签（Electron dict.ts 同源全集）。</summary>
    public static readonly (string Code, string Label)[] AndroidKeycodes =
    [
        ("HOME", "主页"),
        ("BACK", "返回"),
        ("APP_SWITCH", "最近任务"),
        ("MENU", "菜单"),
        ("BACKSPACE", "退格"),
        ("ENTER", "回车"),
        ("TAB", "Tab"),
        ("SPACE", "空格"),
        ("ESCAPE", "Esc"),
        ("DPAD_UP", "方向上"),
        ("DPAD_DOWN", "方向下"),
        ("DPAD_LEFT", "方向左"),
        ("DPAD_RIGHT", "方向右"),
        ("DPAD_CENTER", "方向确认"),
        ("VOLUME_UP", "音量加"),
        ("VOLUME_DOWN", "音量减"),
        ("VOLUME_MUTE", "静音"),
        ("POWER", "电源"),
        ("CAMERA", "相机"),
    ];

    /// <summary>输入面板常用键（Electron dict.ts commonKeys 同源）。</summary>
    public static readonly string[] CommonKeys = ["HOME", "BACK", "APP_SWITCH", "POWER", "VOLUME_UP", "VOLUME_DOWN"];

    /// <summary>状态点：绿 = device / 灰 = 其他（PageSpec §4.1）。</summary>
    public static bool IsOnline(string? state) => state == DeviceStateCodes.Device;

    // —— 胶囊色调（与 Electron dict.ts 各字典的 color 列同源：success / processing / warning / error / cyan / geekblue / purple / gold / default） ——

    public static PillTone StateTone(string? state) => state switch
    {
        DeviceStateCodes.Device => PillTone.Success,
        DeviceStateCodes.Unauthorized => PillTone.Warning,
        DeviceStateCodes.Recovery or DeviceStateCodes.Connecting => PillTone.Info,
        _ => PillTone.Neutral,
    };

    public static PillTone ConnectionModeTone(string? mode) => mode switch
    {
        ConnectionModeCodes.WirelessPairing => PillTone.Info,
        ConnectionModeCodes.WirelessTcpip => PillTone.Cyan,
        _ => PillTone.Neutral,
    };

    /// <summary>命令状态与传输状态共用（running → processing；timeout → warning；cancelled → default）。</summary>
    public static PillTone StatusTone(string? status) => status switch
    {
        CommandStatusCodes.Running or TransferStatusCodes.Running => PillTone.Info,
        CommandStatusCodes.Succeeded or TransferStatusCodes.Succeeded => PillTone.Success,
        CommandStatusCodes.Failed or TransferStatusCodes.Failed => PillTone.Danger,
        CommandStatusCodes.Timeout => PillTone.Warning,
        _ => PillTone.Neutral,
    };

    public static PillTone RegistrationStatusTone(string? status) => status switch
    {
        RegistrationStatusCodes.Registered => PillTone.Success,
        RegistrationStatusCodes.Missing => PillTone.Neutral,
        RegistrationStatusCodes.Stale => PillTone.Warning,
        _ => PillTone.Danger,
    };

    public static PillTone ActivityTypeTone(string? type) => type switch
    {
        ActivityTypeCodes.Screenshot => PillTone.Cyan,
        ActivityTypeCodes.Command => PillTone.Indigo,
        ActivityTypeCodes.Input => PillTone.Info,
        ActivityTypeCodes.App => PillTone.Purple,
        ActivityTypeCodes.File => PillTone.Gold,
        ActivityTypeCodes.Connection => PillTone.Success,
        _ => PillTone.Neutral,
    };

    public static PillTone ActivitySourceTone(string? source) => source == ActivitySourceCodes.Mcp ? PillTone.Purple : PillTone.Neutral;

    public static PillTone TransferDirectionTone(string? direction) => direction switch
    {
        TransferDirectionCodes.Push => PillTone.Info,
        TransferDirectionCodes.Pull => PillTone.Success,
        _ => PillTone.Neutral,
    };

    public static PillTone LogLevelTone(string? level) => level switch
    {
        LogLevelCodes.Debug => PillTone.Info,
        LogLevelCodes.Info => PillTone.Success,
        LogLevelCodes.Warn => PillTone.Warning,
        LogLevelCodes.Error or LogLevelCodes.Fatal => PillTone.Danger,
        _ => PillTone.Neutral,
    };

    public static PillTone AdbSourceTone(string? source) => source switch
    {
        AdbSourceCodes.Manual => PillTone.Cyan,
        AdbSourceCodes.Env => PillTone.Info,
        _ => PillTone.Neutral,
    };

    /// <summary>传输图标字形（Segoe Fluent Icons）：USB / Wi-Fi。</summary>
    public static string TransportGlyph(string? transport) =>
        transport == DeviceTransportCodes.Tcp ? "\uE701" : "\uE8E5";

    public static string StateLabel(string? state) =>
        state is not null && DeviceState.TryGetValue(state, out var label) ? label : (state ?? "—");

    public static string TransportLabel(string? transport) =>
        transport is not null && DeviceTransport.TryGetValue(transport, out var label) ? label : (transport ?? "—");

    /// <summary>通用字典取文案；未知 code 原样返回（客户端不判值表之外的码）。</summary>
    public static string LabelOf(Dictionary<string, string> dict, string? code, string fallback = "—") =>
        code is not null && dict.TryGetValue(code, out var label) ? label : (code ?? fallback);

    /// <summary>耗时显示：&lt; 1 000 显示 ms，否则 N.N s（PageSpec §1.4）。</summary>
    public static string DurationText(long durationMs) =>
        durationMs < 1000 ? $"{durationMs} ms" : $"{durationMs / 1000.0:0.#} s";
}

/// <summary>输出区行的类型（对照原客户端 TerminalOutput：命令回显 / 输出 / 错误 / 尾行分隔）。</summary>
public enum TerminalLineKind
{
    Output,
    Echo,
    Error,
    Tail,
}
