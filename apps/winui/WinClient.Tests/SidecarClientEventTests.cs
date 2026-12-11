// SidecarClient 事件帧路由测试（批次②）：event.command / event.logcat / event.pairing 广播帧
// 经本地环回 WebSocket 服务器分发到对应 IObservable（WC-04 测试隔离；帧语义 device-console-ipc §4.4.3）。

using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Xunit;

namespace Adbdeck.WinClient.Tests;

public class SidecarClientEventTests
{
    private static SidecarClientOptions Options(Func<SidecarEndpoint?> readEndpoint) => new()
    {
        ReadEndpoint = readEndpoint,
        ConnectTimeout = TimeSpan.FromSeconds(3),
        RequestTimeout = TimeSpan.FromSeconds(5),
        BackoffInitial = TimeSpan.FromMilliseconds(80),
        BackoffMax = TimeSpan.FromMilliseconds(200),
    };

    [Fact]
    public async Task CommandEvent_RoutedToTypedStream()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        CommandEvent? received = null;
        client.CommandEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastEventAsync("event.command", """
            {"commandId":"cmd_1","serial":"emu-5554","kind":"chunk","stream":"stderr","text":"boom\n"}
            """);

        await SidecarClientTests.WaitUntil(() => received is not null, "event.command 未分发");
        Assert.Equal(CommandEventKinds.Chunk, received!.Kind);
        Assert.Equal("cmd_1", received.CommandId);
        Assert.Equal(OutputStreamCodes.Stderr, received.Stream);
        Assert.Equal("boom\n", received.Text);
    }

    [Fact]
    public async Task LogcatEvent_WithLinesAndEnded_RoutedToTypedStream()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        LogcatEventPayload? received = null;
        client.LogcatEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastEventAsync("event.logcat", """
            {"sessionId":"log_1","serial":"emu-5554","lines":[{"time":"2026-12-10T10:00:00.123Z","pid":4321,"level":"E","tag":"CRASH","message":"fatal"}],"dropped":2,"ended":{"id":"log_1","serial":"emu-5554","startedAt":"2026-12-10T10:00:00Z","endReason":"device_lost","droppedLines":9}}
            """);

        await SidecarClientTests.WaitUntil(() => received is not null, "event.logcat 未分发");
        var line = Assert.Single(received!.Lines);
        Assert.Equal("E", line.Level);
        Assert.Equal(4321, line.Pid);
        Assert.Equal("fatal", line.Message);
        Assert.Equal(2, received.Dropped);
        Assert.Equal(LogcatEndReasonCodes.DeviceLost, received.Ended!.EndReason);
    }

    [Fact]
    public async Task PairingEvent_WithMethodAndError_RoutedToTypedStream()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        PairingEvent? received = null;
        client.PairingEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastEventAsync("event.pairing", """
            {"state":"waiting","method":"qr","host":"192.168.1.8"}
            """);

        await SidecarClientTests.WaitUntil(() => received is not null, "event.pairing 未分发");
        Assert.Equal(PairingStatusCodes.Waiting, received!.State);
        Assert.Equal(PairingMethodCodes.Qr, received.Method);

        await server.BroadcastEventAsync("event.pairing", """
            {"state":"failed","error":{"code":"DEV_PAIR_CODE_INVALID","message":"code mismatch"}}
            """);
        await SidecarClientTests.WaitUntil(() => received!.State == PairingStatusCodes.Failed, "failed 事件未分发");
        Assert.Equal("DEV_PAIR_CODE_INVALID", received.Error!.Code);
    }

    [Fact]
    public async Task DeviceEvents_StillRouted_AfterGenericStreams()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        DeviceChangeEvent? received = null;
        client.DeviceEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastDeviceEventAsync("""{"kind":"added","device":{"serial":"emu-5554","state":"device","transport":"usb","connectionMode":"usb","model":"Pixel 8"},"at":"2026-12-10T10:00:00Z"}""");

        await SidecarClientTests.WaitUntil(() => received is not null, "event.devices 未分发");
        Assert.Equal(DeviceChangeKindCodes.Added, received!.Kind);
        Assert.Equal("Pixel 8", received.Device!.Model);
    }

    [Fact]
    public async Task ShellRun_RequestFrame_CarriesPayload()
    {
        using var server = new TestHubServer();
        server.Replies["shell.run"] = frame => new WireFrame
        {
            Type = frame.Type,
            Id = frame.Id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Ok = true,
            Data = System.Text.Json.JsonSerializer.SerializeToElement(new CommandRecord
            {
                Id = "cmd_1",
                Serial = "emu-5554",
                Command = "ls",
                Status = CommandStatusCodes.Succeeded,
                ExitCode = 0,
                DurationMs = 5,
                StartedAt = "2026-12-10T10:00:00Z",
            }, TestJson()),
        };
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        var record = await client.RequestAsync<CommandRecord>("shell.run", new { serial = "emu-5554", command = "ls", timeoutMs = 30000 });

        Assert.Equal("cmd_1", record.Id);
        Assert.Equal(CommandStatusCodes.Succeeded, record.Status);
        // 服务端收到的请求帧载荷字段核对（同 PageSpec §2 shell.run 行）
        var sent = Assert.Single(server.Requests, f => f.Type == "shell.run");
        var payloadJson = sent.Payload!.Value.GetRawText();
        Assert.Contains("\"command\":\"ls\"", payloadJson);
        Assert.Contains("\"timeoutMs\":30000", payloadJson);
    }

    [Fact]
    public async Task LogcatStart_WithoutFilters_OmitsOptionalPayload()
    {
        using var server = new TestHubServer();
        server.Replies["logcat.start"] = frame => new WireFrame
        {
            Type = frame.Type,
            Id = frame.Id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Ok = true,
            Data = System.Text.Json.JsonSerializer.SerializeToElement(new LogcatSession
            {
                Id = "log_1",
                Serial = "emu-5554",
                StartedAt = "2026-12-10T10:00:00Z",
            }, TestJson()),
        };
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        var session = await client.RequestAsync<LogcatSession>("logcat.start", new { serial = "emu-5554" });

        Assert.Equal("log_1", session.Id);
        var sent = Assert.Single(server.Requests, f => f.Type == "logcat.start");
        var payloadJson = sent.Payload!.Value.GetRawText();
        Assert.DoesNotContain("filters", payloadJson); // 全空过滤 → 不传可选载荷
    }

    [Fact]
    public async Task TransferEvent_RoutedToTypedStream()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        FileTransfer? received = null;
        client.TransferEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastEventAsync("event.transfer", """
            {"id":"ft_1","serial":"emu-5554","direction":"push","local":"C:/a.apk","remote":"/sdcard/a.apk","bytes":512,"status":"running","startedAt":"2026-12-10T10:00:00Z"}
            """);

        await SidecarClientTests.WaitUntil(() => received is not null, "event.transfer 未分发");
        Assert.Equal(TransferDirectionCodes.Push, received!.Direction);
        Assert.Equal(512, received.Bytes);
        Assert.Equal(TransferStatusCodes.Running, received.Status);
    }

    [Fact]
    public async Task ActivityEvent_WithPng_RoutedToTypedStream()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        ActivityEvent? received = null;
        client.ActivityEvents.Subscribe(e => received = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        // MCP 来源 screenshot：png 以 base64 字段随帧（IPC-8：主进程已解码为字节）
        await server.BroadcastEventAsync("event.activity", """
            {"id":"evt_1","type":"screenshot","serial":"emu-5554","source":"mcp","at":"2026-12-10T10:00:00Z","payload":{"screenshotId":"scr_1","width":108,"height":240,"tookMs":30},"png":"aGVsbG8="}
            """);

        await SidecarClientTests.WaitUntil(() => received is not null, "event.activity 未分发");
        Assert.Equal(ActivityTypeCodes.Screenshot, received!.Type);
        Assert.Equal(ActivitySourceCodes.Mcp, received.Source);
        Assert.Equal("hello", System.Text.Encoding.UTF8.GetString(received.Png ?? [])); // base64 解码
    }

    [Fact]
    public async Task HubEvent_And_EnvEvent_RoutedToTypedStreams()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        HubStatus? hub = null;
        AdbEnv? env = null;
        client.HubEvents.Subscribe(h => hub = h);
        client.EnvEvents.Subscribe(e => env = e);
        client.Start();
        await SidecarClientTests.WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastEventAsync("event.hub", """{"port":9713,"connections":1,"status":"listening"}""");
        await server.BroadcastEventAsync("event.env", """{"ok":true,"path":"D:/adb.exe","version":"34","source":"manual"}""");

        await SidecarClientTests.WaitUntil(() => hub is not null, "event.hub 未分发");
        await SidecarClientTests.WaitUntil(() => env is not null, "event.env 未分发");
        Assert.Equal(9713, hub!.Port);
        Assert.Equal("listening", hub.Status);
        Assert.True(env!.Ok);
        Assert.Equal(AdbSourceCodes.Manual, env.Source);
    }

    private static System.Text.Json.JsonSerializerOptions TestJson() => new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
    };
}
