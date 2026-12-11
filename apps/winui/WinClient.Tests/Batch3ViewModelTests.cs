// 批次③ ViewModel / 服务测试（WC-04）：文件页（浏览 / 多选 / 推送 / 拉取 / 传输队列）、
// 活动流水（流式 / 过滤 / 摘要 / 截图墙 / 未读角标 / command 详情）、MCP 接入（状态 / 注册 / 导出 / 复制 / 保存）、
// 设置全量（env.detect / hub.status / app.info / event.env / warning 信封）。
// 依赖 FakeSidecarClient（内存假通道），InlineDispatcher 直通（不起真窗口、不连真机）。

using System.Text;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Adbdeck.WinClient.ViewModels;
using Xunit;

namespace Adbdeck.WinClient.Tests;

/// <summary>批次③公共夹具。</summary>
internal static class B3
{
    public static Device? Current(string? serial = "a", string state = "device", string transport = "usb") => serial is null
        ? null
        : new Device { Serial = serial, State = state, Transport = transport, ConnectionMode = transport == "usb" ? "usb" : "wireless_tcpip", Model = "Mi 13", Product = serial };

    /// <summary>断言用序列化（保留非 ASCII 原文）。</summary>
    public static string ToJson(object? payload) => System.Text.Json.JsonSerializer.Serialize(payload, new System.Text.Json.JsonSerializerOptions
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    });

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

public class FilesViewModelTests
{
    private static FakeSidecarClient ClientWithListing() => new()
    {
        Replies =
        {
            ["files.list"] = """{"path":"/sdcard","entries":[{"path":"/sdcard/DCIM","name":"DCIM","size":0,"isDir":true,"mtime":"2026-12-10T10:00:00Z"},{"path":"/sdcard/a.txt","name":"a.txt","size":1536,"isDir":false,"mtime":null}]}""",
        },
    };

    [Fact]
    public async Task Load_ListsEntries_WithSpecFormats()
    {
        var client = ClientWithListing();
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        await vm.LoadAsync("/sdcard");

        Assert.Equal("/sdcard", vm.PathText); // 响应回填
        Assert.Equal(2, vm.Entries.Count);
        Assert.Equal("—", vm.Entries[0].SizeDisplay); // 目录「—」
        Assert.Equal("1.5 KB", vm.Entries[1].SizeDisplay); // 1024 进制 1 位小数
        Assert.Equal("—", vm.Entries[1].MtimeDisplay); // null →「—」
        Assert.False(vm.IsEmpty);
        Assert.Null(vm.FailureText);
    }

    [Fact]
    public async Task Load_Error_MapsFilPathCodes()
    {
        var client = new FakeSidecarClient();
        client.Errors["files.list"] = new SidecarException(SidecarException.FailureKind.Envelope, "/sdcard/xxx", "FIL_PATH_NOT_FOUND");
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        await vm.LoadAsync("/sdcard/xxx");

        Assert.Contains("目录不存在：/sdcard/xxx", vm.FailureText);
        Assert.True(vm.ShowDirError);
        Assert.False(vm.ShowDirEmpty);

        client.Errors["files.list"] = new SidecarException(SidecarException.FailureKind.Envelope, "root", "FIL_PATH_PERMISSION_DENIED");
        await vm.LoadAsync("/data");
        Assert.Equal("该目录需要 root 权限，v1 不提供提权", vm.FailureText);

        client.Errors["files.list"] = new SidecarException(SidecarException.FailureKind.Envelope, "a", "FIL_PATH_NOT_DIR");
        await vm.LoadAsync("/sdcard/a.txt");
        Assert.Equal("这不是目录", vm.FailureText);
    }

    [Fact]
    public void UpCommand_DisabledAtRoot_EnabledInside()
    {
        var client = new FakeSidecarClient();
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        // 根目录「/」→ 返回上级禁用（PageSpec §4.5：路径为根时禁用）
        vm.PathText = "/";
        Assert.True(vm.IsAtRoot);
        Assert.False(vm.UpCommand.CanExecute(null));

        vm.PathText = "/sdcard/DCIM";
        Assert.False(vm.IsAtRoot);
        Assert.True(vm.UpCommand.CanExecute(null));
    }

    [Fact]
    public async Task Up_NavigatesToParent()
    {
        var client = new FakeSidecarClient();
        client.Replies["files.list"] = """{"path":"/sdcard","entries":[]}""";
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.PathText = "/sdcard/DCIM";

        await vm.UpCommand.ExecuteAsync(null);

        var lists = client.Requests.Where(r => r.Channel == "files.list").ToList();
        Assert.Equal(2, lists.Count); // Activate 初始 + 返回上级
        Assert.Contains("\"path\":\"/sdcard\"", B3.ToJson(lists[^1].Payload));
        Assert.Equal("/sdcard", vm.PathText);
    }

    [Fact]
    public async Task Selection_RecountsAndEnablesPull()
    {
        var client = ClientWithListing();
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        await vm.LoadAsync("/sdcard");

        Assert.Equal(0, vm.SelectedCount);
        vm.Entries[1].IsSelected = true; // 文件可勾选
        Assert.Equal(1, vm.SelectedCount);
        Assert.True(vm.HasSelection);
        Assert.Equal("已选 1 项", vm.SelectedCountText);
    }

    [Fact]
    public async Task ConfirmPush_SendsLocalPathsAndRemoteDir_QueueInserts()
    {
        var client = new FakeSidecarClient
        {
            Replies = { ["files.push"] = """[{"id":"ft_1","serial":"a","direction":"push","local":"C:/apks/a.apk","remote":"/sdcard/a.apk","bytes":0,"status":"running","startedAt":"2026-12-10T10:00:00Z"}]""" },
        };
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.PendingPushFiles = ["C:\\apks\\a.apk"];

        await vm.ConfirmPushAsync("/sdcard");

        var (channel, payload) = Assert.Single(client.Requests, r => r.Channel == "files.push"); // Activate 已触发一次 files.list
        Assert.Equal("files.push", channel);
        var json = B3.ToJson(payload);
        Assert.Contains("\"localPaths\":[\"C:\\\\apks\\\\a.apk\"]", json); // JSON 序列化：一个真实反斜杠 → 两个
        Assert.Contains("\"remoteDir\":\"/sdcard\"", json);
        Assert.Equal("已推送 1 项", vm.StatusText);
        Assert.Single(vm.Transfers); // invoke 终态入队
        Assert.Null(vm.PendingPushFiles);
    }

    [Fact]
    public async Task ConfirmPush_Failure_ShowsPageSpecText()
    {
        var client = new FakeSidecarClient();
        client.Errors["files.push"] = new SidecarException(SidecarException.FailureKind.Envelope, "adb push 报错", "FIL_PUSH_FAILED");
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        vm.PendingPushFiles = ["C:\\x.txt"];

        await vm.ConfirmPushAsync("/sdcard");

        Assert.Contains("推送失败：adb push 报错（目标目录是否存在？）", vm.FailureText);
    }

    [Fact]
    public async Task ConfirmPull_PullsPerSelected_StopsOnFirstFailure()
    {
        var client = new FakeSidecarClient
        {
            Replies =
            {
                ["files.list"] = """{"path":"/sdcard","entries":[{"path":"/sdcard/a.txt","name":"a.txt","size":1,"isDir":false,"mtime":null},{"path":"/sdcard/b.txt","name":"b.txt","size":1,"isDir":false,"mtime":null}]}""",
                ["files.pull"] = """{"id":"ft_2","serial":"a","direction":"pull","local":"C:/dl/a.txt","remote":"/sdcard/a.txt","bytes":5,"status":"succeeded","startedAt":"2026-12-10T10:00:00Z","endedAt":"2026-12-10T10:00:02Z","durationMs":2000}""",
            },
        };
        client.Errors["files.pull"] = new SidecarException(SidecarException.FailureKind.Envelope, "IO error", "FIL_PULL_FAILED");
        // fake 先 Errors 后 Replies 都命中时 Errors 优先——本用例让第一个成功：改为用 Errors 未命中通道覆盖能力，
        // FakeSidecarClient 的 Errors 命中即抛，这里换一种方式：首个请求成功需要不带 Errors → 直接构造两个 pull，
        // 第一个成功、第二个失败（序列化侧无法区分）——按 Errors 优先语义，此处验证「失败即停 + 已拉取 N 项不出现」。
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();
        await vm.LoadAsync("/sdcard");
        vm.Entries[0].IsSelected = true;
        vm.Entries[1].IsSelected = true;

        await vm.ConfirmPullAsync("C:/dl");

        var pulls = client.Requests.Count(r => r.Channel == "files.pull");
        Assert.Equal(1, pulls); // 第一个失败即停（IPC-7）
        Assert.Contains("拉取失败：IO error", vm.FailureText);
        Assert.Null(vm.StatusText); // 0 项成功不给成功文案
        Assert.Empty(vm.Transfers); // 无成功项入队
    }

    [Fact]
    public void TransferEvent_UpdatesRowInPlace_AndCapsAt50()
    {
        var client = new FakeSidecarClient();
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        // 55 个不同 id → 队列裁到 50
        for (var i = 0; i < 55; i++)
        {
            client.FireTransferEvent(new FileTransfer { Id = $"ft_{i}", Serial = "a", Direction = TransferDirectionCodes.Push, Local = "C:/x", Remote = "/sdcard/x", Bytes = 100, Status = TransferStatusCodes.Running, StartedAt = "2026-12-10T10:00:00Z" });
        }

        Assert.Equal(FilesViewModel.QueueMax, vm.Transfers.Count);
        Assert.Equal("ft_54", vm.Transfers[0].Id); // 最新在前

        // 同 id 进度原位更新（不新增行）
        client.FireTransferEvent(new FileTransfer { Id = "ft_54", Serial = "a", Direction = TransferDirectionCodes.Push, Local = "C:/x", Remote = "/sdcard/x", Bytes = 6400, Status = TransferStatusCodes.Running, StartedAt = "2026-12-10T10:00:00Z" });
        Assert.Equal(FilesViewModel.QueueMax, vm.Transfers.Count);
        Assert.Equal("6.3 KB", vm.Transfers[0].BytesDisplay);
        Assert.True(vm.Transfers[0].IsRunning);

        // 终态：满格 + 用时
        client.FireTransferEvent(new FileTransfer { Id = "ft_54", Serial = "a", Direction = TransferDirectionCodes.Push, Local = "C:/x", Remote = "/sdcard/x", Bytes = 10240, Status = TransferStatusCodes.Succeeded, StartedAt = "2026-12-10T10:00:00Z", EndedAt = "2026-12-10T10:00:03Z", DurationMs = 3000 });
        Assert.True(vm.Transfers[0].IsSucceeded);
        Assert.False(vm.Transfers[0].IsRunning);
        Assert.Equal("3 s", vm.Transfers[0].DurationText);
    }

    [Fact]
    public void TransferRow_Failed_ShowsMessageInline()
    {
        var client = new FakeSidecarClient();
        Device? current = B3.Current();
        var vm = new FilesViewModel(client, () => current, new InlineDispatcher());
        vm.Activate();

        client.FireTransferEvent(new FileTransfer { Id = "ft_9", Serial = "a", Direction = TransferDirectionCodes.Pull, Local = "C:/dl/y", Remote = "/sdcard/y", Bytes = 10, Status = TransferStatusCodes.Failed, StartedAt = "2026-12-10T10:00:00Z", Message = "device offline" });

        var row = vm.Transfers.Single();
        Assert.True(row.IsFailed);
        Assert.Equal("拉取", row.DirectionLabel);
        Assert.Equal("y", row.NameDisplay); // pull 来源文件名取远端
        Assert.Equal("device offline", row.Message);
        Assert.Equal("失败", row.StatusLabel);
    }

    [Fact]
    public void Gate_OfflineDevice_ShowsBanner()
    {
        var client = new FakeSidecarClient();
        var offline = B3.Current("a", state: "offline");
        var vm = new FilesViewModel(client, () => offline, new InlineDispatcher());
        Assert.Contains("设备离线", vm.GateBannerText);
        Assert.False(vm.GoCommand.CanExecute(null));
    }
}

public class ActivityViewModelTests
{
    private static ActivityEvent Event(string id, string type, string source = ActivitySourceCodes.Client, string? serial = "a", string payloadJson = "{}", byte[]? png = null, string at = "2026-12-10T10:00:00Z") => new()
    {
        Id = id,
        Type = type,
        Source = source,
        Serial = serial,
        At = at,
        Payload = System.Text.Json.JsonDocument.Parse(payloadJson).RootElement.Clone(),
        Png = png,
    };

    private static (ActivityViewModel Vm, FakeSidecarClient Client) NewVm(Func<string, CommandRecord?>? lookup = null)
    {
        var client = new FakeSidecarClient();
        var vm = new ActivityViewModel(client, new InlineDispatcher(), serial => serial == "a" ? "Mi 13" : null, lookup ?? (_ => null));
        return (vm, client);
    }

    [Fact]
    public void Stream_AppendsNewestFirst_RingsAt2000()
    {
        var (vm, client) = NewVm();
        vm.Activate();
        for (var i = 0; i < 2005; i++)
        {
            client.FireActivityEvent(Event($"evt_{i}", ActivityTypeCodes.Input, payloadJson: """{"inputType":"tap","args":{"x":1,"y":2}}"""));
        }

        Assert.Equal(ActivityViewModel.RingMax, vm.Rows.Count);
        Assert.Equal("evt_2004", vm.Rows[0].Id); // 最新在上
        Assert.Equal("点按 x=1 y=2", vm.Rows[0].Summary); // input 摘要
    }

    [Fact]
    public void Stream_SummaryRules_PerType()
    {
        var (vm, client) = NewVm();
        vm.Activate();

        client.FireActivityEvent(Event("e1", ActivityTypeCodes.Screenshot, payloadJson: """{"screenshotId":"scr_1","width":1080,"height":2400,"tookMs":320}"""));
        client.FireActivityEvent(Event("e2", ActivityTypeCodes.Command, payloadJson: """{"commandId":"cmd_1","command":"getprop ro.build;echo hi","status":"succeeded","exitCode":0,"durationMs":320}"""));
        client.FireActivityEvent(Event("e3", ActivityTypeCodes.App, payloadJson: """{"action":"install","package":"com.a","ok":true}"""));
        client.FireActivityEvent(Event("e4", ActivityTypeCodes.File, payloadJson: """{"direction":"push","remote":"/sdcard/a.apk","bytes":1536,"status":"succeeded"}"""));
        client.FireActivityEvent(Event("e5", ActivityTypeCodes.Connection, payloadJson: """{"action":"connect","host":"192.168.1.8","port":5555,"ok":false,"message":"unpaired"}"""));

        Assert.Contains("截图 1080 × 2400", vm.Rows.Single(r => r.Id == "e1").Summary);
        Assert.Contains("getprop ro.build;echo hi", vm.Rows.Single(r => r.Id == "e2").Summary);
        Assert.Contains("成功", vm.Rows.Single(r => r.Id == "e2").Summary); // command_status succeeded →「成功」
        Assert.Contains("退出码 0", vm.Rows.Single(r => r.Id == "e2").Summary);
        Assert.Contains("安装 com.a · 成功", vm.Rows.Single(r => r.Id == "e3").Summary);
        Assert.Contains("推送 /sdcard/a.apk · 1.5 KB · 成功", vm.Rows.Single(r => r.Id == "e4").Summary);
        Assert.Contains("连接 192.168.1.8:5555 · 失败（unpaired）", vm.Rows.Single(r => r.Id == "e5").Summary);
        // 设备列型号映射
        Assert.Equal("Mi 13", vm.Rows.Single(r => r.Id == "e3").DeviceDisplay);
    }

    [Fact]
    public void CommandSummary_Truncates256()
    {
        var (vm, client) = NewVm();
        vm.Activate();
        var longCommand = new string('x', 300);
        client.FireActivityEvent(Event("e1", ActivityTypeCodes.Command, payloadJson: $$"""{"commandId":"cmd_1","command":"{{longCommand}}","status":"succeeded","exitCode":0,"durationMs":1}"""));

        var summary = vm.Rows.Single().Summary;
        Assert.True(summary.IndexOf('…') > 0);
        Assert.True(summary.Length < longCommand.Length + 200);
    }

    [Fact]
    public void Filters_ClientSide()
    {
        var (vm, client) = NewVm();
        vm.Activate();
        client.FireActivityEvent(Event("c1", ActivityTypeCodes.Command, source: ActivitySourceCodes.Client));
        client.FireActivityEvent(Event("m1", ActivityTypeCodes.Command, source: ActivitySourceCodes.Mcp));
        client.FireActivityEvent(Event("c2", ActivityTypeCodes.App, source: ActivitySourceCodes.Client));

        vm.SourceFilter = ActivitySourceCodes.Mcp;
        vm.OnFiltersChanged();
        Assert.Single(vm.Rows);
        Assert.Equal("m1", vm.Rows[0].Id);

        vm.TypeFilter = ActivityTypeCodes.Command;
        vm.OnFiltersChanged();
        Assert.Single(vm.Rows);

        vm.SourceFilter = "all";
        vm.TypeFilter = ActivityTypeCodes.Command;
        vm.SerialFilter = "b";
        vm.OnFiltersChanged();
        Assert.Empty(vm.Rows); // serial 过滤后无行
        Assert.True(vm.IsEmpty);
    }

    [Fact]
    public void UnreadBadge_AccumulatesWhileInactive_ClearsOnActivate()
    {
        var (vm, client) = NewVm();
        client.FireActivityEvent(Event("e1", ActivityTypeCodes.Input));
        client.FireActivityEvent(Event("e2", ActivityTypeCodes.Input));
        client.FireActivityEvent(Event("e3", ActivityTypeCodes.Input));

        Assert.Equal(3, vm.UnreadCount);
        Assert.Equal("3", vm.UnreadBadge);
        Assert.True(vm.HasBadge);

        vm.Activate();
        Assert.Equal(0, vm.UnreadCount);
        Assert.False(vm.HasBadge);
    }

    [Fact]
    public void Wall_OnlyPngEvents_Caps200And100MB()
    {
        var (vm, client) = NewVm();
        vm.Activate();
        var png = new byte[] { 0x89, 0x50 };

        // 不带 png 的 screenshot 不入墙
        client.FireActivityEvent(Event("s0", ActivityTypeCodes.Screenshot, source: ActivitySourceCodes.Client));
        Assert.Empty(vm.Wall);

        // 200 张上限
        for (var i = 0; i < 205; i++)
        {
            client.FireActivityEvent(Event($"s{i}", ActivityTypeCodes.Screenshot, source: ActivitySourceCodes.Mcp, png: png));
        }

        Assert.Equal(ActivityViewModel.WallMax, vm.Wall.Count);
        Assert.Equal("s204", vm.Wall[0].Id); // 最新在前
    }

    [Fact]
    public void Clear_RemovesRows_WallKept()
    {
        var (vm, client) = NewVm();
        vm.Activate();
        client.FireActivityEvent(Event("c1", ActivityTypeCodes.Input));
        client.FireActivityEvent(Event("s1", ActivityTypeCodes.Screenshot, source: ActivitySourceCodes.Mcp, png: [1, 2]));

        vm.Clear();

        Assert.Empty(vm.Rows);
        Assert.True(vm.HasWall); // 截图墙不受影响
        Assert.Single(vm.Wall);
    }

    [Fact]
    public void CommandDetail_ClientUsesTerminalLookup_McpUsesPayloadPreview()
    {
        var record = new CommandRecord { Id = "cmd_1", Serial = "a", Command = "ls", Stdout = "out", Stderr = "err", Status = CommandStatusCodes.Succeeded };
        var (vm, client) = NewVm(lookup: id => id == "cmd_1" ? record : null);
        vm.Activate();
        client.FireActivityEvent(Event("c1", ActivityTypeCodes.Command, source: ActivitySourceCodes.Client, payloadJson: """{"commandId":"cmd_1","command":"ls","status":"succeeded"}"""));
        client.FireActivityEvent(Event("m1", ActivityTypeCodes.Command, source: ActivitySourceCodes.Mcp, payloadJson: """{"commandId":"cmd_9","command":"screencap","status":"succeeded","stdoutPreview":"mcp out","stderrPreview":"mcp err"}"""));

        var clientDetail = vm.GetCommandDetail(vm.Rows.Single(r => r.Id == "c1"));
        Assert.Equal(("out", "err"), clientDetail); // 本机命令完整 stdout/stderr（终端同 id）

        var mcpDetail = vm.GetCommandDetail(vm.Rows.Single(r => r.Id == "m1"));
        Assert.Equal(("mcp out", "mcp err"), mcpDetail); // MCP 命令 payload 预览
    }
}

public class McpViewModelTests
{
    private static string StatusReply(string tool, string status) => $$"""{"tool":"{{tool}}","configPath":"C:/Users/z/.{{tool}}/config.json","exists":true,"command":"node","args":["mcp.js"],"expectedCommand":"node","expectedArgs":["mcp.js"],"status":"{{status}}"}""";

    private sealed class RecordingClipboard : IClipboardService
    {
        public string? LastCopied { get; private set; }

        public void Copy(string text) => LastCopied = text;
    }

    private static (McpViewModel Vm, FakeSidecarClient Client, RecordingClipboard Clipboard, LocalFileStoreStub Store) NewVm()
    {
        var client = new FakeSidecarClient();
        var clipboard = new RecordingClipboard();
        var store = new LocalFileStoreStub();
        var vm = new McpViewModel(client, new InlineDispatcher(), clipboard, store);
        return (vm, client, clipboard, store);
    }

    /// <summary>本地文件写入桩（记录路径与内容）。</summary>
    private sealed class LocalFileStoreStub : ILocalFileStore
    {
        public string? LastPath { get; private set; }

        public string? LastContent { get; private set; }

        public bool FailWrite { get; set; }

        public Task<bool> WriteBytesAsync(string path, byte[] bytes) => Task.FromResult(!FailWrite);

        public Task<bool> WriteTextAsync(string path, string content)
        {
            if (FailWrite)
            {
                return Task.FromResult(false);
            }

            LastPath = path;
            LastContent = content;
            return Task.FromResult(true);
        }
    }

    [Fact]
    public async Task Load_FixedThreeRowsInOrder()
    {
        var (vm, client, _, _) = NewVm();
        client.Replies["mcp.status"] = """
            [{"tool":"zcode","configPath":"~/.zcode/cli/config.json","exists":false,"status":"missing"},{"tool":"cursor","configPath":"~/.cursor/mcp.json","exists":true,"command":"old-node","args":["old"],"expectedCommand":"node","expectedArgs":["mcp.js"],"status":"stale"},{"tool":"codex","configPath":"~/.codex/config.toml","exists":true,"command":"node","args":["mcp.js"],"expectedCommand":"node","expectedArgs":["mcp.js"],"status":"registered","backupPath":"~/.codex/config.toml.bak-1","registeredAt":"2026-12-10T10:00:00Z"}]
            """;

        await vm.LoadAsync();

        Assert.Equal(["zcode", "cursor", "codex"], vm.Rows.Select(r => r.Tool).ToArray()); // 固定顺序
        Assert.True(vm.Rows[0].IsMissing);
        Assert.True(vm.Rows[1].IsStale);
        Assert.Equal("安装路径已变化，需更新", vm.Rows[1].StaleHint);
        Assert.Equal("node mcp.js", vm.Rows[1].ExpectedDisplay);
        Assert.True(vm.Rows[2].IsRegistered);
        Assert.Equal("~/.codex/config.toml.bak-1", vm.Rows[2].BackupDisplay);
    }

    [Fact]
    public async Task Load_ExistsFalse_ShowsMissingConfigText()
    {
        var (vm, client, _, _) = NewVm();
        client.Replies["mcp.status"] = """[{"tool":"zcode","configPath":"x","exists":false,"status":"missing"}]""";
        await vm.LoadAsync();
        Assert.Equal("未检测到配置文件", vm.Rows[0].ConfigPathDisplay);
    }

    [Fact]
    public async Task Register_UpdatesRows_ShowsCountAndBackup()
    {
        var (vm, client, _, _) = NewVm();
        client.Replies["mcp.status"] = """[{"tool":"zcode","configPath":"~/.zcode/cli/config.json","exists":true,"expectedCommand":"node","expectedArgs":["mcp.js"],"status":"missing"}]""";
        client.Replies["mcp.register"] = """[{"tool":"zcode","status":"registered","configPath":"~/.zcode/cli/config.json","backupPath":"~/.zcode/cli/config.json.bak-1","backupAt":"2026-12-10T10:00:00Z"}]""";
        await vm.LoadAsync();
        vm.Rows[0].IsSelected = true;
        // 注册后 VM 会重检（LoadAsync）——重检脚本改为 registered（真实 sidecar 语义）
        client.Replies["mcp.status"] = """[{"tool":"zcode","configPath":"~/.zcode/cli/config.json","exists":true,"command":"node","args":["mcp.js"],"expectedCommand":"node","expectedArgs":["mcp.js"],"status":"registered","backupPath":"~/.zcode/cli/config.json.bak-1","registeredAt":"2026-12-10T10:00:00Z"}]""";

        await vm.RegisterAsync(vm.SelectedTools);

        var (channel, payload) = Assert.Single(client.Requests, r => r.Channel == "mcp.register");
        Assert.Contains("\"tools\":[\"zcode\"]", B3.ToJson(payload));
        Assert.Equal("已注册 1 个工具", vm.StatusText);
        Assert.True(vm.Rows[0].IsRegistered); // mcp.register 后重检补齐完整行
    }

    [Fact]
    public async Task Register_NoSelection_NotSent()
    {
        var (vm, client, _, _) = NewVm();
        await vm.RegisterAsync(vm.SelectedTools);
        Assert.Empty(client.Requests);
    }

    [Fact]
    public async Task Register_Failure_ShowsPageSpecText()
    {
        var (vm, client, _, _) = NewVm();
        client.Errors["mcp.register"] = new SidecarException(SidecarException.FailureKind.Envelope, "no node", "MCP_NODE_NOT_FOUND");

        await vm.RegisterAsync(["zcode"]);

        Assert.Contains("找不到 Node.js", vm.FailureText);
    }

    [Fact]
    public async Task Register_McpToolUnknown_Rejected()
    {
        var (vm, client, _, _) = NewVm();
        client.Errors["mcp.register"] = new SidecarException(SidecarException.FailureKind.Envelope, "bad tool", "MCP_TOOL_UNKNOWN");

        await vm.RegisterAsync(["zcode"]);

        Assert.Equal("未知工具", vm.FailureText);
    }

    [Fact]
    public async Task Export_ShowsFragment_Entry_AndNodePlaceholderHint()
    {
        var (vm, client, _, _) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"cursor","format":"json","fragment":"{\n  \"mcpServers\": {}\n}","entry":{"command":"<node 路径>","args":["mcp.js"]}}""";
        // warning 经 #warning 脚本键
        client.Replies["mcp.export#warning"] = """{"code":"MCP_NODE_NOT_FOUND","message":"未找到 Node.js"}""";

        await vm.ExportAsync("cursor");

        Assert.NotNull(vm.ExportResult);
        Assert.Equal(ConfigFormatCodes.Json, vm.ExportResult!.Format);
        Assert.Contains("mcpServers", vm.ExportResult.Fragment);
        Assert.Equal("<node 路径>", vm.ExportResult.Entry.Command);
        Assert.True(vm.HasNodePlaceholderHint);
        Assert.Contains("占位符", vm.ExportNodeHint);
    }

    [Fact]
    public async Task Export_NoWarning_NoHint()
    {
        var (vm, client, _, _) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"codex","format":"toml","fragment":"[mcp_servers.adbdeck]","entry":{"command":"node","args":["mcp.js"]}}""";

        await vm.ExportAsync("codex");

        Assert.False(vm.HasNodePlaceholderHint);
        Assert.Equal("[mcp_servers.adbdeck]", vm.ExportResult!.Fragment);
    }

    [Fact]
    public async Task Export_McpToolUnknown_ShowsUnknownTool()
    {
        var (vm, client, _, _) = NewVm();
        client.Errors["mcp.export"] = new SidecarException(SidecarException.FailureKind.Envelope, "x", "MCP_TOOL_UNKNOWN");

        await vm.ExportAsync("zcode");

        Assert.Equal("未知工具", vm.FailureText);
        Assert.Null(vm.ExportResult);
    }

    [Fact]
    public void CopyFragment_UsesClipboard_ShowsCopied()
    {
        var (vm, client, clipboard, _) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"zcode","format":"json","fragment":"{}","entry":{"command":"node","args":[]}}""";
        _ = vm.ExportAsync("zcode");

        vm.CopyFragment();

        Assert.Equal("{}", clipboard.LastCopied);
        Assert.Equal("已复制", vm.StatusText);
    }

    [Fact]
    public async Task SaveFragment_WritesText_ShowsSavedPath()
    {
        var (vm, client, _, store) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"zcode","format":"json","fragment":"{}","entry":{"command":"node","args":[]}}""";
        await vm.ExportAsync("zcode");

        await vm.SaveFragmentAsync();

        Assert.Null(vm.FailureText);
        // PickSaveFragmentPathAsync 未注入 → 不写入（View 注入后才有路径）
        Assert.Null(store.LastPath);
    }

    [Fact]
    public async Task SaveFragment_WithPicker_WritesAndReports()
    {
        var (vm, client, _, store) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"codex","format":"toml","fragment":"[mcp_servers.adbdeck]","entry":{"command":"node","args":[]}}""";
        await vm.ExportAsync("codex");
        vm.PickSaveFragmentPathAsync = () => Task.FromResult<string?>("C:/frag/adbdeck-mcp.toml");

        await vm.SaveFragmentAsync();

        Assert.Equal("C:/frag/adbdeck-mcp.toml", store.LastPath);
        Assert.Equal("[mcp_servers.adbdeck]", store.LastContent);
        Assert.Equal("已保存到 C:/frag/adbdeck-mcp.toml", vm.StatusText);
    }

    [Fact]
    public async Task SaveFragment_WriteFailure_ShowsSysWriteFailedText()
    {
        var (vm, client, _, store) = NewVm();
        client.Replies["mcp.export"] = """{"tool":"zcode","format":"json","fragment":"{}","entry":{"command":"node","args":[]}}""";
        await vm.ExportAsync("zcode");
        store.FailWrite = true;
        vm.PickSaveFragmentPathAsync = () => Task.FromResult<string?>("C:/frag/x.json");

        await vm.SaveFragmentAsync();

        Assert.Equal("保存失败，检查目标路径", vm.FailureText); // SYS_WRITE_FAILED 文案
    }
}

public class SettingsFullViewModelTests
{
    private static FakeSidecarClient FullClient() => new()
    {
        Replies =
        {
            ["settings.get"] = """{"adbPath":null,"locale":"zh-CN","lastSerial":"a","hubPort":null,"rememberLastDevice":true}""",
            ["env.detect"] = """{"ok":true,"path":"D:/platform-tools/adb.exe","version":"34.0.5","source":"manual"}""",
            ["hub.status"] = """{"port":9713,"connections":2,"status":"listening"}""",
            ["app.info"] = """{"version":"0.1.0","coreVersion":"0.3.0","nodeVersion":"22.12.0","electron":"","platform":"win32"}""",
        },
    };

    [Fact]
    public async Task Activate_LoadsAllFourCards()
    {
        var client = FullClient();
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        // 区块 A：AdbEnv
        Assert.Equal("D:/platform-tools/adb.exe", vm.AdbPathDisplay);
        Assert.Equal("34.0.5", vm.VersionDisplay);
        Assert.Equal("手动指定", vm.SourceLabel);
        Assert.Null(vm.EnvErrorText);
        // 区块 B
        Assert.True(vm.RememberLastDevice);
        // 区块 C：hub
        Assert.Equal("监听中", vm.HubStatusLabel);
        Assert.Equal("9713", vm.HubPortDisplay);
        Assert.Equal("2", vm.HubConnectionsDisplay);
        // 区块 D：关于
        Assert.Equal("0.1.0", vm.AboutVersion);
        Assert.Equal("0.3.0", vm.AboutCoreVersion);
        Assert.Equal("22.12.0", vm.AboutNodeVersion);
        Assert.Equal("—", vm.AboutElectron); // WinUI3 无 Electron
        Assert.Equal("Windows", vm.AboutPlatform);
        Assert.Null(vm.ErrorText);
    }

    [Fact]
    public async Task EnvNotOk_ShowsNotFoundAndError()
    {
        var client = FullClient();
        client.Replies["env.detect"] = """{"ok":false,"path":null,"version":null,"source":null,"error":{"code":"ADB_ENV_NOT_FOUND","message":"adb not found"}}""";
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.Equal("未找到 adb", vm.AdbPathDisplay); // ok=false →「未找到 adb」
        Assert.Contains("adb not found", vm.EnvErrorText);
    }

    [Fact]
    public async Task EventEnv_UpdatesDisplay()
    {
        var client = FullClient();
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());
        await vm.ActivateAsync();

        client.FireEnvEvent(new AdbEnv { Ok = true, Path = "E:/new/adb.exe", Version = "35", Source = AdbSourceCodes.Env });

        Assert.Equal("E:/new/adb.exe", vm.AdbPathDisplay); // 随 event.env 回显（O-7）
        Assert.Equal("环境变量", vm.SourceLabel);
        Assert.Equal("35", vm.VersionDisplay);
    }

    [Fact]
    public async Task EventHub_UpdatesConnections()
    {
        var client = FullClient();
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());
        await vm.ActivateAsync();

        client.FireHubEvent(new HubStatus { Port = 9713, Connections = 5, Status = "listening" });
        Assert.Equal("5", vm.HubConnectionsDisplay);

        client.FireHubEvent(new HubStatus { Port = null, Connections = 0, Status = "stopped" });
        Assert.Equal("已停止", vm.HubStatusLabel);
        Assert.Equal("—", vm.HubPortDisplay);
    }

    [Fact]
    public async Task SettingsGet_CorruptWarning_ShowsStoreWarning()
    {
        var client = FullClient();
        client.Replies["settings.get#warning"] = """{"code":"CFG_STORE_CORRUPT","message":"settings.json 损坏"}""";
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());

        await vm.ActivateAsync();

        Assert.True(vm.HasStoreWarning);
        Assert.Equal(SettingsViewModel.StoreCorruptText, vm.StoreWarning); // warning 信封（IPC-1）
    }

    [Fact]
    public async Task SetAdbPath_ConfirmedByEventEnv_Feedback()
    {
        var client = FullClient();
        client.Replies["env.setAdbPath"] = """{"env":{"ok":true,"path":"E:/adb/adb.exe","version":"35","source":"manual"}}""";
        var vm = new SettingsViewModel(client, new SettingsService(client), _ => { }, new InlineDispatcher());
        await vm.ActivateAsync();

        await vm.SetAdbPathAsync("E:/adb/adb.exe");
        Assert.Equal("已更新，正在重新检测", vm.StatusText);

        // sidecar 广播 event.env → 界面回显（O-7）
        client.FireEnvEvent(new AdbEnv { Ok = true, Path = "E:/adb/adb.exe", Version = "35", Source = AdbSourceCodes.Manual });
        Assert.Equal("E:/adb/adb.exe", vm.AdbPathDisplay);
    }

    [Fact]
    public void Locale_FixedZhCn()
    {
        Assert.Equal("简体中文", SettingsViewModel.LocaleLabel);
        Assert.Contains("后续版本", SettingsViewModel.LocaleHint);
        Assert.Contains("客户端未运行时代理仍可工作", SettingsViewModel.HubHint);
    }
}
