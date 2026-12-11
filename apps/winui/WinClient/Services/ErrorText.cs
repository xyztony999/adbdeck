// 错误码 → 用户文案（WC-06：与 Electron 客户端同源同语义）。
// 文案取自 device-console PageSpec v1.8 §6.3 错误码文案表（同码同文案），
// 收录批次①②的通道涉及的错误码；未收录的透传 message（+ 契约建议列）。

using Adbdeck.WinClient.Models;

namespace Adbdeck.WinClient.Services;

public static class ErrorText
{
    public static string Of(SidecarException e)
    {
        var code = e.Code;
        return code switch
        {
            // 环境 / 设备（批次①）
            "ADB_ENV_NOT_FOUND" => "未找到 adb：请安装 Android platform-tools，或在设置中指定 adb 路径",
            "ADB_ENV_UNUSABLE" => $"adb 不可用（{e.Message}）：请在设置中更换路径",
            "ADB_ENV_TIMEOUT" => "检测 adb 超时，稍后重试",
            "DEV_TRACK_UNAVAILABLE" => "设备跟踪暂不可用，列表显示最近一次结果；重新点「刷新」仍可读取",
            "DEV_LIST_TIMEOUT" => "读取设备列表超时，稍后重试",
            "DEV_STATE_OFFLINE" => "设备离线，重新连接后自动刷新",
            "DEV_STATE_UNAUTHORIZED" => "未授权：请在设备上允许 USB 调试",
            "DEV_STATE_LOST" => "设备已断开，操作未完成",
            "DEV_SERIAL_NOT_FOUND" => "设备已不在线，刷新列表",
            "DEV_PROPS_TIMEOUT" => "读取属性超时，点「重新读取」",
            "DEV_DISCONNECT_FAILED" => $"断开失败：{e.Message}",
            "DEV_USB_SWITCH_FAILED" => $"切回 USB 失败：{e.Message}",

            // 截图（批次①）与本地保存
            "SCR_CAPTURE_TIMEOUT" => "截图超时（10 秒），设备负载高时会出现，重试",
            "SCR_CAPTURE_INVALID" => $"截图数据无效：{e.Message}。设备正忙或输出被截断时会出现，重试",
            "SCR_SAVE_FAILED" => "保存失败，检查目标路径",

            // 输入（批次②控制台，PageSpec §4.3）
            "INP_ARG_OUT_OF_RANGE" => "坐标超出屏幕范围（宽×高）",
            "INP_TEXT_ASCII_ONLY" => "v1 只支持 ASCII，中文需在手机上用输入法输入",
            "INP_KEY_UNKNOWN" => "未知按键，用按键名或 0–300 的键码",
            "INP_EXEC_FAILED" => $"输入未执行：{e.Message}",

            // 应用（批次②，PageSpec §4.4）
            "APP_LIST_TIMEOUT" => "读取应用列表超时，稍后重试或缩小范围",
            "APP_LABEL_NOT_FOUND" => "应用不存在，刷新列表",
            "APP_LABEL_PARSE_FAILED" => "无法解析显示名，继续用包名",
            "APP_INSTALL_LOCAL_NOT_FOUND" => $"找不到安装包：{e.Message}",
            "APP_INSTALL_FAILED" => InstallFailedText(e),
            "APP_INSTALL_TIMEOUT" => "安装超时，设备可能仍在安装，稍后刷新查看",
            "APP_START_NOT_FOUND" => "应用未安装，刷新列表",
            "APP_START_NO_LAUNCHER" => "该应用没有入口界面，需要指定组件", // Electron zh-CN.ts:570 同字典口径（WC-06）
            "APP_START_FAILED" => $"启动失败：{e.Message}",
            "APP_UNINSTALL_FAILED" => $"卸载失败：{e.Message}",

            // 命令（批次②终端，PageSpec §4.6）
            "CMD_ARG_EMPTY" => "请输入命令",
            "CMD_ARG_TOO_LONG" => "命令超过 4096 字符，拆成多条",
            "CMD_ARG_TIMEOUT_RANGE" => "超时须在 1–600 秒",
            "CMD_QUEUE_FULL" => "该设备排队命令已满（32 条），等运行中的结束",

            // 日志（批次②，PageSpec §4.7）
            "LOG_START_FAILED" => "无法开始日志，确认设备在线后重试",
            "LOG_ARG_INVALID" => "过滤条件不合法（标签格式 / 进程号 / 关键字）",

            // 配置存储（批次②已配对设备 / 设置，PageSpec §6.3）
            "CFG_STORE_CORRUPT" => "配置文件损坏，已备份并重置为默认值",
            "CFG_WRITE_FAILED" => "未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试",
            "CFG_PROFILE_VALIDATE_FAILED" => "主机或端口格式不正确",
            "CFG_PROFILE_NOT_FOUND" => "这台设备已从已配对设备中移除，列表已刷新",

            // 客户端本地承载标记（api-client-winui §5 v1.3：批次②③后收窄为 host-local 通道唯一码，details.reason='host-local-channel'）
            "WINUI_CHANNEL_NOT_IMPLEMENTED" => $"该操作由客户端本地处理（{e.Message}），不经设备通道",

            _ => Fallback(e),
        };
    }

    /// <summary>安装失败按 details.reason 细分（PageSpec §4.4 APP_INSTALL_FAILED 行）。</summary>
    private static string InstallFailedText(SidecarException e) => (e.Message ?? string.Empty) switch
    {
        var m when m.Contains("INSTALL_FAILED_VERSION_DOWNGRADE", StringComparison.OrdinalIgnoreCase) => "安装包版本低于已安装版本",
        var m when m.Contains("INSTALL_FAILED_INSUFFICIENT_STORAGE", StringComparison.OrdinalIgnoreCase) => "设备存储不足",
        var m when m.Contains("INSTALL_FAILED_UPDATE_INCOMPATIBLE", StringComparison.OrdinalIgnoreCase) => "签名与已安装版本不一致，先卸载旧版",
        var m when m.Contains("INSTALL_FAILED_", StringComparison.OrdinalIgnoreCase) => $"安装失败：{m}",
        _ => $"安装失败：{e.Message}",
    };

    /// <summary>未收录错误码的兜底：message 为主，带契约建议列时拼接（错误码 + 建议列随契约透传）。</summary>
    private static string Fallback(SidecarException e)
    {
        var text = string.IsNullOrEmpty(e.Message) ? e.Kind.ToString() : e.Message;
        return string.IsNullOrEmpty(e.Suggestion) ? text : $"{text}。{e.Suggestion}";
    }
}
