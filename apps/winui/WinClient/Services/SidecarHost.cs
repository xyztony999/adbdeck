// SidecarHost——sidecar 子进程生命周期（api-client-winui §2 / PRD §4.4）。
//
// 启动：定位 Node 运行时（随包 <exeDir>/node/node.exe，开发期回退 PATH）→ 拉起 apps/winui/sidecar/sidecar.js --port 0
//       → 轮询读发现文件（100 ms × 50 次，启动超时 5 s）→ 得到 { port, token }。
// 复用：发现文件中的 pid 仍存活则不重复拉起（§2.3，防重复启动）；通道是否可用由 SidecarClient 重连兜底。
// 退出：客户端正常退出 kill 子进程树 + 删发现文件；sidecar 崩溃自动重启（最多 3 次，间隔 2 s），超出后上报告警。
// 安全：不监听端口、不 spawn adb（WC-02）——本类只 spawn node（sidecar 一处）。

using System.ComponentModel;
using System.Diagnostics;
using System.Text;

namespace Adbdeck.WinClient.Services;

/// <summary>子进程抽象（测试替换，WC-04：单测不起真 node）。</summary>
public interface IChildProcess : IDisposable
{
    int Id { get; }

    /// <summary>进程退出回调（宿主据此做崩溃重启）。</summary>
    event Action? Exited;

    /// <summary>终止进程（树）。</summary>
    void Kill();

    bool WaitForExit(int milliseconds);
}

/// <summary>进程启动器抽象（测试替换）。</summary>
public interface IProcessLauncher
{
    IChildProcess Start(ProcessStartInfo startInfo);
}

/// <summary>默认实现：真实 Process。</summary>
public sealed class ProcessLauncher : IProcessLauncher
{
    public IChildProcess Start(ProcessStartInfo startInfo)
    {
        var process = Process.Start(startInfo) ?? throw new InvalidOperationException($"无法启动进程：{startInfo.FileName}");
        return new RealChildProcess(process);
    }

    private sealed class RealChildProcess(Process process) : IChildProcess
    {
        private readonly Process _process = process;
        private bool _hooked;

        public int Id => _process.Id;

        public event Action? Exited;

        public void Kill()
        {
            try
            {
                if (!_process.HasExited)
                {
                    _process.Kill(entireProcessTree: true);
                }
            }
            catch (InvalidOperationException)
            {
                // 已退出
            }
            catch (System.ComponentModel.Win32Exception)
            {
                // 句柄失效
            }
        }

        public bool WaitForExit(int milliseconds) => _process.WaitForExit(milliseconds);

        public void Dispose()
        {
            HookExit();
            _process.Dispose();
        }

        private void HookExit()
        {
            if (_hooked)
            {
                return;
            }

            _hooked = true;
            _process.Exited += (_, _) => Exited?.Invoke();
            _process.EnableRaisingEvents = true;
            // 异步排空子进程 stdout/stderr，防止管道写满阻塞 sidecar（日志事实源在 sidecar 自己的文件，WC-05）
            _ = DrainAsync(_process.StandardOutput);
            _ = DrainAsync(_process.StandardError);
        }

        private static async Task DrainAsync(TextReader reader)
        {
            try
            {
                while (await reader.ReadLineAsync().ConfigureAwait(false) is not null)
                {
                    // 丢弃内容
                }
            }
            catch (IOException)
            {
                // 进程退出时管道关闭
            }
            catch (ObjectDisposedException)
            {
            }
        }
    }
}

public sealed class SidecarHostOptions
{
    /// <summary>发现文件路径（默认用户目录 hub-winui.json；测试注入临时目录，WC-04）。</summary>
    public Func<string> DiscoveryFilePath { get; init; } = SidecarDiscoveryFile.DefaultPath;

    /// <summary>sidecar.js 解析（默认随包 / 仓内回退）。</summary>
    public Func<string>? SidecarScriptPath { get; init; }

    /// <summary>node 可执行解析（默认随包 / PATH 回退）。</summary>
    public Func<string>? NodeExecutablePath { get; init; }

    /// <summary>发现文件轮询间隔（契约 100 ms）。</summary>
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromMilliseconds(100);

    /// <summary>发现文件轮询次数（契约 50 次 → 启动超时 5 s）。</summary>
    public int PollAttempts { get; init; } = 50;

    /// <summary>崩溃重启间隔（契约 2 s）。</summary>
    public TimeSpan RestartDelay { get; init; } = TimeSpan.FromSeconds(2);

    /// <summary>崩溃重启上限（契约 3 次）。</summary>
    public int MaxRestarts { get; init; } = 3;

    public IProcessLauncher? Launcher { get; init; }

    /// <summary>启动等待的节拍（测试注入零延迟）。</summary>
    public Func<TimeSpan, CancellationToken, Task>? Delay { get; init; }

    public Action<string>? Log { get; init; }

    /// <summary>发现文件里的 pid 是否真是 sidecar（缺省按「存活且进程名为 node」；测试注入）。</summary>
    public Func<int, bool>? IsSidecarProcess { get; init; }
}

/// <summary>sidecar 启动失败（Node 缺失 / 脚本缺失 / 发现文件超时）。</summary>
public sealed class SidecarStartupException : Exception
{
    public SidecarStartupException(string message) : base(message)
    {
    }
}

public sealed class SidecarHost : IAsyncDisposable
{
    private readonly SidecarHostOptions _options;
    private readonly IProcessLauncher _launcher;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;
    private readonly object _gate = new();
    private IChildProcess? _child;
    private bool _stopping;
    private int _restartCount;
    private Task _monitor = Task.CompletedTask;
    private CancellationTokenSource _lifetime = new();

    public SidecarHost(SidecarHostOptions? options = null)
    {
        _options = options ?? new SidecarHostOptions();
        _launcher = _options.Launcher ?? new ProcessLauncher();
        _delay = _options.Delay ?? ((t, ct) => Task.Delay(t, ct));
    }

    /// <summary>sidecar 进程意外退出（重启次数耗尽后仍退出时置位；横幅与自动重启继续）。</summary>
    public event Action<int>? RestartExhausted;

    /// <summary>解析 sidecar.js：随包 <exeDir>/sidecar/sidecar.js；开发期回退仓内 apps/winui/sidecar/sidecar.js。</summary>
    public static string ResolveSidecarScript()
    {
        var exeDir = AppContext.BaseDirectory;
        var packaged = Path.Combine(exeDir, "sidecar", "sidecar.js");
        if (File.Exists(packaged))
        {
            return packaged;
        }

        // 开发期：向上找仓根下的 apps/winui/sidecar/sidecar.js（bin/Debug/... → apps/winui）
        var dir = new DirectoryInfo(exeDir);
        for (var i = 0; i < 10 && dir is not null; i++)
        {
            var candidate = Path.Combine(dir.FullName, "apps", "winui", "sidecar", "sidecar.js");
            if (File.Exists(candidate))
            {
                return candidate;
            }

            dir = dir.Parent;
        }

        return packaged;
    }

    /// <summary>解析 Node：随包 <exeDir>/node/node.exe；开发期回退 PATH 各目录的 node.exe。</summary>
    public static string ResolveNodeExecutable()
    {
        var exeDir = AppContext.BaseDirectory;
        var packaged = Path.Combine(exeDir, "node", "node.exe");
        if (File.Exists(packaged))
        {
            return packaged;
        }

        var pathVariable = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
        foreach (var dir in pathVariable.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            try
            {
                var candidate = Path.Combine(dir, "node.exe");
                if (File.Exists(candidate))
                {
                    return candidate;
                }
            }
            catch (ArgumentException)
            {
                // PATH 中的非法目录项，跳过
            }
        }

        return "node.exe";
    }

    /// <summary>
    /// 启动 sidecar 并等待发现文件出现。发现文件中的 pid 仍存活时复用（不拉起新进程）。
    /// 抛 SidecarStartupException：Node 缺失 / 脚本缺失 / 轮询超时（5 s）。
    /// </summary>
    public async Task<SidecarEndpoint> StartAsync(CancellationToken cancellationToken = default)
    {
        // 复用优先于脚本检查：发现文件里的 pid 仍存活且确实是 node → 不重复拉起（§2.3），与脚本是否在位无关。
        // 只判「pid 存活」不够：Windows 很快就会复用 pid，陈旧发现文件 + 被别的进程复用的 pid 会让客户端
        // 把一个无关进程当成 sidecar 去复用，通道永远连不上（请求全部超时）。
        var isSidecar = _options.IsSidecarProcess ?? IsNodeProcess;
        var existing = SidecarDiscoveryFile.Read(_options.DiscoveryFilePath());
        if (existing?.Pid is { } pid && isSidecar(pid))
        {
            _options.Log?.Invoke($"SidecarHost：发现文件 pid={pid} 仍存活，复用现有 sidecar");
            return existing;
        }

        var script = _options.SidecarScriptPath?.Invoke() ?? ResolveSidecarScript();
        if (!File.Exists(script))
        {
            throw new SidecarStartupException(
                $"找不到 sidecar 脚本：{script}。sidecar 目录（apps/winui/sidecar/）未随包就位或尚未构建。");
        }

        var node = _options.NodeExecutablePath?.Invoke() ?? ResolveNodeExecutable();
        var startInfo = new ProcessStartInfo
        {
            FileName = node,
            Arguments = $"\"{script}\" --port 0",
            WorkingDirectory = Path.GetDirectoryName(script) ?? exeDirectorySafe(script),
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            // 重定向 stdin（匿名管道）：sidecar 看门狗的 watchParentPipe 由此武装（D-C4 双保险第二重）——
            // 客户端进程死亡 → 管道写端关闭 → sidecar 读到 EOF 立即自杀，不依赖 5 s 的 pid 轮询
            // （Windows 上父 pid 可能被复用导致 ESRCH 漏判，见 sidecar/lib/watchdog.js）。
            // 注意：stdin 保持打开不写不关；关闭动作只在 StopAsync kill 之后随 Process.Dispose 发生。
            RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };

        lock (_gate)
        {
            _stopping = false;
        }

        var child = _launcher.Start(startInfo);
        lock (_gate)
        {
            _child = child;
        }

        // 退出钩子：崩溃重启（监控循环）
        StartMonitor(child);

        var endpoint = await WaitForDiscoveryAsync(cancellationToken).ConfigureAwait(false);
        if (endpoint is null)
        {
            child.Kill();
            throw new SidecarStartupException(
                $"等待发现文件超时（{(int)(_options.PollInterval.TotalMilliseconds * _options.PollAttempts)} ms）：sidecar 未写出 {_options.DiscoveryFilePath()}。" +
                "查看 sidecar 日志定位启动失败原因。");
        }

        _options.Log?.Invoke($"SidecarHost：sidecar 就绪 port={endpoint.Port} pid={child.Id}");
        return endpoint;
    }

    /// <summary>停止：kill 子进程树 + 删发现文件（契约 §2.3「客户端正常退出」行）。</summary>
    public async Task StopAsync()
    {
        IChildProcess? child;
        lock (_gate)
        {
            _stopping = true;
            child = _child;
            _child = null;
            _restartCount = 0;
        }

        try
        {
            await _lifetime.CancelAsync().ConfigureAwait(false);
        }
        catch (ObjectDisposedException)
        {
            // 已释放
        }

        child?.Kill();
        if (child is not null && !child.WaitForExit(3000))
        {
            child.Kill();
        }

        child?.Dispose();
        TryDeleteDiscoveryFile();
        await Task.CompletedTask.ConfigureAwait(false);
    }

    public ValueTask DisposeAsync()
    {
        try
        {
            StopAsync().GetAwaiter().GetResult();
        }
        catch
        {
            // 退出清理不抛
        }

        _lifetime.Dispose();
        return ValueTask.CompletedTask;
    }

    /// <summary>轮询发现文件：100 ms × 50 次（可注入缩短用于测试）。</summary>
    private async Task<SidecarEndpoint?> WaitForDiscoveryAsync(CancellationToken ct)
    {
        for (var i = 0; i < _options.PollAttempts && !ct.IsCancellationRequested; i++)
        {
            var endpoint = SidecarDiscoveryFile.Read(_options.DiscoveryFilePath());
            if (endpoint is not null)
            {
                return endpoint;
            }

            await _delay(_options.PollInterval, ct).ConfigureAwait(false);
        }

        return SidecarDiscoveryFile.Read(_options.DiscoveryFilePath());
    }

    /// <summary>崩溃监控：意外退出 → 间隔 2 s 重启，最多 3 次；重启仍走完整启动（等待发现文件）。</summary>
    private void StartMonitor(IChildProcess child)
    {
        child.Exited += () =>
        {
            lock (_gate)
            {
                if (_stopping)
                {
                    return;
                }
            }

            _ = Task.Run(async () =>
            {
                int count;
                lock (_gate)
                {
                    if (_stopping || !ReferenceEquals(_child, child))
                    {
                        return;
                    }

                    count = ++_restartCount;
                }

                if (count > _options.MaxRestarts)
                {
                    _options.Log?.Invoke($"SidecarHost：sidecar 连续退出超过上限（{_options.MaxRestarts} 次），停止重启");
                    RestartExhausted?.Invoke(count - 1);
                    return;
                }

                _options.Log?.Invoke($"SidecarHost：sidecar 意外退出，{_options.RestartDelay.TotalSeconds:0}s 后第 {count} 次重启");
                try
                {
                    await _delay(_options.RestartDelay, _lifetime.Token).ConfigureAwait(false);
                    await StartAsync(_lifetime.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    // 正在停止
                }
                catch (SidecarStartupException ex)
                {
                    _options.Log?.Invoke($"SidecarHost：重启失败：{ex.Message}");
                    RestartExhausted?.Invoke(count);
                }
            });
        };
    }

    private void TryDeleteDiscoveryFile()
    {
        try
        {
            File.Delete(_options.DiscoveryFilePath());
        }
        catch (IOException)
        {
            // 文件残留由下次启动覆盖（§2.3）
        }
        catch (UnauthorizedAccessException)
        {
        }
    }

    private static bool IsProcessAlive(int pid)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            return !p.HasExited;
        }
        catch (ArgumentException)
        {
            return false;
        }
        catch (InvalidOperationException)
        {
            return false;
        }
    }

    /// <summary>默认的 sidecar 判定：pid 存活且进程名是 node（sidecar 一律由 node 运行）。读不到进程名（别的用户的进程等）不认。</summary>
    private static bool IsNodeProcess(int pid)
    {
        if (!IsProcessAlive(pid))
        {
            return false;
        }

        try
        {
            using var p = Process.GetProcessById(pid);
            return string.Equals(p.ProcessName, "node", StringComparison.OrdinalIgnoreCase);
        }
        catch (InvalidOperationException)
        {
            return false;
        }
        catch (Win32Exception)
        {
            return false;
        }
    }

    private static string exeDirectorySafe(string script) => Path.GetDirectoryName(script) ?? AppContext.BaseDirectory;
}
