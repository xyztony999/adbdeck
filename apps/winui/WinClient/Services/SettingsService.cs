// SettingsService——设置读取与 sidecar 日志路径（PageSpec §4.4：试点设置入口 = adb 路径只读 + sidecar 日志路径链接）。
// adb 路径来自 settings.get 的 ClientConfig.adbPath（null = 自动探测）；sidecar 日志 = 用户目录 logs/winui-sidecar.log（api-client-winui §2.1）。

using Adbdeck.WinClient.Models;

namespace Adbdeck.WinClient.Services;

public interface ISettingsService
{
    Task<SettingsInfo> GetAsync(CancellationToken cancellationToken = default);

    /// <summary>sidecar 日志文件路径（用户目录）。</summary>
    string SidecarLogPath { get; }

    /// <summary>sidecar 日志目录（设置页链接打开目录用）。</summary>
    string SidecarLogDirectory { get; }
}

public sealed class SettingsService : ISettingsService
{
    private readonly ISidecarClient _client;

    public SettingsService(ISidecarClient client)
    {
        _client = client;
    }

    public string SidecarLogDirectory
    {
        get
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            return Path.Combine(appData, "adbdeck", "logs");
        }
    }

    public string SidecarLogPath => Path.Combine(SidecarLogDirectory, "winui-sidecar.log");

    public async Task<SettingsInfo> GetAsync(CancellationToken cancellationToken = default) =>
        await _client.RequestAsync<SettingsInfo>("settings.get", null, cancellationToken).ConfigureAwait(false);
}
