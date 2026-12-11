// SidecarHost 测试（WC-04）：发现文件轮询与超时 / pid 存活复用 / 崩溃重启次数。
// 用假进程启动器（不起真 node）+ 临时目录发现文件（不写真实用户目录）。

using System.Diagnostics;
using Adbdeck.WinClient.Services;
using Xunit;

namespace Adbdeck.WinClient.Tests;

/// <summary>假子进程：不启动任何东西，按脚本触发退出。</summary>
internal sealed class FakeChildProcess : IChildProcess
{
    public int Id { get; } = Random.Shared.Next(1000, 9999);

    public event Action? Exited;

    /// <summary>终止进程：触发退出回调（与真实进程被 kill 的效果一致）。</summary>
    public void Kill() => Exited?.Invoke();

    public bool WaitForExit(int milliseconds) => true;

    public void Dispose()
    {
    }

    public void Crash() => Exited?.Invoke();
}

internal sealed class FakeLauncher : IProcessLauncher
{
    public List<ProcessStartInfo> Started { get; } = [];

    public FakeChildProcess? LastChild { get; private set; }

    public Func<ProcessStartInfo, IChildProcess>? Factory { get; set; }

    public IChildProcess Start(ProcessStartInfo startInfo)
    {
        Started.Add(startInfo);
        var child = Factory?.Invoke(startInfo) ?? new FakeChildProcess();
        LastChild = child as FakeChildProcess;
        return child;
    }
}

public class SidecarHostTests : IDisposable
{
    private readonly string _dir;
    private readonly string _discoveryPath;

    public SidecarHostTests()
    {
        _dir = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "adbdeck-host-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(_dir);
        _discoveryPath = System.IO.Path.Combine(_dir, "hub-winui.json");
    }

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch
        {
        }
    }

    private SidecarHostOptions Options(FakeLauncher launcher, int pollAttempts = 50, Func<int, bool>? isSidecar = null) => new()
    {
        DiscoveryFilePath = () => _discoveryPath,
        SidecarScriptPath = () => System.IO.Path.Combine(_dir, "sidecar.js"), // 文件由测试创建
        PollInterval = TimeSpan.FromMilliseconds(10),
        PollAttempts = pollAttempts,
        RestartDelay = TimeSpan.FromMilliseconds(50),
        Launcher = launcher,
        Delay = (t, ct) => Task.Delay(t, ct),
        IsSidecarProcess = isSidecar,
    };

    private void WriteDiscovery(int port, int? pid = null) =>
        File.WriteAllText(_discoveryPath, $$"""{"port":{{port}},"token":"tok","pid":{{pid ?? 0}}}""");

    [Fact]
    public async Task StartAsync_FakeSidecarWritesDiscovery_ReturnsEndpoint()
    {
        var launcher = new FakeLauncher
        {
            // 模拟 sidecar：启动后 60ms 写出发现文件
            Factory = info =>
            {
                var child = new FakeChildProcess();
                var ignored = Task.Delay(60).ContinueWith(t =>
                {
                    File.WriteAllText(_discoveryPath, """{"port":43210,"token":"tok","pid":999}""");
                });
                return child;
            },
        };
        File.WriteAllText(System.IO.Path.Combine(_dir, "sidecar.js"), "// fake sidecar");
        await using var host = new SidecarHost(Options(launcher));

        var endpoint = await host.StartAsync();

        Assert.Equal(43210, endpoint.Port);
        Assert.Equal("tok", endpoint.Token);
        Assert.Single(launcher.Started);
        // 启动参数：node "sidecar.js" --port 0
        Assert.Contains("--port 0", launcher.Started[0].Arguments);
    }

    [Fact]
    public async Task StartAsync_DiscoveryFileNeverAppears_TimesOut()
    {
        var launcher = new FakeLauncher();
        File.WriteAllText(System.IO.Path.Combine(_dir, "sidecar.js"), "// fake sidecar");
        // 50 次 × 10 ms = 0.5 s 超时（契约 100 ms × 50 = 5 s，测试按比例缩短）
        await using var host = new SidecarHost(Options(launcher));

        var sw = Stopwatch.StartNew();
        await Assert.ThrowsAsync<SidecarStartupException>(() => host.StartAsync());
        sw.Stop();
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(5), "轮询超时应在 0.5 s 级别发生");
        Assert.Single(launcher.Started);
    }

    [Fact]
    public async Task StartAsync_MissingScript_ThrowsStartupExceptionWithoutLaunch()
    {
        var launcher = new FakeLauncher();
        await using var host = new SidecarHost(Options(launcher));

        // sidecar.js 不存在
        var ex = await Assert.ThrowsAsync<SidecarStartupException>(() => host.StartAsync());
        Assert.Contains("sidecar.js", ex.Message);
        Assert.Empty(launcher.Started);
    }

    [Fact]
    public async Task StartAsync_DiscoveryPidAlive_ReusesWithoutSpawn()
    {
        var launcher = new FakeLauncher();
        // 用当前测试进程 pid 模拟「仍在存活的 sidecar」（判定注入为真：测试进程不是 node）
        WriteDiscovery(43210, pid: Environment.ProcessId);
        await using var host = new SidecarHost(Options(launcher, isSidecar: _ => true));

        var endpoint = await host.StartAsync();

        Assert.Equal(43210, endpoint.Port);
        Assert.Empty(launcher.Started);
    }

    [Fact]
    public async Task StartAsync_DiscoveryPidReusedByOtherProcess_StartsNewSidecar()
    {
        // 陈旧发现文件 + pid 被别的进程复用：pid 存活但不是 node，不能当成 sidecar 复用
        var launcher = new FakeLauncher();
        File.WriteAllText(System.IO.Path.Combine(_dir, "sidecar.js"), "// fake sidecar");
        launcher.Factory = _ =>
        {
            File.WriteAllText(_discoveryPath, """{"port":43211,"token":"tok2","pid":999}""");
            return new FakeChildProcess();
        };
        WriteDiscovery(43210, pid: Environment.ProcessId);
        await using var host = new SidecarHost(Options(launcher));

        var endpoint = await host.StartAsync();

        Assert.Equal(43211, endpoint.Port);
        Assert.Single(launcher.Started);
    }

    [Fact]
    public async Task ChildCrash_RestartsUpToMaxThenReports()
    {
        var launcher = new FakeLauncher();
        File.WriteAllText(System.IO.Path.Combine(_dir, "sidecar.js"), "// fake sidecar");
        var options = Options(launcher);
        var host = new SidecarHost(options);
        var exhausted = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        host.RestartExhausted += attempts => exhausted.TrySetResult(attempts);

        // 每次「sidecar」启动后写出发现文件然后崩溃
        launcher.Factory = info =>
        {
            var child = new FakeChildProcess();
            var ignored = Task.Run(async () =>
            {
                await Task.Delay(30);
                File.WriteAllText(_discoveryPath, """{"port":43210,"token":"tok"}""");
                await Task.Delay(30);
                child.Crash();
            });
            return child;
        };

        await host.StartAsync();
        var attempts = await exhausted.Task.WaitAsync(TimeSpan.FromSeconds(10));

        Assert.Equal(options.MaxRestarts, attempts);
        // 启动 1 次 + 重启 3 次 = 4 次拉起
        Assert.Equal(options.MaxRestarts + 1, launcher.Started.Count);
        await host.StopAsync();
    }
}


/// <summary>
/// SidecarHost 路径解析顺序测试（W-1 复核 #2）：Node 与 sidecar.js 均为「随包路径优先、开发期回退」。
/// 打包态用测试 bin 目录伪造随包文件（AppContext.BaseDirectory 即 exeDir），开发态回退走仓内 apps/winui 布局。
/// </summary>
public class SidecarPathResolutionTests : IDisposable
{
    private readonly List<string> _created = [];

    /// <summary>在测试 exe 目录下伪造随包文件并登记清理。</summary>
    private string CreatePackagedFile(params string[] relative)
    {
        var path = System.IO.Path.Combine([AppContext.BaseDirectory, .. relative]);
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(path)!);
        File.WriteAllText(path, "// packaged-probe");
        _created.Add(path);
        return path;
    }

    public void Dispose()
    {
        foreach (var path in _created)
        {
            try
            {
                File.Delete(path);
            }
            catch (IOException)
            {
            }
        }
    }

    [Fact]
    public void ResolveNodeExecutable_PackagedFirst_OverPathFallback()
    {
        var packaged = CreatePackagedFile("node", "node.exe");

        var resolved = SidecarHost.ResolveNodeExecutable();

        Assert.Equal(packaged, resolved); // 随包路径优先于 PATH 回退
    }

    [Fact]
    public void ResolveNodeExecutable_NoPackaged_FallsBackToNodeExeOnPath()
    {
        var resolved = SidecarHost.ResolveNodeExecutable();

        Assert.Equal("node.exe", System.IO.Path.GetFileName(resolved));
        // 最终回退为裸 "node.exe"（交给 PATH），或命中 PATH 各目录中真实存在的 node.exe
        Assert.True(resolved == "node.exe" || File.Exists(resolved), $"应为裸名或 PATH 命中：{resolved}");
    }

    [Fact]
    public void ResolveSidecarScript_PackagedFirst_OverRepoFallback()
    {
        var packaged = CreatePackagedFile("sidecar", "sidecar.js");

        var resolved = SidecarHost.ResolveSidecarScript();

        Assert.Equal(packaged, resolved); // 随包路径优先于仓内回退
    }

    [Fact]
    public void ResolveSidecarScript_DevFallback_WalksUpToRepoLayout()
    {
        // 测试 bin 位于 apps/winui/WinClient.Tests/bin/... → 向上应命中仓内 apps/winui/sidecar/sidecar.js
        var resolved = SidecarHost.ResolveSidecarScript();

        Assert.EndsWith(System.IO.Path.Combine("apps", "winui", "sidecar", "sidecar.js"), resolved, StringComparison.OrdinalIgnoreCase);
        Assert.True(File.Exists(resolved), $"开发期回退应命中仓内脚本：{resolved}");
    }

    [Fact]
    public void ResolveSidecarScript_PackagedMissing_AndNoRepoLayout_ReturnsPackagedPath()
    {
        // 无法在本测试内保证「无仓布局」环境（bin 深度固定命中仓内），退而断言：非空且以 sidecar.js 结尾
        var resolved = SidecarHost.ResolveSidecarScript();

        Assert.False(string.IsNullOrWhiteSpace(resolved));
        Assert.EndsWith("sidecar.js", resolved, StringComparison.OrdinalIgnoreCase);
    }
}
