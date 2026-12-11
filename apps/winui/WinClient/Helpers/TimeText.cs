// 时间文案：相对时间（对照原客户端 dayjs.fromNow）与钟面时间。VM 与 x:Bind 共用；纯函数可单测。

namespace Adbdeck.WinClient.Helpers;

public static class TimeText
{
    /// <summary>相对时间：「刚刚」「3 分钟前」「3 天前」；超过 7 天回退到日期；空 / 无法解析 →「从未」。</summary>
    public static string Relative(string? iso)
    {
        if (iso is null || !DateTimeOffset.TryParse(iso, out var t))
        {
            return "从未";
        }

        var delta = DateTimeOffset.Now - t;
        if (delta.TotalSeconds < 60)
        {
            return "刚刚";
        }

        if (delta.TotalMinutes < 60)
        {
            return $"{(int)delta.TotalMinutes} 分钟前";
        }

        if (delta.TotalHours < 24)
        {
            return $"{(int)delta.TotalHours} 小时前";
        }

        return delta.TotalDays < 7 ? $"{(int)delta.TotalDays} 天前" : t.LocalDateTime.ToString("MM-dd");
    }

    /// <summary>钟面时间（HH:mm:ss）；空 / 无法解析 → 空串。</summary>
    public static string Clock(string? iso) =>
        iso is not null && DateTimeOffset.TryParse(iso, out var t) ? t.LocalDateTime.ToString("HH:mm:ss") : string.Empty;
}
