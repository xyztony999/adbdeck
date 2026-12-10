// 错误码 → 用户文案（WC-06：与 Electron 客户端同源同语义）。
// 文案取自 apps/desktop/src/renderer/src/locales/zh-CN.ts 的 errorText 映射（同码同文案），
// 只收录试点批次的通道（设备 / 截图 / 属性 / 设置）涉及的错误码；未收录的透传 message（+ 契约建议列）。

using Adbdeck.WinClient.Models;

namespace Adbdeck.WinClient.Services;

public static class ErrorText
{
    public static string Of(SidecarException e)
    {
        var code = e.Code;
        return code switch
        {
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
            "SCR_CAPTURE_TIMEOUT" => "截图超时（10 秒），设备负载高时会出现，重试",
            "SCR_CAPTURE_INVALID" => $"截图数据无效：{e.Message}。设备正忙或输出被截断时会出现，重试",
            _ => Fallback(e),
        };
    }

    /// <summary>未收录错误码的兜底：message 为主，带契约建议列时拼接（错误码 + 建议列随契约透传）。</summary>
    private static string Fallback(SidecarException e)
    {
        var text = string.IsNullOrEmpty(e.Message) ? e.Kind.ToString() : e.Message;
        return string.IsNullOrEmpty(e.Suggestion) ? text : $"{text}。{e.Suggestion}";
    }
}
