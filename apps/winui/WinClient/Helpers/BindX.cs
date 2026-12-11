// x:Bind 函数绑定助手（接线级）：bool → Visibility、取反、空文本判定、终端状态色。
// 放 Helpers 而非 VM（VM 保持纯状态可单测 WC-04 / WV-01）；色值全部取 ThemeDictionaries 资源键（WV-02）。

using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;

namespace Adbdeck.WinClient.Helpers;

public static class BindX
{
    public static Visibility ToVisibility(bool value) => value ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>布尔取反 → Visibility（x:Bind 函数绑定不支持嵌套调用，反义场景用本函数）。</summary>
    public static Visibility ToVisibilityNot(bool value) => value ? Visibility.Collapsed : Visibility.Visible;

    /// <summary>文本非空 → Visibility（x:Bind 函数绑定不支持嵌套调用）。</summary>
    public static Visibility ToVisibilityText(string? text) => string.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;

    /// <summary>布尔取反（x:Bind 函数绑定用）。</summary>
    public static bool Not(bool value) => !value;

    /// <summary>终端输出行颜色：stderr 错误色 / stdout 默认色（ThemeDictionaries 键，WV-02）。</summary>
    public static Brush TerminalLineBrush(bool isError) =>
        (Brush)Application.Current.Resources[isError ? "FailureTextBrush" : "TerminalTextBrush"];

    /// <summary>命令历史状态颜色：成功绿 / 失败与超时红 / 其他次要色。</summary>
    public static Brush CommandStatusBrush(bool isOk, bool isBad)
    {
        if (isOk)
        {
            return (Brush)Application.Current.Resources["StatusOkBrush"];
        }

        return (Brush)Application.Current.Resources[isBad ? "FailureTextBrush" : "SecondaryTextBrush"];
    }

    /// <summary>日志级别颜色：E / F 错误色，其余默认（dict log_level 颜色映射）。</summary>
    public static Brush LogLevelBrush(bool isErrorLevel) =>
        (Brush)Application.Current.Resources[isErrorLevel ? "FailureTextBrush" : "TerminalTextBrush"];

    /// <summary>活动来源 Tag 底色：mcp 紫（dict activity_source：mcp → purple）/ 本机默认（WV-02 资源键）。</summary>
    public static Brush McpTagBrush(bool isMcp) =>
        (Brush)Application.Current.Resources[isMcp ? "McpTagBackgroundBrush" : "TagBackgroundBrush"];

    /// <summary>F 级别加粗（dict log_level：F → bold）。</summary>
    public static Windows.UI.Text.FontWeight LogLevelWeight(bool isErrorLevel) =>
        isErrorLevel ? new Windows.UI.Text.FontWeight { Weight = 700 } : new Windows.UI.Text.FontWeight { Weight = 400 };

    // —— 外壳（侧栏 / 当前设备条）——
    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    /// <summary>状态点：在线绿 / 未授权琥珀 / 其它灰。</summary>
    public static Brush StateDotBrush(string? state) =>
        Res(state == Models.DeviceStateCodes.Device ? "DeviceDotOnlineBrush" : state == Models.DeviceStateCodes.Unauthorized ? "DeviceDotWarningBrush" : "DeviceDotOtherBrush");

    /// <summary>传输图标字形（USB / Wi-Fi）。</summary>
    public static string TransportGlyphOf(string? transport) => Models.DictText.TransportGlyph(transport);

    /// <summary>未授权时第二行直接给处理提示（比序列号更急）。</summary>
    public static Visibility UnauthorizedHintVisibility(string? state) =>
        state == Models.DeviceStateCodes.Unauthorized ? Visibility.Visible : Visibility.Collapsed;

    public static Visibility SerialLineVisibility(string? state) =>
        state == Models.DeviceStateCodes.Unauthorized ? Visibility.Collapsed : Visibility.Visible;

    public static Brush OnlineDotBrush(bool online) => Res(online ? "DeviceDotOnlineBrush" : "DeviceDotOtherBrush");

    public static Windows.UI.Text.FontWeight BoldWhen(bool condition) =>
        condition ? new Windows.UI.Text.FontWeight { Weight = 600 } : new Windows.UI.Text.FontWeight { Weight = 400 };

    /// <summary>侧栏底部环境点：可用绿 / 未找到琥珀 / 检测中灰。</summary>
    public static Brush EnvDotBrush(bool? ok) =>
        Res(ok is null ? "DeviceDotOtherBrush" : ok.Value ? "StatusOkBrush" : "DeviceDotWarningBrush");

    public static Brush EnvTextBrush(bool? ok) => Res(ok == false ? "WarningBrush" : "SecondaryTextBrush");

    /// <summary>导航项图标：当前项跟文字同色，其余更暗。</summary>
    public static Brush NavIconBrush(bool active) => Res(active ? "TextBrush" : "TertiaryTextBrush");

    /// <summary>连接方式胶囊色调（配对 = processing；TCP 端口 = cyan）。</summary>
    public static Models.PillTone ModeTone(string? mode) => Models.DictText.ConnectionModeTone(mode);

    // —— 设备卡片 / 属性列表 / 快捷目录 ——

    /// <summary>快捷目录分段钮的选中态（当前目录即选中）。</summary>
    public static bool IsSdcard(string path) => path == ViewModels.FilesViewModel.QuickDirSdcard;

    public static bool IsDownload(string path) => path == ViewModels.FilesViewModel.QuickDirDownload;

    public static bool IsDcim(string path) => path == ViewModels.FilesViewModel.QuickDirDcim;

    /// <summary>设备卡片描边：当前设备 = 强调色，其余 = 细线（对照原客户端 .device-card--current）。</summary>
    public static Brush CardBorderBrush(bool isCurrent) => Res(isCurrent ? "PrimaryBrush" : "BorderBrush");

    /// <summary>折叠区箭头字形：展开朝下，收起朝右。</summary>
    public static string CaretGlyph(bool isOpen) => isOpen ? "\uE70D" : "\uE76B";

    /// <summary>属性行的键名颜色：有中文名时键名是次要信息，没有中文名时键名即主文字。</summary>
    public static Brush KeyBrush(bool hasLabel) => Res(hasLabel ? "SecondaryTextBrush" : "TextBrush");

    /// <summary>历史条目的状态胶囊：成功绿 / 失败与超时红 / 其余（执行中、已取消）描线。</summary>
    public static Models.PillTone CommandToneOf(bool isOk, bool isBad) =>
        isOk ? Models.PillTone.Success : isBad ? Models.PillTone.Danger : Models.PillTone.Neutral;

    // —— 胶囊色调（行内直取字典色）——

    public static Models.PillTone McpStatusTone(string? status) => Models.DictText.RegistrationStatusTone(status);

    public static Models.PillTone TransferStatusTone(string? status) => Models.DictText.StatusTone(status);

    public static Models.PillTone ActivityTypeToneOf(string? type) => Models.DictText.ActivityTypeTone(type);

    public static Models.PillTone ActivitySourceToneOf(string? source) => Models.DictText.ActivitySourceTone(source);

    /// <summary>来源胶囊：MCP 代理紫，本机描线。</summary>
    public static Models.PillTone SourceToneOf(bool isMcp) => isMcp ? Models.PillTone.Purple : Models.PillTone.Neutral;

    /// <summary>占位「—」或空 → 不显示（MCP 行的备份路径等可缺省文本）。</summary>
    public static Visibility DashVisibility(string? text) =>
        string.IsNullOrEmpty(text) || text == "—" ? Visibility.Collapsed : Visibility.Visible;

    /// <summary>同步通道状态点：监听中绿，其余灰。</summary>
    public static Brush HubDotBrush(string? label) => Res(label == "监听中" ? "StatusOkBrush" : "DeviceDotOtherBrush");

    /// <summary>adb 来源胶囊（环境未检出时描线）。</summary>
    public static Models.PillTone AdbSourceToneOfEnv(Models.AdbEnv? env) => Models.DictText.AdbSourceTone(env?.Source);

    /// <summary>端口输入下的提示：范围错误文案优先，否则「空 = 每次随机」。</summary>
    public static string HubPortNote(string hint) => string.IsNullOrEmpty(hint) ? "空 = 每次随机" : hint;

    /// <summary>应用启用态：已启用 = 普通文字色胶囊；已停用 = 告警色。</summary>
    public static Models.PillTone EnabledTone(bool enabled) => enabled ? Models.PillTone.Neutral : Models.PillTone.Warning;

    // —— 配对向导（对话框内容）——

    public static Visibility ErrorNoticeVisibility(Models.NoticeTone tone) =>
        tone == Models.NoticeTone.Error ? Visibility.Visible : Visibility.Collapsed;

    public static Visibility WarningNoticeVisibility(Models.NoticeTone tone) =>
        tone == Models.NoticeTone.Warning ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>第 ① 步表单可见 = 该方式且仍在第 ① 步。</summary>
    public static Visibility CodeFormVisibility(bool isMethod, bool firstStep) =>
        isMethod && firstStep ? Visibility.Visible : Visibility.Collapsed;

    public static Visibility TcpipBusyVisibility(bool isTcpip, bool busy) =>
        isTcpip && busy ? Visibility.Visible : Visibility.Collapsed;

    public static Visibility ConnectFormVisibility(bool step2) => step2 ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>别名只有配对码 / 二维码两种配对方式有。</summary>
    public static Visibility AliasVisibility(ViewModels.PairingWizardViewModel.WizardMethod method) =>
        method is ViewModels.PairingWizardViewModel.WizardMethod.Code or ViewModels.PairingWizardViewModel.WizardMethod.Qr ? Visibility.Visible : Visibility.Collapsed;

    // —— 外壳 / 终端行 ——

    /// <summary>行菜单「⋯」的常态透明度：当前设备行常显，其余行悬停才出现。</summary>
    public static double RestOpacity(bool isCurrent) => isCurrent ? 1 : 0;

    /// <summary>终端输出行颜色：命令回显绿 / stderr 红 / 尾行次要色（失败的尾行红）/ 输出默认色。</summary>
    public static Brush TerminalLineBrushOf(Models.TerminalLineKind kind, bool isError) => Res(kind switch
    {
        Models.TerminalLineKind.Echo => "PrimaryBrush",
        Models.TerminalLineKind.Error => "FailureTextBrush",
        Models.TerminalLineKind.Tail when isError => "FailureTextBrush",
        Models.TerminalLineKind.Tail => "SecondaryTextBrush",
        _ => "TerminalTextBrush",
    });

    /// <summary>终端输出行字重：命令回显加粗。</summary>
    public static Windows.UI.Text.FontWeight TerminalLineWeight(Models.TerminalLineKind kind) =>
        kind == Models.TerminalLineKind.Echo ? new Windows.UI.Text.FontWeight { Weight = 600 } : new Windows.UI.Text.FontWeight { Weight = 400 };

    /// <summary>尾行上方留白（与下一条命令隔开）。</summary>
    public static Thickness TerminalLineMargin(Models.TerminalLineKind kind) =>
        kind == Models.TerminalLineKind.Tail ? new Thickness(0, 8, 0, 0) : new Thickness(0);

    public static Visibility TailSeparatorVisibility(Models.TerminalLineKind kind) =>
        kind == Models.TerminalLineKind.Tail ? Visibility.Visible : Visibility.Collapsed;

    /// <summary>日志级别字母的颜色（D 蓝 / I 绿 / W 黄 / E·F 红 / V 灰）。</summary>
    public static Brush LogLevelBrushOf(string? level) => Res(Models.DictText.LogLevelTone(level) switch
    {
        Models.PillTone.Info => "InfoBrush",
        Models.PillTone.Success => "PrimaryBrush",
        Models.PillTone.Warning => "WarningBrush",
        Models.PillTone.Danger => "FailureTextBrush",
        _ => "TertiaryTextBrush",
    });
}
