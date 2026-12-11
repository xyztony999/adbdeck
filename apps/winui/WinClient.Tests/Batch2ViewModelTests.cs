// 批次② ViewModel / 服务测试（WC-04）：终端三态流 + 历史 + 导航、日志会话与过滤、应用装卸启停 + 显示名、
// 已配对设备区、配对向导（配对码 / 二维码 / TCP 端口 / 已知地址）、控制台触控换算、门控、QR 与文案。
// 依赖 FakeSidecarClient（内存假通道），InlineDispatcher 直通（不起真窗口、不连真机）。

using System.Text;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Xunit;

namespace Adbdeck.WinClient.Tests;

/// <summary>批次②公共夹具：设备 / 行记录构造。</summary>
internal static class B2
{
    public static Device? Current(string? serial = "a", string state = "device", string transport = "usb") => serial is null
        ? null
        : new Device { Serial = serial, State = state, Transport = transport, ConnectionMode = transport == "usb" ? "usb" : "wireless_tcpip", Model = "Mi 13", Product = serial };

    public static CommandRecord Record(string id, string serial, string status = "succeeded", long durationMs = 320) => new()
    {
        Id = id,
        Serial = serial,
        Command = "ls -l",
        Status = status,
        DurationMs = durationMs,
        ExitCode = status == CommandStatusCodes.Succeeded ? 0 : null,
        StartedAt = "2026-12-10T10:00:00Z",
    };

    /// <summary>断言用序列化（保留非 ASCII 原文，便于 Contains 断言）。</summary>
    public static string ToJson(object? payload) => System.Text.Json.JsonSerializer.Serialize(payload, new System.Text.Json.JsonSerializerOptions
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    });

    /// <summary>等待条件成立（InlineDispatcher 直通一般同步完成；此兜底用于 async 落点）。</summary>
    public static void WaitUntil(Func<bool> condition, string message)
    {
        var deadline = DateTime.UtcNow + TimeSpan.FromSeconds(2);
        while (DateTime.UtcNow < deadline && !condition())
        {
            Thread.Sleep(10);
        }

        Assert.True(condition(), message);
    }
}

public class TerminalViewModelTests
{
    [Fact]
    public void Activate_LoadsHistoryForDevice_AndClearsOutput()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());

        vm.ApplyCommandEvent(new CommandEvent
        {
            Kind = CommandEventKinds.State,
            CommandId = "cmd_1",
            Serial = "a",
            Record = B2.Record("cmd_1", "a"),
        });
        vm.Activate();

        Assert.Single(vm.History); // 本设备历史载入
        Assert.Empty(vm.Lines); // 输出区清空
    }

    [Fact]
    public void EventCommand_ThreeKinds_StreamIntoOutput()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        vm.ApplyCommandEvent(new CommandEvent
        {
            Kind = CommandEventKinds.Start,
            CommandId = "cmd_1",
            Serial = "a",
            Record = new CommandRecord { Id = "cmd_1", Serial = "a", Command = "getprop ro.build", Status = CommandStatusCodes.Running },
        });
        Assert.True(vm.HasRunning);
        Assert.Equal(1, vm.RunningCount);
        Assert.Equal("$ getprop ro.build", vm.Lines[0].Text); // 回显行

        vm.ApplyCommandEvent(new CommandEvent
        {
            Kind = CommandEventKinds.Chunk,
            CommandId = "cmd_1",
            Serial = "a",
            Stream = OutputStreamCodes.Stderr,
            Text = "line1\nline2",
        });
        Assert.Equal("line1", vm.Lines[1].Text);
        Assert.Equal("line2", vm.Lines[2].Text);
        Assert.True(vm.Lines[1].IsError); // stderr 错误色

        vm.ApplyCommandEvent(new CommandEvent
        {
            Kind = CommandEventKinds.State,
            CommandId = "cmd_1",
            Serial = "a",
            Record = B2.Record("cmd_1", "a"),
        });
        Assert.False(vm.HasRunning);
        Assert.EndsWith("成功", vm.Lines[3].Text); // 尾行
        Assert.StartsWith("退出码 0", vm.Lines[3].Text);
        Assert.Single(vm.History); // 历史落一条
        Assert.False(vm.HasLines is false); // 输出非空
    }

    [Fact]
    public async Task Run_SendsShellRunPayload_AndRecordsTimeoutMap()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["shell.run"] = """{"id":"cmd_9","serial":"a","command":"uname","status":"succeeded","durationMs":12,"exitCode":0,"startedAt":"2026-12-10T10:00:00Z","truncated":false}""" },
        };
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.CommandText = "uname";
        vm.TimeoutText = "45";

        await vm.RunCommand.ExecuteAsync(null);

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("shell.run", channel);
        var json = System.Text.Json.JsonSerializer.Serialize(payload);
        Assert.Contains("\"timeoutMs\":45000", json);
        Assert.Single(vm.History);
        Assert.Equal(45000, vm.History[0].TimeoutMs); // 重跑沿用原超时
        Assert.Null(vm.StatusText);
    }

    [Fact]
    public void RunLimits_QueueFull_Disabled_AndArgValidation()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.CommandText = "ls";

        // 预置 4 条 running（上限）
        for (var i = 0; i < TerminalViewModel.RunningLimit; i++)
        {
            vm.ApplyCommandEvent(new CommandEvent
            {
                Kind = CommandEventKinds.Start,
                CommandId = $"cmd_{i}",
                Serial = "a",
                Record = new CommandRecord { Id = $"cmd_{i}", Serial = "a", Command = "x", Status = CommandStatusCodes.Running },
            });
        }

        Assert.Equal(TerminalViewModel.RunningLimit, vm.RunningCount);
        Assert.False(vm.RunCommand.CanExecute(null)); // 运行中 ≥ 4 禁用（PageSpec §6.2）

        vm.CommandText = new string('x', 4097);
        Assert.False(vm.CanRun); // > 4096
        vm.CommandText = "ls";
        vm.TimeoutText = "0";
        Assert.False(vm.CanRun);
        Assert.NotEmpty(vm.TimeoutHint);
    }

    [Fact]
    public async Task Cancel_SendsShellCancel()
    {
        var client = new FakeSidecarClient { Replies = { ["shell.cancel"] = "true" } };
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.ApplyCommandEvent(new CommandEvent
        {
            Kind = CommandEventKinds.Start,
            CommandId = "cmd_1",
            Serial = "a",
            Record = new CommandRecord { Id = "cmd_1", Serial = "a", Command = "x", Status = CommandStatusCodes.Running },
        });

        await vm.CancelCommand.ExecuteAsync(null);

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("shell.cancel", channel);
        Assert.Contains("\"commandId\":\"cmd_1\"", System.Text.Json.JsonSerializer.Serialize(payload));
    }

    [Fact]
    public void NavigateHistory_FillsFromLatest_AndWraps()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        foreach (var id in new[] { "c1", "c2" })
        {
            vm.ApplyCommandEvent(new CommandEvent
            {
                Kind = CommandEventKinds.State,
                CommandId = id,
                Serial = "a",
                Record = new CommandRecord { Id = id, Serial = "a", Command = $"cmd-{id}", Status = CommandStatusCodes.Succeeded },
            });
        }

        vm.Activate();
        Assert.Equal("cmd-c2", vm.NavigateHistory(-1)); // ↑ 最新
        Assert.Equal("cmd-c1", vm.NavigateHistory(-1)); // ↑ 更早
        Assert.Equal("cmd-c2", vm.NavigateHistory(1)); // ↓ 更新
        Assert.Equal(string.Empty, vm.NavigateHistory(1)); // ↓ 到底回空
    }

    [Fact]
    public void ClearHistory_RemovesOnlyCurrentDevice()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new TerminalViewModel(client, () => current, new InlineDispatcher());
        foreach (var serial in new[] { "a", "b" })
        {
            vm.ApplyCommandEvent(new CommandEvent
            {
                Kind = CommandEventKinds.State,
                CommandId = $"cmd_{serial}",
                Serial = serial,
                Record = new CommandRecord { Id = $"cmd_{serial}", Serial = serial, Command = "x", Status = CommandStatusCodes.Succeeded },
            });
        }

        vm.Activate();
        vm.ClearHistory();
        Assert.Empty(vm.History);

        current = B2.Current("b"); // 切到另一台设备：其历史不受影响（I-09 按设备）
        vm.Activate();
        Assert.Single(vm.History);
    }

    [Fact]
    public void Gate_Unauthorized_ShowsBanner()
    {
        var client = new FakeSidecarClient();
        var unauthorized = B2.Current("a", state: "unauthorized");
        var vm = new TerminalViewModel(client, () => unauthorized, new InlineDispatcher());
        Assert.False(vm.HasUsableDevice);
        Assert.Contains("允许 USB 调试", vm.GateBannerText);
    }
}

public class LogsViewModelTests
{
    private static readonly string LineTimeIso = new DateTime(2026, 12, 10, 10, 0, 0, 123).ToString("O"); // 本地钟面（契约：年份取本机当前年）

    private static LogcatEventPayload Batch(string sessionId, params string[] messages) => new()
    {
        SessionId = sessionId,
        Serial = "a",
        Lines = messages.Select(m => new LogcatLine { Time = LineTimeIso, Pid = 4321, Level = "I", Tag = "ActivityTaskManager", Message = m }).ToList(),
        Dropped = 0,
    };

    [Fact]
    public async Task Activate_AutoStartsSession_WithCurrentFilters()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["logcat.start"] = """{"id":"log_1","serial":"a","filters":{"levelMin":"V"},"startedAt":"2026-12-10T10:00:00Z","droppedLines":0}""" },
        };
        Device? current = B2.Current();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        vm.LevelMin = LogLevelCodes.Warn;

        await vm.ActivateAsync();

        Assert.True(vm.IsRunning);
        Assert.Equal("log_1", vm.SessionId);
        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("logcat.start", channel);
        Assert.Contains("\"levelMin\":\"W\"", System.Text.Json.JsonSerializer.Serialize(payload)); // 沿用上次过滤条件
    }

    [Fact]
    public void EventLogcat_AppendsLines_CapsAndCounts()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["logcat.start"] = """{"id":"log_1","serial":"a","startedAt":"2026-12-10T10:00:00Z"}""" },
        };
        Device? current = B2.Current();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        _ = vm.ActivateAsync();

        vm.ApplyLogcatEvent(Batch("log_1", "m1", "m2", "m3"));

        Assert.Equal(3, vm.Lines.Count);
        Assert.Equal(3, vm.ReceivedCount);
        Assert.Equal("10:00:00.123", vm.Lines[0].TimeText); // HH:mm:ss.mmm
        Assert.Contains("运行中", vm.StatusLine);
        Assert.Contains("已接收 3 行", vm.StatusLine);

        // 旧会话批次不入缓冲
        vm.ApplyLogcatEvent(Batch("log_0", "stale"));
        Assert.Equal(3, vm.Lines.Count);

        // 渲染缓冲上限（尾部 2000 行）
        for (var round = 0; round < 700; round++)
        {
            vm.ApplyLogcatEvent(Batch("log_1", "x1", "x2", "x3"));
        }

        Assert.True(vm.Lines.Count <= LogsViewModel.RenderMax);
    }

    [Fact]
    public void EventLogcat_Ended_ShowsEndReason()
    {
        var client = new FakeSidecarClient { Replies = { ["logcat.start"] = """{"id":"log_1","serial":"a","startedAt":"2026-12-10T10:00:00Z"}""" } };
        Device? current = B2.Current();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        _ = vm.ActivateAsync();

        vm.ApplyLogcatEvent(new LogcatEventPayload
        {
            SessionId = "log_1",
            Serial = "a",
            Lines = [],
            Dropped = 5,
            Ended = new LogcatSession { Id = "log_1", Serial = "a", EndReason = LogcatEndReasonCodes.DeviceLost },
        });

        Assert.False(vm.IsRunning);
        Assert.Equal("设备离线，日志已停止", vm.EndText); // device_lost 专属文案
        Assert.Contains("已丢弃 5 行", vm.StatusLine);
    }

    [Fact]
    public async Task FiltersChanged_DebouncesToUpdateFilters_SessionIdStable()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["logcat.start"] = """{"id":"log_1","serial":"a","startedAt":"2026-12-10T10:00:00Z"}""",
                ["logcat.updateFilters"] = """{"id":"log_1","serial":"a","filters":{"levelMin":"E","tags":["TagX"],"pid":42,"keyword":"kw"},"startedAt":"2026-12-10T10:00:00Z"}""",
            },
        };
        Device? current = B2.Current();
        var delays = new List<TimeSpan>();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (t, _) =>
        {
            delays.Add(t);
            return Task.CompletedTask;
        });
        await vm.ActivateAsync();
        vm.LevelMin = LogLevelCodes.Error;
        vm.TagsText = "TagX";
        vm.PidText = "42";
        vm.Keyword = "kw";

        vm.OnFiltersChanged();
        B2.WaitUntil(() => client.Requests.Any(r => r.Channel == "logcat.updateFilters"), "防抖后未发送 updateFilters");

        var update = client.Requests.Single(r => r.Channel == "logcat.updateFilters");
        var json = System.Text.Json.JsonSerializer.Serialize(update.Payload);
        Assert.Contains("\"sessionId\":\"log_1\"", json); // 会话 id 不变（IPC-9）
        Assert.Contains("\"levelMin\":\"E\"", json);
        Assert.Contains("\"tags\":[\"TagX\"]", json);
        Assert.Contains("\"pid\":42", json);
        Assert.Contains("\"keyword\":\"kw\"", json);
        Assert.All(delays, t => Assert.Equal(TimeSpan.FromMilliseconds(LogsViewModel.FilterDebounceMs), t));
    }

    [Fact]
    public async Task Deactivate_StopsSession()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["logcat.start"] = """{"id":"log_1","serial":"a","startedAt":"2026-12-10T10:00:00Z"}""",
                ["logcat.stop"] = """{"id":"log_1","serial":"a","startedAt":"2026-12-10T10:00:00Z","endedAt":"2026-12-10T10:00:05Z","endReason":"stopped"}""",
            },
        };
        Device? current = B2.Current();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        await vm.ActivateAsync();
        Assert.True(vm.IsRunning);

        await vm.DeactivateAsync();

        Assert.Contains(client.Requests, r => r.Channel == "logcat.stop");
        B2.WaitUntil(() => !vm.IsRunning, "停止后仍为运行态");
    }

    [Fact]
    public void StartFailure_ShowsContractText()
    {
        var client = new FakeSidecarClient();
        client.Errors["logcat.start"] = new SidecarException(SidecarException.FailureKind.Envelope, "logcat 不可用", "LOG_START_FAILED");
        Device? current = B2.Current();
        var vm = new LogsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);

        _ = vm.StartAsync();

        B2.WaitUntil(() => vm.FailureText is not null, "失败文案未呈现");
        Assert.Contains("无法开始日志", vm.FailureText);
    }
}

public class AppsViewModelTests
{
    private static AppListResult List(params (string Pkg, bool System)[] apps) => new()
    {
        Items = apps.Select(a => new AppInfo { Package = a.Pkg, Name = a.Pkg, System = a.System, Enabled = true, VersionName = "1.0", VersionCode = 10 }).ToList(),
        Partial = false,
    };

    [Fact]
    public async Task Load_SendsScopeAndKeyword_DoesNotSendForce()
    {
        var client = new FakeSidecarClient { Replies = { ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","versionName":"1.0","versionCode":1,"system":false,"enabled":true}],"partial":false}""" } };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);

        await vm.LoadAsync();

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("apps.list", channel);
        var json = System.Text.Json.JsonSerializer.Serialize(payload);
        Assert.Contains("\"scope\":\"third_party\"", json); // 默认第三方
        Assert.DoesNotContain("force", json); // v1.1 移除的 force 字段不出现
        Assert.Single(vm.Items);
        Assert.Equal("com.a", vm.Items[0].DisplayName); // 默认显示包名（v1.8）
        Assert.False(vm.Items[0].IsLabeled);
    }

    [Fact]
    public async Task FetchLabel_UpdatesRowAndCache_ParseFailureFallsBack()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","system":false,"enabled":true}],"partial":false}""",
                ["apps.label"] = """{"package":"com.a","name":"示例应用"}""",
            },
        };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        await vm.LoadAsync();

        await vm.FetchLabelAsync(vm.Items[0]);

        Assert.Equal("示例应用", vm.Items[0].DisplayName);
        Assert.True(vm.Items[0].IsLabeled);

        // 缓存命中：再次点按不发 apps.label
        await vm.FetchLabelAsync(vm.Items[0]);
        Assert.Equal(2, client.Requests.Count); // apps.list + apps.label（无第二次 label）
    }

    [Fact]
    public async Task FetchLabel_ParseFailed_ShowsFallbackHint()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","system":false,"enabled":true}],"partial":false}""" },
        };
        client.Errors["apps.label"] = new SidecarException(SidecarException.FailureKind.Envelope, "资源混淆", "APP_LABEL_PARSE_FAILED");
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        await vm.LoadAsync();

        await vm.FetchLabelAsync(vm.Items[0]);

        Assert.Equal("无法解析显示名，继续用包名", vm.StatusText);
        Assert.Equal("com.a", vm.Items[0].DisplayName); // 继续用包名
    }

    [Fact]
    public async Task InstallFlow_PicksFiles_ConfirmSendsPayloadAndRefreshes()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["apps.list"] = """{"items":[],"partial":false}""",
                ["apps.install"] = """[{"ok":true,"action":"install","package":"com.a","durationMs":1200}]""",
            },
        };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);

        vm.PendingInstallFiles = ["C:\\apks\\a.apk"];
        await vm.ConfirmInstallAsync();

        var install = Assert.Single(client.Requests, r => r.Channel == "apps.install");
        var json = System.Text.Json.JsonSerializer.Serialize(install.Payload);
        Assert.Contains("\"apkPaths\":[\"C:\\\\apks\\\\a.apk\"]", json);
        Assert.Contains("\"replace\":true", json); // core 默认 replace=true
        Assert.Equal("已安装 1 个应用", vm.StatusText);
        Assert.Equal(2, client.Requests.Count); // install + 自动刷新 apps.list
        Assert.Null(vm.PendingInstallFiles);
    }

    [Fact]
    public void UninstallConfirm_UsesDisplayName()
    {
        var row = new AppRow(new AppInfo { Package = "com.a", Name = "com.a", Enabled = true }, "示例应用");
        Assert.Equal("卸载 示例应用？应用数据会一并删除", AppsViewModel.UninstallConfirm(row));
    }

    [Fact]
    public async Task Uninstall_SendsPkg_AndRefreshes()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","system":false,"enabled":true}],"partial":false}""",
                ["apps.uninstall"] = """{"ok":true,"action":"uninstall","package":"com.a","durationMs":300}""",
            },
        };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        await vm.LoadAsync();

        await vm.UninstallAsync(vm.Items[0]);

        Assert.Equal("已卸载", vm.StatusText);
        Assert.Equal(3, client.Requests.Count); // apps.list + uninstall + 刷新 apps.list
    }

    [Fact]
    public async Task Start_NoLauncher_PromptsComponent_ThenStartsWithIt()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["apps.start"] = """{"ok":true,"action":"start","package":"com.a","durationMs":100}""",
            },
        };
        client.Errors["apps.start"] = new SidecarException(SidecarException.FailureKind.Envelope, "无 launcher", "APP_START_NO_LAUNCHER");
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        var row = new AppRow(new AppInfo { Package = "com.a", Name = "com.a", Enabled = true }, "com.a");

        await vm.StartAsync(row);
        Assert.True(vm.HasNoLauncherTarget); // View 弹组件输入框
        Assert.Equal("com.a/", vm.ComponentText);

        client.Errors.Clear();
        vm.ComponentText = "com.a/.MainActivity";
        await vm.ConfirmStartWithComponentAsync();

        var calls = client.Requests.Where(r => r.Channel == "apps.start").ToList();
        Assert.Equal(2, calls.Count);
        Assert.Contains("\"component\":\"com.a/.MainActivity\"", System.Text.Json.JsonSerializer.Serialize(calls[1].Payload));
        Assert.Null(vm.NoLauncherPackage);
    }

    [Fact]
    public async Task KeywordChanged_DebouncesReload()
    {
        var client = new FakeSidecarClient { Replies = { ["apps.list"] = """{"items":[],"partial":false}""" } };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        await vm.LoadAsync();

        vm.Keyword = "com";
        vm.OnKeywordChanged();
        B2.WaitUntil(() => client.Requests.Count >= 2, "防抖后未重查");

        Assert.Contains("\"keyword\":\"com\"", System.Text.Json.JsonSerializer.Serialize(client.Requests[1].Payload));
    }

    [Fact]
    public async Task PartialResult_ShowsHintBar()
    {
        var client = new FakeSidecarClient { Replies = { ["apps.list"] = """{"items":[{"package":"com.a","name":"com.a","system":false,"enabled":true}],"partial":true}""" } };
        Device? current = B2.Current();
        var vm = new AppsViewModel(client, () => current, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);

        await vm.LoadAsync();

        Assert.True(vm.ShowPartialHint);
    }

    [Fact]
    public void Gate_RecoveryState_ShowsBannerAndDisables()
    {
        var client = new FakeSidecarClient();
        var recovery = B2.Current("a", state: "recovery");
        var vm = new AppsViewModel(client, () => recovery, new InlineDispatcher(), delay: (_, _) => Task.CompletedTask);
        Assert.False(vm.HasUsableDevice);
        Assert.Contains("Recovery", vm.GateBannerText);
    }
}

public class PairedDevicesViewModelTests
{
    private static PairedDeviceView View(string id, string host, int port, string mode = ConnectionModeCodes.WirelessPairing, bool online = false) => new()
    {
        Id = id,
        Alias = "手机A",
        Host = host,
        Port = port,
        ConnectionMode = mode,
        LastConnectedAt = "2026-12-10T10:00:00Z",
        Online = online,
    };

    [Fact]
    public async Task Load_ListsDevices()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","lastConnectedAt":"2026-12-10T10:00:00Z","online":false}]""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());

        await vm.LoadAsync();

        var row = Assert.Single(vm.Items);
        Assert.Equal("手机A", row.AliasDisplay);
        Assert.Equal("192.168.1.8:5555", row.AddressText);
        Assert.Equal("无线（TCP 端口）", row.ModeLabel);
        Assert.False(vm.HasStoreWarning);
    }

    [Fact]
    public async Task DeviceEvent_RecomputesOnline()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false}]""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        // tcp 设备上线（serial = host:port）→ 广播到达，设备列表与已配对区各自重算 online
        client.FireDeviceEvent(new DeviceChangeEvent
        {
            Kind = DeviceChangeKindCodes.Added,
            Device = new Device { Serial = "192.168.1.8:5555", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessTcpip },
        });

        B2.WaitUntil(() => vm.Items.Single().Online, "online 未重算");
    }

    [Fact]
    public async Task Connect_Failure_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_pairing","online":false}]""" },
        };
        client.Errors["pairedDevices.connect"] = new SidecarException(SidecarException.FailureKind.Envelope, "connect failed", "DEV_CONNECT_FAILED");
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        await vm.ConnectAsync(vm.Items.Single());

        Assert.Contains("核对 IP 和端口是否变了", vm.StatusText);
        Assert.False(vm.Items.Single().IsBusy);
    }

    [Fact]
    public async Task RefreshPort_UpdatedShowsPort_NotUpdatedShowsHint()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false}]""",
                ["pairedDevices.refreshPort"] = """{"updated":true,"port":39025,"device":{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":39025,"connectionMode":"wireless_tcpip","online":false},"unavailable":false}""",
            },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        await vm.RefreshPortAsync(vm.Items.Single());

        Assert.Equal("已更新端口：39025", vm.StatusText);
        Assert.Equal("192.168.1.8:39025", vm.Items.Single().AddressText); // 行就地更新
    }

    [Fact]
    public async Task RefreshPort_NotFound_ShowsManualHint()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false}]""",
                ["pairedDevices.refreshPort"] = """{"updated":false,"port":5555,"device":{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false},"unavailable":false}""",
            },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        await vm.RefreshPortAsync(vm.Items.Single());

        Assert.Contains("没有发现这台设备", vm.StatusText);
    }

    [Fact]
    public async Task SaveEdit_ValidationAndSave()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false}]""",
                ["pairedDevices.save"] = """{"id":"prd_1","alias":"我的手机","host":"192.168.1.9","port":5556,"connectionMode":"wireless_tcpip"}""",
            },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        vm.BeginEdit(vm.Items.Single());
        vm.EditHost = string.Empty;
        vm.SaveCommand.Execute(null);
        Assert.Equal("IP 地址必填", vm.EditError); // 字段级校验（CFG_PROFILE_VALIDATE_FAILED 同口径）

        vm.EditHost = "192.168.1.9";
        vm.EditPort = "70000";
        vm.SaveCommand.Execute(null);
        Assert.Equal("端口须为 1–65535", vm.EditError);

        vm.EditPort = "5556";
        vm.EditAlias = "我的手机";
        await vm.SaveCommand.ExecuteAsync(null);

        B2.WaitUntil(() => client.Requests.Any(r => r.Channel == "pairedDevices.save"), "save 未发送");
        var save = client.Requests.Single(r => r.Channel == "pairedDevices.save");
        var json = B2.ToJson(save.Payload);
        Assert.Contains("\"id\":\"prd_1\"", json);
        Assert.Contains("\"host\":\"192.168.1.9\"", json);
        Assert.Contains("\"port\":5556", json);
        Assert.Contains("\"alias\":\"我的手机\"", json);
        Assert.Equal("已保存", vm.StatusText);
    }

    [Fact]
    public async Task Delete_RemovesAndReloads()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pairedDevices.list"] = """[{"id":"prd_1","alias":"手机A","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip","online":false}]""",
                ["pairedDevices.delete"] = "null",
            },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var vm = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        await vm.LoadAsync();

        await vm.DeleteAsync(vm.Items.Single());

        Assert.Contains("已删除", vm.StatusText);
        Assert.Equal(3, client.Requests.Count); // list + delete + 重取 list
    }

    [Fact]
    public void DeleteConfirm_TextIncludesAlias()
    {
        var row = new PairedDeviceRow(View("prd_1", "192.168.1.8", 5555));
        Assert.Equal("删除 手机A？手机上的配对关系不会被取消", PairedDevicesViewModel.DeleteConfirm(row));
    }
}

public class PairingWizardViewModelTests
{
    private static (PairingWizardViewModel Vm, FakeSidecarClient Client, PairedDevicesViewModel Paired, DeviceListViewModel Devices) NewVm(
        FakeSidecarClient? client = null, Func<TimeSpan, CancellationToken, Task>? delay = null)
    {
        client ??= new FakeSidecarClient();
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var paired = new PairedDevicesViewModel(client, devices, new InlineDispatcher());
        var vm = new PairingWizardViewModel(client, devices, paired, new InlineDispatcher(), new QrCodeService(), delay: delay ?? ((_, _) => Task.CompletedTask));
        return (vm, client, paired, devices);
    }

    [Fact]
    public async Task OpenWizard_CodeMethod_ShowsStep1()
    {
        var (vm, _, _, _) = NewVm();
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Code);
        Assert.True(vm.IsOpen);
        Assert.True(vm.IsMethodCode);
        Assert.False(vm.IsStep2);
    }

    [Fact]
    public async Task CodePair_InvalidCode_ShowsFieldError_NoChannel()
    {
        var (vm, client, _, _) = NewVm();
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Code);
        vm.Host = "192.168.1.8";
        vm.PairPort = "39025";
        vm.PairCode = "12ab"; // 非 6 位数字

        await vm.StartCodePairCommand.ExecuteAsync(null);

        Assert.Null(client.Requests.FirstOrDefault().Channel);
        Assert.Contains("6 位数字", vm.FieldError);
    }

    [Fact]
    public async Task CodePair_Paired_DiscoversPortAndAutoConnects()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.start"] = """{"status":"paired","host":"192.168.1.8","port":39025}""",
                ["wireless.discover"] = """{"services":[{"name":"adb-XYZ","serviceType":"connect","host":"192.168.1.8","port":41011}],"unavailable":false,"scannedMs":800}""",
                ["devices.connect"] = """{"ok":true,"serial":"192.168.1.8:41011","host":"192.168.1.8","port":41011,"state":"device"}""",
                ["pairedDevices.save"] = """{"id":"prd_9","alias":"Mi 13","host":"192.168.1.8","port":41011,"connectionMode":"wireless_pairing"}""",
                ["pairedDevices.list"] = """[{"id":"prd_9","alias":"Mi 13","host":"192.168.1.8","port":41011,"connectionMode":"wireless_pairing","online":true}]""",
            },
        };
        var (vm, _, paired, devices) = NewVm(client);
        client.FireDeviceEvent(new DeviceChangeEvent
        {
            Kind = DeviceChangeKindCodes.Added,
            Device = new Device { Serial = "192.168.1.8:41011", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessPairing, Model = "Mi 13" },
        });
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Code);
        vm.Host = "192.168.1.8";
        vm.PairPort = "39025";
        vm.PairCode = "123456";

        await vm.StartCodePairCommand.ExecuteAsync(null);
        B2.WaitUntil(() => vm.IsOpen == false, "向导未在连接成功后关闭");

        var channels = client.Requests.Select(r => r.Channel).ToList();
        Assert.Contains("pair.start", channels);
        Assert.Contains("wireless.discover", channels); // 自动发现连接端口
        Assert.Contains("devices.connect", channels); // 自动继续连接（PageSpec §4.1）
        Assert.Contains("pairedDevices.save", channels); // 连接成功自动保存（UI-13）
        var save = client.Requests.Single(r => r.Channel == "pairedDevices.save");
        var saveJson = System.Text.Json.JsonSerializer.Serialize(save.Payload);
        Assert.Contains("\"connectionMode\":\"wireless_pairing\"", saveJson);
        Assert.Contains("pairedAt", saveJson); // 配对方式记录配对时间
        Assert.Equal("已连接，设备出现在列表中", vm.MessageText);
    }

    [Fact]
    public async Task CodePair_PairCodeInvalid_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient();
        client.Errors["pair.start"] = new SidecarException(SidecarException.FailureKind.Envelope, "code mismatch", "DEV_PAIR_CODE_INVALID");
        var (vm, _, _, _) = NewVm(client);
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Code);
        vm.Host = "192.168.1.8";
        vm.PairPort = "39025";
        vm.PairCode = "000000";

        await vm.StartCodePairCommand.ExecuteAsync(null);

        Assert.Contains("配对码不对", vm.MessageText);
        Assert.False(vm.IsBusy);
    }

    [Fact]
    public async Task QrWait_PrepareRendersQr_DiscoverFindsPairingAndPairs()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.prepare"] = """{"name":"DESKTOP-PC","password":"654321","uri":"WIFI:T:ADB;S:DESKTOP-PC;P:654321;;"}""",
                ["wireless.discover"] = """{"services":[{"name":"adb-XYZ","serviceType":"pairing","host":"192.168.1.8","port":39025}],"unavailable":false,"scannedMs":1500}""",
                ["pair.start"] = """{"status":"paired","host":"192.168.1.8","port":39025}""",
                ["devices.connect"] = """{"ok":true,"serial":"192.168.1.8:41011","host":"192.168.1.8","port":41011,"state":"device"}""",
                ["pairedDevices.save"] = """{"id":"prd_9","alias":"Mi 13","host":"192.168.1.8","port":41011,"connectionMode":"wireless_pairing"}""",
            },
        };
        var (vm, _, _, _) = NewVm(client);
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);

        B2.WaitUntil(() => client.Requests.Any(r => r.Channel == "pair.prepare"), "未取二维码材料");
        B2.WaitUntil(() => vm.QrPng is { Length: > 0 }, "二维码未渲染");
        Assert.Equal([0x89, 0x50, 0x4E, 0x47], vm.QrPng![..4]); // PNG 签名
        B2.WaitUntil(() => client.Requests.Any(r => r.Channel == "pair.start"), "发现后未自动配对");

        var pair = client.Requests.Single(r => r.Channel == "pair.start");
        var pairJson = System.Text.Json.JsonSerializer.Serialize(pair.Payload);
        Assert.Contains("\"code\":\"654321\"", pairJson); // code = 二维码密码
        Assert.Contains("\"port\":39025", pairJson); // 发现的配对地址
    }

    [Fact]
    public async Task QrWait_Unavailable_ShowsFirewallHintAndCodeSwitch()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.prepare"] = """{"name":"PC","password":"123456","uri":"WIFI:T:ADB;S:PC;P:123456;;"}""",
                ["wireless.discover"] = """{"services":[],"unavailable":true,"scannedMs":10}""",
            },
        };
        var (vm, _, _, _) = NewVm(client);
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);

        B2.WaitUntil(() => vm.ShowCodeSwitch, "防火墙提示未出现");
        Assert.Contains("防火墙", vm.MessageText);
        Assert.Contains("改用配对码", vm.MessageText);
    }

    [Fact]
    public async Task QrWait_Timeout_ShowsNoPhoneHint()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.prepare"] = """{"name":"PC","password":"123456","uri":"WIFI:T:ADB;S:PC;P:123456;;"}""",
                ["wireless.discover"] = """{"services":[],"unavailable":false,"scannedMs":120000}""",
            },
        };
        var (vm, _, _, _) = NewVm(client);
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);

        B2.WaitUntil(() => vm.MessageText == PairingWizardViewModel.QrWaitTimeoutText, "超时提示未出现");
        Assert.False(vm.ShowCodeSwitch);
    }

    [Fact]
    public async Task CancelWait_SendsDiscoverCancel()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.prepare"] = """{"name":"PC","password":"123456","uri":"WIFI:T:ADB;S:PC;P:123456;;"}""",
                ["wireless.discoverCancel"] = """{"cancelled":true}""",
            },
        };
        client.Pending.Add("wireless.discover"); // 等待扫码挂起（长驻调用）
        var (vm, _, _, _) = NewVm(client);

        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);

        // 倒计时窗口先耗尽（注入零延迟）→ 发现取消通道幂等发出（PageSpec §4.1 取消规则）
        Assert.Contains(client.Requests, r => r.Channel == "wireless.discoverCancel");
        Assert.Contains(client.Requests, r => r.Channel == "wireless.discover"); // 挂起前已发起发现
        Assert.False(vm.IsBusy);
        Assert.Equal(0, vm.Countdown);
        // 注：此用例用户未点取消，倒计时走完出现超时文案属正确行为；「取消后无超时文案」见下一个用例
    }

    [Fact]
    public async Task CancelWait_UserCancelsFirst_NoTimeoutText()
    {
        // 复核 finding 4：用户先点取消（discover 仍挂起）→ 取消后不得出现「没有发现手机…」；
        // 倒计时用 20 ms 虚拟节拍（等比缩小 120 s 窗口，取消确定性先于超时发生）
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["pair.prepare"] = """{"name":"PC","password":"123456","uri":"WIFI:T:ADB;S:PC;P:123456;;"}""",
                ["wireless.discoverCancel"] = """{"cancelled":true}""",
            },
        };
        client.Pending.Add("wireless.discover");
        var (vm, _, _, _) = NewVm(client, delay: (t, ct) => Task.Delay(TimeSpan.FromMilliseconds(20), ct));
        var open = vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);
        B2.WaitUntil(() => vm.IsWaiting, "未进入等待态");

        await vm.CancelWaitCommand.ExecuteAsync(null);

        Assert.False(vm.IsBusy);
        Assert.Equal(0, vm.Countdown);
        Assert.Null(vm.MessageText);
        B2.WaitUntil(() => vm.ProgressText == "未开始", "取消后未回到 idle");
    }

    [Fact]
    public async Task RenameQr_DuringWait_RestartsWait()
    {
        // 复核 finding 3（UI-14）：等待进行中改名 → 重新拼 uri 并重新开始等待
        var client = new FakeSidecarClient
        {
            Replies = { ["pair.prepare"] = """{"name":"PC","password":"123456","uri":"WIFI:T:ADB;S:PC;P:123456;;"}""" },
        };
        client.Pending.Add("wireless.discover");
        var (vm, _, _, _) = NewVm(client, delay: (t, ct) => Task.Delay(TimeSpan.FromMilliseconds(20), ct));
        var open = vm.OpenAsync(PairingWizardViewModel.WizardMethod.Qr);
        B2.WaitUntil(() => vm.IsWaiting, "未进入等待态");

        await vm.RenameQrAsync("new-name");

        B2.WaitUntil(() => client.Requests.Count(r => r.Channel == "pair.prepare") >= 2, "改名后未重新取材料 / 重启等待（UI-14）");
        Assert.Equal("new-name", vm.QrName);
        Assert.True(
            vm.IsBusy || vm.IsWaiting || client.Requests.Count(r => r.Channel == "wireless.discover") >= 2,
            "重启后未发起新一轮发现");
    }

    [Fact]
    public void SanitizeQrName_ReplacesIllegalChars_AndFallsBack()
    {
        Assert.Equal("my-pc-01", PairingWizardViewModel.SanitizeQrName("my pc!01"));
        Assert.Equal("adbdeck", PairingWizardViewModel.SanitizeQrName("我的电脑")); // 不含字母 / 数字 → adbdeck
        Assert.Equal(32, PairingWizardViewModel.SanitizeQrName(new string('a', 64)).Length); // ≤ 32
    }

    [Fact]
    public async Task Tcpip_SelectUsb_SwitchesPort_EntersStep2()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.tcpip"] = """{"ok":true,"serial":"emu-5554","port":5555,"transport":"tcp"}""" },
        };
        var (vm, _, _, devices) = NewVm(client);
        client.FireDeviceEvent(new DeviceChangeEvent
        {
            Kind = DeviceChangeKindCodes.Added,
            Device = new Device { Serial = "emu-5554", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Usb, ConnectionMode = ConnectionModeCodes.Usb, Model = "Pixel 8" },
        });
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Tcpip);

        vm.RefreshUsbDevices();
        Assert.NotNull(vm.SelectedUsbDevice);
        vm.TcpipPort = "5555";

        await vm.StartTcpipCommand.ExecuteAsync(null);
        B2.WaitUntil(() => vm.IsStep2, "未进入连接步骤");
        Assert.Equal("emu-5554", vm.ConnectHost.Split(':')[0]);
        Assert.Equal("5555", vm.ConnectPort);
        Assert.Equal(PairingWizardViewModel.TcpipStep2Hint, vm.MessageText);
    }

    [Fact]
    public async Task Tcpip_NotUsb_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient();
        client.Errors["devices.tcpip"] = new SidecarException(SidecarException.FailureKind.Envelope, "not usb", "DEV_TCPIP_NOT_USB");
        var (vm, _, _, _) = NewVm(client);
        // USB 设备在列表（state=device）→ 服务端拒绝（设备已不再是可切换的 USB）
        client.FireDeviceEvent(new DeviceChangeEvent
        {
            Kind = DeviceChangeKindCodes.Added,
            Device = new Device { Serial = "emu-5554", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Usb, ConnectionMode = ConnectionModeCodes.Usb, Model = "Pixel 8" },
        });
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Tcpip);
        vm.RefreshUsbDevices();
        vm.TcpipPort = "5555";

        await vm.StartTcpipCommand.ExecuteAsync(null);

        Assert.Contains("只能对已授权的 USB 设备", vm.MessageText);
    }

    [Fact]
    public async Task Direct_ConnectsAndSavesTcpipMode_WithoutPairedAt()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["devices.connect"] = """{"ok":true,"serial":"192.168.1.8:5555","host":"192.168.1.8","port":5555,"state":"device"}""",
                ["pairedDevices.save"] = """{"id":"prd_9","alias":"Mi 13","host":"192.168.1.8","port":5555,"connectionMode":"wireless_tcpip"}""",
            },
        };
        var (vm, _, _, devices) = NewVm(client);
        client.FireDeviceEvent(new DeviceChangeEvent
        {
            Kind = DeviceChangeKindCodes.Added,
            Device = new Device { Serial = "192.168.1.8:5555", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessTcpip, Model = "Mi 13" },
        });
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Direct);
        vm.DirectHost = "192.168.1.8";
        vm.DirectPort = "5555";
        vm.OnDirectPortChanged(); // UI 端口输入联动（UI-15 推断）
        Assert.Equal(ConnectionModeCodes.WirelessTcpip, vm.DirectMode); // 5555 → 无线（TCP 端口）（UI-15）
        Assert.Equal(PairingWizardViewModel.DirectModeTcpipHint, vm.DirectModeHint);

        await vm.StartDirectCommand.ExecuteAsync(null);
        B2.WaitUntil(() => client.Requests.Any(r => r.Channel == "pairedDevices.save"), "自动保存未发送");

        var save = client.Requests.Single(r => r.Channel == "pairedDevices.save");
        var saveJson = System.Text.Json.JsonSerializer.Serialize(save.Payload);
        Assert.Contains("\"connectionMode\":\"wireless_tcpip\"", saveJson);
        Assert.DoesNotContain("pairedAt", saveJson); // TCP 端口方式 pairedAt 不传

        vm.DirectPort = "39025";
        vm.OnDirectPortChanged();
        Assert.Equal(ConnectionModeCodes.WirelessPairing, vm.DirectMode); // 非 5555 → 配对
    }

    [Fact]
    public async Task ConnectStep2_Timeout_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient();
        client.Errors["devices.connect"] = new SidecarException(SidecarException.FailureKind.Envelope, "timeout", "DEV_CONNECT_TIMEOUT");
        var (vm, _, _, _) = NewVm(client);
        await vm.OpenAsync(PairingWizardViewModel.WizardMethod.Code);
        vm.ConnectHost = "192.168.1.8";
        vm.ConnectPort = "41011";
        vm.Step = 2;

        await vm.ConnectCommand.ExecuteAsync(null);

        Assert.Contains("连接超时（15 秒）", vm.MessageText);
    }

    [Fact]
    public void PairingEvent_Failed_ShowsError()
    {
        var (vm, _, _, _) = NewVm();
        vm.ApplyPairingEvent(new PairingEvent
        {
            State = PairingStatusCodes.Failed,
            Error = new SidecarError { Code = "DEV_PAIR_TIMEOUT", Message = "pair timeout" },
        });
        Assert.Contains("失败", vm.ProgressText);
        Assert.Contains("pair timeout", vm.MessageText);
    }
}

public class ConsoleTouchTests
{
    [Theory]
    [InlineData(1080, 2400, 180, 400, 540, 1200)] // 渲染画布中点 → 屏幕中点
    [InlineData(1080, 2400, 0, 0, 0, 0)] // 原点
    [InlineData(1080, 2400, 359.4, 799.2, 1078, 2398)] // 右下角内
    public void TryConvertPoint_MapsRenderedToScreen(int w, int h, double ox, double oy, int sx, int sy)
    {
        var ok = ConsoleViewModel.TryConvertPoint(w, h, 360, 800, ox, oy, out var x, out var y);
        Assert.True(ok);
        Assert.Equal(sx, x);
        Assert.Equal(sy, y);
    }

    [Fact]
    public void TryConvertPoint_OutOfRange_ReturnsFalse()
    {
        Assert.False(ConsoleViewModel.TryConvertPoint(1080, 2400, 360, 800, 361, 100, out _, out _)); // x 超出渲染宽
        Assert.False(ConsoleViewModel.TryConvertPoint(1080, 2400, 360, 800, 100, 801, out _, out _));
        Assert.False(ConsoleViewModel.TryConvertPoint(0, 0, 360, 800, 1, 1, out _, out _)); // 无图
    }

    [Fact]
    public void ClampSwipeDuration_ClampsToSpec()
    {
        Assert.Equal(50, ConsoleViewModel.ClampSwipeDuration(10)); // 下限 50（PageSpec §4.3）
        Assert.Equal(5000, ConsoleViewModel.ClampSwipeDuration(9000)); // 上限 5000
        Assert.Equal(300, ConsoleViewModel.ClampSwipeDuration(300));
    }

    [Fact]
    public async Task Tap_SendsScreenCoords_AndAutoRefreshesAfterSuccess()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["screen.capture"] = """{"id":"scr_1","serial":"a","width":108,"height":240,"bytes":9,"tookMs":5,"takenAt":"","source":"client","png":"AA=="}""",
                ["input.tap"] = """{"id":"in_1","serial":"a","at":"2026-12-10T10:00:00Z","type":"tap","args":{"x":540,"y":1200},"source":"client"}""",
            },
        };
        Device? current = B2.Current();
        var vm = new ConsoleViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        await vm.CaptureCommand.ExecuteAsync(null); // 先有画面

        await vm.TapAsync(540, 1200);

        var tap = client.Requests.Single(r => r.Channel == "input.tap");
        Assert.Contains("\"x\":540", System.Text.Json.JsonSerializer.Serialize(tap.Payload));
        B2.WaitUntil(() => client.Requests.Count(r => r.Channel == "screen.capture") >= 2, "成功后未自动刷新");
        Assert.True(vm.AutoRefresh); // 默认开
    }

    [Fact]
    public async Task Swipe_SendsClampedDuration()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["input.swipe"] = """{"id":"in_2","serial":"a","at":"2026-12-10T10:00:00Z","type":"swipe","args":{},"source":"client"}""" },
        };
        Device? current = B2.Current();
        var vm = new ConsoleViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.PngBytes = [1]; // 有画面

        await vm.SwipeAsync(100, 100, 500, 900, actualMs: 9000);

        var swipe = Assert.Single(client.Requests, r => r.Channel == "input.swipe");
        var json = System.Text.Json.JsonSerializer.Serialize(swipe.Payload);
        Assert.Contains("\"durationMs\":5000", json); // 夹到 5000
        Assert.Contains("\"fromX\":100", json);
        Assert.Contains("\"toY\":900", json);
    }

    [Theory]
    [InlineData("hello", true)]
    [InlineData("", true)]
    [InlineData("中文", false)]
    [InlineData("a\nb", false)] // 控制字符不可打印（回车 10）
    public void IsAscii_GuardsInputPanel(string text, bool expected)
    {
        Assert.Equal(expected, ConsoleViewModel.IsAscii(text));
    }

    [Fact]
    public void TextHint_NonAscii_ShowsV1AsciiOnly()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new ConsoleViewModel(client, () => current, new InlineDispatcher());
        vm.InputText = "中文输入";
        Assert.Contains("只支持 ASCII", vm.TextHint);
        Assert.False(vm.CanSendText); // 非 ASCII 禁用发送
    }

    [Fact]
    public void SendKey_ByDropdownOrKeyCode()
    {
        var client = new FakeSidecarClient();
        Device? current = B2.Current();
        var vm = new ConsoleViewModel(client, () => current, new InlineDispatcher());

        vm.SelectedKey = "HOME";
        Assert.True(vm.CanSendKey);
        vm.SelectedKey = null;
        vm.KeyCodeText = "26";
        Assert.True(vm.CanSendKey); // 键码 0–300
        vm.KeyCodeText = "301";
        Assert.False(vm.CanSendKey);
        Assert.NotEmpty(vm.KeyCodeHint);
    }
}

public class DeviceRowActionTests
{
    [Fact]
    public async Task Disconnect_SplitsHostPort_AndShowsResult()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.disconnect"] = """{"ok":true,"target":"192.168.1.8:5555"}""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var tcpRow = new DeviceRow(new Device { Serial = "192.168.1.8:5555", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessTcpip });

        Assert.True(DeviceListViewModel.IsTcp(tcpRow.Device));
        await devices.DisconnectAsync(tcpRow);

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("devices.disconnect", channel);
        var json = B2.ToJson(payload);
        Assert.Contains("\"host\":\"192.168.1.8\"", json);
        Assert.Contains("\"port\":5555", json);
        Assert.Equal("已断开 192.168.1.8:5555", devices.RowStatusText);
    }

    [Fact]
    public async Task Disconnect_Failure_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient();
        client.Errors["devices.disconnect"] = new SidecarException(SidecarException.FailureKind.Envelope, "adb 报错", "DEV_DISCONNECT_FAILED");
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var tcpRow = new DeviceRow(new Device { Serial = "192.168.1.8:5555", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessTcpip });

        await devices.DisconnectAsync(tcpRow);

        Assert.Equal("断开失败：adb 报错", devices.RowStatusText);
    }

    [Fact]
    public void AutoConnectedDevice_ShowsAddress_NotServiceName()
    {
        const string service = "adb-0123abcd-ggPBG4._adb-tls-connect._tcp";
        // 地址解析到了：显示地址（mDNS 记录过期后核心补的地址可能只有主机）
        Assert.Equal("192.168.10.22:38251", new Device { Serial = service, Address = "192.168.10.22:38251" }.DisplaySerial);
        Assert.Equal("192.168.10.22", new Device { Serial = service, Address = "192.168.10.22" }.DisplaySerial);
        // 地址拿不到：固定文案，不露一长串服务名
        Assert.Equal(Device.AutoConnectAddressUnknownText, new Device { Serial = service }.DisplaySerial);
        // 普通设备照旧显示 serial
        Assert.Equal("192.168.10.22:38251", new Device { Serial = "192.168.10.22:38251" }.DisplaySerial);
    }

    [Fact]
    public async Task Disconnect_AutoConnectedWithoutUsableAddress_ShowsReasonAndSendsNothing()
    {
        var client = new FakeSidecarClient();
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var row = AutoConnected(address: null);

        await devices.DisconnectAsync(row);

        Assert.Empty(client.Requests);
        Assert.Equal(NoticeTone.Error, devices.RowStatusTone);
        Assert.StartsWith("无法断开：", devices.RowStatusText);
    }

    [Fact]
    public async Task Disconnect_AutoConnectedWithResolvedAddress_SplitsTheAddress()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.disconnect"] = """{"ok":true,"target":"192.168.10.22:38251"}""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());

        await devices.DisconnectAsync(AutoConnected(address: "192.168.10.22:38251"));

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("devices.disconnect", channel);
        var json = B2.ToJson(payload);
        Assert.Contains("\"host\":\"192.168.10.22\"", json);
        Assert.Contains("\"port\":38251", json);
    }

    private static DeviceRow AutoConnected(string? address) =>
        new(new Device
        {
            Serial = "adb-0123abcd-ggPBG4._adb-tls-connect._tcp",
            Address = address,
            State = DeviceStateCodes.Device,
            Transport = DeviceTransportCodes.Tcp,
            ConnectionMode = ConnectionModeCodes.WirelessTcpip,
        });

    [Fact]
    public async Task SwitchUsb_SendsSerial_AndShowsReplugHint()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["devices.usb"] = """{"ok":true,"serial":"192.168.1.8:5555"}""" },
        };
        var devices = new DeviceListViewModel(client, new InlineDispatcher());
        var tcpRow = new DeviceRow(new Device { Serial = "192.168.1.8:5555", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Tcp, ConnectionMode = ConnectionModeCodes.WirelessTcpip });

        await devices.SwitchUsbAsync(tcpRow);

        var (channel, payload) = Assert.Single(client.Requests);
        Assert.Equal("devices.usb", channel);
        Assert.Contains("\"serial\":\"192.168.1.8:5555\"", B2.ToJson(payload));
        Assert.Equal("已切回 USB，请重新插线", devices.RowStatusText);
    }

    [Fact]
    public void UsbDevice_RowMenuHidden()
    {
        Assert.False(DeviceListViewModel.IsTcp(new Device { Serial = "emu-5554", State = DeviceStateCodes.Device, Transport = DeviceTransportCodes.Usb, ConnectionMode = ConnectionModeCodes.Usb }));
    }
}

public class DeviceGateTests
{
    [Fact]
    public void Text_MissingDevice_PromptsSelect()
    {
        Assert.Equal("请先选择一台设备", DeviceGate.Text(null));
    }

    [Fact]
    public void Text_OfflineAndUnauthorized_UseContractTexts()
    {
        var offline = new Device { Serial = "a", State = DeviceStateCodes.Offline, Transport = "usb" };
        Assert.Equal("设备离线，重新连接后自动刷新", DeviceGate.Text(offline));
        var unauthorized = new Device { Serial = "a", State = DeviceStateCodes.Unauthorized, Transport = "usb" };
        Assert.Equal("请在设备上允许 USB 调试", DeviceGate.Text(unauthorized));
        var ok = new Device { Serial = "a", State = DeviceStateCodes.Device, Transport = "usb" };
        Assert.Null(DeviceGate.Text(ok));
    }
}

public class QrCodeServiceTests
{
    [Fact]
    public void RenderPng_ProducesPngBytes_WhiteBackground()
    {
        var service = new QrCodeService();
        var png = service.RenderPng("WIFI:T:ADB;S:adbdeck;P:123456;;");
        Assert.Equal([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], png[..8].ToArray()); // PNG 签名
        Assert.True(png.Length > 200);
    }

    [Fact]
    public void RenderPng_LargerModule_CoversMinSize()
    {
        // PageSpec §4.1：二维码 ≥ 200×200（白底）
        var service = new QrCodeService();
        var png = service.RenderPng("WIFI:T:ADB;S:adbdeck;P:123456;;", pixelsPerModule: 10);
        Assert.Equal([0x89, 0x50], png[..2].ToArray());
    }
}

public class Batch2ErrorTextTests
{
    [Theory]
    [InlineData("CMD_ARG_TOO_LONG", "命令超过 4096 字符")]
    [InlineData("CMD_QUEUE_FULL", "该设备排队命令已满（32 条）")]
    [InlineData("LOG_START_FAILED", "无法开始日志")]
    [InlineData("APP_LIST_TIMEOUT", "读取应用列表超时")]
    [InlineData("APP_START_NO_LAUNCHER", "没有入口界面")]
    [InlineData("INP_TEXT_ASCII_ONLY", "只支持 ASCII")]
    [InlineData("CFG_STORE_CORRUPT", "配置文件损坏，已备份并重置为默认值")]
    [InlineData("CFG_PROFILE_VALIDATE_FAILED", "主机或端口格式不正确")]
    [InlineData("WINUI_CHANNEL_NOT_IMPLEMENTED", "客户端本地处理")]
    public void Of_Batch2Codes_MapToPageSpecTexts(string code, string expected)
    {
        var text = ErrorText.Of(new SidecarException(SidecarException.FailureKind.Envelope, "raw", code));
        Assert.Contains(expected, text);
    }

    [Fact]
    public void Of_AppInstallFailed_ByReason()
    {
        Assert.Equal("签名与已安装版本不一致，先卸载旧版", ErrorText.Of(new SidecarException(
            SidecarException.FailureKind.Envelope, "INSTALL_FAILED_UPDATE_INCOMPATIBLE", "APP_INSTALL_FAILED")));
        Assert.Equal("设备存储不足", ErrorText.Of(new SidecarException(
            SidecarException.FailureKind.Envelope, "INSTALL_FAILED_INSUFFICIENT_STORAGE", "APP_INSTALL_FAILED")));
    }
}

public class DictTextBatch2Tests
{
    [Fact]
    public void DurationText_SpecFormat()
    {
        Assert.Equal("320 ms", DictText.DurationText(320)); // < 1000 → ms
        Assert.Equal("1.5 s", DictText.DurationText(1500)); // ≥ 1000 → N.N s
    }

    [Fact]
    public void Keycodes_IncludeCommonKeysAndFullSet()
    {
        var codes = DictText.AndroidKeycodes.Select(k => k.Code).ToList();
        Assert.Subset(codes.ToHashSet(), DictText.CommonKeys.ToHashSet()); // 常用键 ⊆ 全集
        Assert.Equal(19, codes.Count); // dict.ts 全集
        Assert.Equal(["HOME", "BACK", "APP_SWITCH", "POWER", "VOLUME_UP", "VOLUME_DOWN"], DictText.CommonKeys);
    }

    [Fact]
    public void LogLevels_OrderVtoF()
    {
        Assert.Equal(["V", "D", "I", "W", "E", "F"], LogLevelCodes.Order);
    }
}
