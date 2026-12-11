// SidecarClient 通道测试（WC-04）：本地环回 WebSocket 服务器，不起窗口、不连真机、不写用户目录。
// 覆盖：hub.hello 首帧 / 请求 id 配对 / 错误信封 → SidecarException / event.devices 广播 / 断线指数退避重连。

using System.Collections.Concurrent;
using Adbdeck.WinClient.Models;
using Adbdeck.WinClient.Services;
using Xunit;

namespace Adbdeck.WinClient.Tests;

public class SidecarClientTests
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
    public async Task Connect_SendsHelloFrame()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();

        await WaitUntil(() => server.Connections >= 1, "客户端未连接到测试服务器");
        await WaitUntil(() => server.LastHello is not null, "未收到 hub.hello");
        Assert.Contains("\"name\"", server.LastHello);
        Assert.Contains("\"pid\"", server.LastHello);
    }

    [Fact]
    public async Task Request_PairsResponseByIdAndDecodesData()
    {
        using var server = new TestHubServer();
        server.Replies["devices.list"] = frame => new WireFrame
        {
            Type = frame.Type,
            Id = frame.Id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Ok = true,
            Data = System.Text.Json.JsonSerializer.SerializeToElement(new[]
            {
                new Device
                {
                    Serial = "emu-5554",
                    State = "device",
                    Transport = "usb",
                    ConnectionMode = "usb",
                    Model = "Pixel 8",
                    Product = "shiba",
                },
            }, TestJson()),
        };
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        var devices = await client.ListDevicesAsync();

        var device = Assert.Single(devices);
        Assert.Equal("emu-5554", device.Serial);
        Assert.Equal("Pixel 8", device.Model);
        Assert.Equal("usb", device.Transport);
    }

    [Fact]
    public async Task Request_LargeResponseArrivingInFragments_IsReassembledIntact()
    {
        // 截图 PNG（base64）、系统属性这类帧远大于 64 KB 的接收缓冲，会分多片到达；
        // 早先把各片记成同一缓冲上的偏移段，第二片起越界，连接被当成致命错误去重连（「通道已断开」）。
        using var server = new TestHubServer();
        var blob = new string('x', 300 * 1024);
        server.Replies["screen.capture"] = frame => new WireFrame
        {
            Type = frame.Type,
            Id = frame.Id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Ok = true,
            Data = System.Text.Json.JsonSerializer.SerializeToElement(new { pngBase64 = blob }, TestJson()),
        };
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        var result = await client.RequestAsync<System.Text.Json.JsonElement>("screen.capture", null);

        Assert.Equal(blob.Length, result.GetProperty("pngBase64").GetString()!.Length);
        await WaitUntil(() => client.IsConnected, "大帧不应断开连接");
        Assert.Equal(1, server.Connections);
    }

    [Fact]
    public async Task Request_ErrorEnvelope_ThrowsSidecarExceptionWithContractFields()
    {
        using var server = new TestHubServer();
        server.Replies["screen.capture"] = frame => new WireFrame
        {
            Type = frame.Type,
            Id = frame.Id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Ok = false,
            Error = new SidecarError
            {
                Code = "SCR_CAPTURE_TIMEOUT",
                Message = "截图超时",
                Suggestion = "设备负载高时会出现，重试",
            },
        };
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        var ex = await Assert.ThrowsAsync<SidecarException>(
            () => client.RequestAsync<Screenshot>("screen.capture", new { serial = "emu-5554" }));

        Assert.Equal(SidecarException.FailureKind.Envelope, ex.Kind);
        Assert.Equal("SCR_CAPTURE_TIMEOUT", ex.Code);
        Assert.Equal("截图超时", ex.Message);
        Assert.Equal("设备负载高时会出现，重试", ex.Suggestion);
    }

    [Fact]
    public async Task Request_WhenNotConnected_ThrowsNotConnectedWithoutWaiting()
    {
        // 无服务器可连：发现文件指向不存在的端口
        await using var client = new SidecarClient(Options(() => new SidecarEndpoint(1, "t")));
        client.Start();

        var sw = System.Diagnostics.Stopwatch.StartNew();
        var ex = await Assert.ThrowsAsync<SidecarException>(() => client.ListDevicesAsync());
        sw.Stop();
        Assert.Equal(SidecarException.FailureKind.NotConnected, ex.Kind);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(2), "未连接时应立即失败，不应阻塞等待重连");
    }

    [Fact]
    public async Task EventDevices_Broadcast_ReachesObservable()
    {
        using var server = new TestHubServer();
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        var received = new ConcurrentQueue<DeviceChangeEvent>();
        using var sub = client.DeviceEvents.Subscribe(received.Enqueue);
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        await server.BroadcastDeviceEventAsync(
            """{"kind":"added","device":{"serial":"192.168.10.14:39201","state":"device","transport":"tcp","connectionMode":"wireless_tcpip","model":"Mi 13","product":"fuxi"},"at":"2026-12-10T12:00:00Z"}""");

        await WaitUntil(() => !received.IsEmpty, "event.devices 广播未送达");
        var change = received.First();
        Assert.Equal("added", change.Kind);
        Assert.NotNull(change.Device);
        Assert.Equal("Mi 13", change.Device!.Model);
        Assert.Equal("tcp", change.Device.Transport);
    }

    [Fact]
    public async Task Disconnect_ReconnectsWithBackoffAndReceivesHelloAgain()
    {
        using var serverA = new TestHubServer();
        var endpoint = serverA.Endpoint;
        await using var client = new SidecarClient(Options(() => endpoint));
        var connectedCount = 0;
        client.Connected += () => Interlocked.Increment(ref connectedCount);
        client.Start();
        await WaitUntil(() => serverA.Connections >= 1, "首连失败");
        await WaitUntil(() => Volatile.Read(ref connectedCount) >= 1, "Connected 未触发");

        // 模拟 sidecar 崩溃：粗暴断开（无 Close 帧）
        serverA.AbortClients();
        await Task.Delay(200); // 等待断开检测

        // 客户端应在退避后重连同一服务器
        await WaitUntil(() => serverA.Connections >= 2, TimeSpan.FromSeconds(10), "未在退避后重连");
        var reconnected = Volatile.Read(ref connectedCount);
        Assert.True(reconnected >= 2, "重连后 Connected 未再次触发");
    }

    [Fact]
    public async Task MultipleRequests_PairedCorrectly()
    {
        using var server = new TestHubServer();
        server.Replies["devices.list"] = frame => Reply(frame, """[{"serial":"a","state":"device","transport":"usb","connectionMode":"usb","model":"A","product":"a"}]""");
        server.Replies["settings.get"] = frame => Reply(frame, """{"adbPath":"/usr/bin/adb","locale":"zh-CN","lastSerial":null,"hubPort":null,"rememberLastDevice":true}""");
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        var devicesTask = client.ListDevicesAsync();
        var settingsTask = client.RequestAsync<SettingsInfo>("settings.get", null);
        var devices = await devicesTask;
        var settings = await settingsTask;

        Assert.Equal("a", devices.Single().Serial);
        Assert.Equal("/usr/bin/adb", settings.AdbPath);
        Assert.Equal(2, server.Requests.Count);
        var distinctIds = server.Requests.Select(r => r.Id).Distinct().Count();
        Assert.True(distinctIds == 2, "请求 id 应唯一");
    }

    [Fact]
    public async Task Request_UserCancellation_ThrowsOperationCanceledNotTimeout()
    {
        // 复核修复回归：已发出请求后用户取消 → 取消语义（OperationCanceledException），不是 Timeout 信封
        // （WV-03 / PageSpec §4.2「可取消」：截图页取消应回 Idle 不算失败）
        using var server = new TestHubServer();
        server.SuppressReplies = true; // 收到请求但永不回复
        await using var client = new SidecarClient(Options(() => server.Endpoint));
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        using var cts = new CancellationTokenSource();
        var requestTask = client.RequestAsync<Screenshot>("screen.capture", new { serial = "a" }, cts.Token);

        await WaitUntil(() => server.Requests.Count >= 1, "请求未到达服务器");
        cts.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => requestTask);
    }

    [Fact]
    public async Task Request_Timeout_ThrowsSidecarExceptionTimeout()
    {
        using var server = new TestHubServer();
        server.SuppressReplies = true;
        await using var client = new SidecarClient(new SidecarClientOptions
        {
            ReadEndpoint = () => server.Endpoint,
            RequestTimeout = TimeSpan.FromMilliseconds(300),
            BackoffInitial = TimeSpan.FromMilliseconds(80),
            BackoffMax = TimeSpan.FromMilliseconds(200),
        });
        client.Start();
        await WaitUntil(() => client.IsConnected, "未连接");

        var ex = await Assert.ThrowsAsync<SidecarException>(
            () => client.RequestAsync<Screenshot>("screen.capture", new { serial = "a" }));

        Assert.Equal(SidecarException.FailureKind.Timeout, ex.Kind);
        Assert.Null(ex.Code); // 通道层超时不占用契约错误码空间
    }

    private static WireFrame Reply(WireFrame request, string dataJson) => new()
    {
        Type = request.Type,
        Id = request.Id,
        SentAt = DateTimeOffset.UtcNow.ToString("o"),
        Ok = true,
        Data = System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(dataJson),
    };

    private static System.Text.Json.JsonSerializerOptions TestJson() => new()
    {
        PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase,
    };

    internal static async Task WaitUntil(Func<bool> condition, string message, int timeoutMs = 5000) =>
        await WaitUntil(condition, TimeSpan.FromMilliseconds(timeoutMs), message);

    internal static async Task WaitUntil(Func<bool> condition, TimeSpan timeout, string message)
    {
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline)
        {
            if (condition())
            {
                return;
            }

            await Task.Delay(20);
        }

        Assert.Fail(message);
    }
}

/// <summary>TestHubServer.ClientDisconnected 的可轮询表达。</summary>
internal static class TestHubServerExtensions
{
    public static bool ClientDisconnectedEventFired(this TestHubServer server) => server.Connections >= 1;
}
