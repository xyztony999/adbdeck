// 发现文件 hub-winui.json 的读取与解析（api-client-winui §2.2）：
// 路径 %APPDATA%/adbdeck/hub-winui.json（只读用户目录，WC-03）；内容 { port, token, pid, startedAt }。
// 解析语义对齐 packages/mcp-server/src/hub/frames.ts 的 parseDiscovery：端口 / token 非法返回 null；
// protocol 字段按 §2.2 可缺省（缺省视为 1），出现时必须等于 1（hub.json 同款语义，兼容 sidecar 两种写法）。

using System.Text.Json;

namespace Adbdeck.WinClient.Services;

/// <summary>发现文件内容：端口 + token（+ sidecar pid / 启动时间）。</summary>
public sealed record SidecarEndpoint(int Port, string Token, int? Pid = null, string? StartedAt = null);

public static class SidecarDiscoveryFile
{
    /// <summary>协议号（device-console-ipc §4.4.4：hub 通道帧协议 v1）。</summary>
    public const int ProtocolVersion = 1;

    /// <summary>帧上限 8 MB（契约 3.4.3，同 frames.ts HUB_FRAME_MAX_BYTES）。</summary>
    public const long FrameMaxBytes = 8 * 1024 * 1024;

    /// <summary>默认发现文件路径：%APPDATA%/adbdeck/hub-winui.json（win32；可注入改写供测试）。</summary>
    public static string DefaultPath()
    {
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        return Path.Combine(appData, "adbdeck", "hub-winui.json");
    }

    /// <summary>解析发现文件文本；非法内容返回 null（端口越界 / token 空 / protocol ≠ 1）。</summary>
    public static SidecarEndpoint? Parse(string text)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(text);
        }
        catch (JsonException)
        {
            return null;
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            if (root.TryGetProperty("protocol", out var protocol))
            {
                if (protocol.ValueKind != JsonValueKind.Number || !protocol.TryGetInt32(out var p) || p != ProtocolVersion)
                {
                    return null;
                }
            }

            if (!root.TryGetProperty("port", out var portEl)
                || portEl.ValueKind != JsonValueKind.Number
                || !portEl.TryGetInt32(out var port)
                || port < 1 || port > 65535)
            {
                return null;
            }

            if (!root.TryGetProperty("token", out var tokenEl) || tokenEl.ValueKind != JsonValueKind.String)
            {
                return null;
            }

            var token = tokenEl.GetString();
            if (string.IsNullOrEmpty(token))
            {
                return null;
            }

            int? pid = null;
            if (root.TryGetProperty("pid", out var pidEl) && pidEl.ValueKind == JsonValueKind.Number && pidEl.TryGetInt32(out var pidValue))
            {
                pid = pidValue;
            }

            string? startedAt = null;
            if (root.TryGetProperty("startedAt", out var atEl) && atEl.ValueKind == JsonValueKind.String)
            {
                startedAt = atEl.GetString();
            }

            return new SidecarEndpoint(port, token, pid, startedAt);
        }
    }

    /// <summary>读取发现文件；文件缺失 / 内容非法返回 null。</summary>
    public static SidecarEndpoint? Read(string path)
    {
        try
        {
            return Parse(File.ReadAllText(path));
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }
}
