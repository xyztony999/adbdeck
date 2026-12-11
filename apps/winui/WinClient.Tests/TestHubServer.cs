// 本地环回 WebSocket 服务器（WC-04 测试隔离）：TcpListener + 手工 101 握手 + WebSocket.CreateFromStream。
// 帧行为与 device-console-ipc §4.4.4 / sidecar hub 服务端同语义：hello 校验、按 id 配对回响应、event.devices 广播。

using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Adbdeck.WinClient.Services;

namespace Adbdeck.WinClient.Tests;

public sealed class TestHubServer : IDisposable
{
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _acceptLoop;
    private readonly object _gate = new();
    private readonly List<WebSocket> _sockets = [];

    /// <summary>已收到的首帧（hub.hello 载荷 JSON 文本）。</summary>
    public string? LastHello { get; private set; }

    /// <summary>收到的请求帧列表（响应配对与重连对账测试用）。</summary>
    public List<WireFrame> Requests { get; } = [];

    /// <summary>响应脚本：channel → 工厂(请求帧 → 响应帧)；未命中时回 { ok, data: null }。</summary>
    public Dictionary<string, Func<WireFrame, WireFrame>> Replies { get; } = [];

    /// <summary>不回任何响应帧（模拟 sidecar 挂起；请求仍记录）——超时 / 用户取消路径测试用。</summary>
    public bool SuppressReplies { get; set; }

    /// <summary>连接建立次数（重连测试断言用）。</summary>
    public int Connections { get; private set; }

    public int Port { get; }

    public string Token { get; } = "test-token-0123456789abcdef";

    /// <summary>收到的连接被强制断开（模拟 sidecar 崩溃）。</summary>
    public event Action? ClientDisconnected;

    public TestHubServer()
    {
        _listener = new TcpListener(IPAddress.Loopback, 0);
        _listener.Start();
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _acceptLoop = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    public SidecarEndpoint Endpoint => new(Port, Token);

    /// <summary>向所有已连接客户端广播 event.devices 帧（event 包装，同 hub 事件帧语义）。</summary>
    public Task BroadcastDeviceEventAsync(string json, CancellationToken ct = default) =>
        BroadcastEventAsync("event.devices", json, ct);

    /// <summary>广播任意事件帧（批次②：event.command / event.logcat / event.pairing 路由测试）。</summary>
    public async Task BroadcastEventAsync(string type, string json, CancellationToken ct = default)
    {
        var frame = new WireFrame
        {
            Type = type,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Event = JsonDocument.Parse(json).RootElement,
        };
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(frame, Json));
        WebSocket[] sockets;
        lock (_gate)
        {
            sockets = [.. _sockets];
        }

        foreach (var socket in sockets)
        {
            if (socket.State == WebSocketState.Open)
            {
                await socket.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
            }
        }
    }

    /// <summary>强制断开全部连接（模拟崩溃：不发 Close 帧）。</summary>
    public void AbortClients()
    {
        WebSocket[] sockets;
        lock (_gate)
        {
            sockets = [.. _sockets];
            _sockets.Clear();
        }

        foreach (var socket in sockets)
        {
            try
            {
                socket.Abort();
            }
            catch
            {
                // 已断开
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try
        {
            _listener.Stop();
        }
        catch
        {
        }

        AbortClients();
        try
        {
            _acceptLoop.Wait(2000);
        }
        catch
        {
        }
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient tcp;
            try
            {
                tcp = await _listener.AcceptTcpClientAsync(ct);
            }
            catch
            {
                return;
            }

            _ = Task.Run(() => HandleClientAsync(tcp, ct), ct);
        }
    }

    private async Task HandleClientAsync(TcpClient tcp, CancellationToken ct)
    {
        using (tcp)
        {
            var stream = tcp.GetStream();
            var handshake = await ReadHttpRequestAsync(stream, ct);
            var key = GetHeader(handshake, "Sec-WebSocket-Key");
            var tokenInUri = GetRequestUri(handshake) is { } uri
                ? System.Web.HttpUtility.ParseQueryString(uri).Get("token")
                : null;
            if (key is null || tokenInUri != Token)
            {
                // token 校验失败 → 关闭码 4001（契约 §4.4.4）：直接断开
                tcp.Close();
                return;
            }

            var accept = Convert.ToBase64String(
                SHA1.HashData(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            var response =
                "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                $"Sec-WebSocket-Accept: {accept}\r\n\r\n";
            var responseBytes = Encoding.ASCII.GetBytes(response);
            await stream.WriteAsync(responseBytes, ct);

            using var serverSocket = WebSocket.CreateFromStream(
                stream, isServer: true, subProtocol: null, keepAliveInterval: TimeSpan.FromSeconds(30));
            lock (_gate)
            {
                _sockets.Add(serverSocket);
                Connections++;
            }

            var buffer = new byte[64 * 1024];
            while (!ct.IsCancellationRequested && serverSocket.State == WebSocketState.Open)
            {
                var total = 0;
                WebSocketReceiveResult result;
                do
                {
                    result = await serverSocket.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        ClientDisconnected?.Invoke();
                        await serverSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, null, ct);
                        return;
                    }

                    total += result.Count;
                }
                while (!result.EndOfMessage);

                var text = Encoding.UTF8.GetString(buffer, 0, total);
                HandleFrame(text, serverSocket);
            }
        }
    }

    private void HandleFrame(string text, WebSocket socket)
    {
        WireFrame frame;
        try
        {
            frame = JsonSerializer.Deserialize<WireFrame>(text, Json) ?? throw new JsonException("空帧");
        }
        catch (JsonException)
        {
            return;
        }

        if (frame.Type == "hub.hello")
        {
            LastHello = JsonSerializer.Serialize(frame.Payload, Json);
            // 回 hub.welcome（仅信息）
            var welcome = new WireFrame { Type = "hub.welcome", SentAt = DateTimeOffset.UtcNow.ToString("o") };
            _ = SendAsync(socket, welcome);
            return;
        }

        if (frame.Id is not null)
        {
            lock (Requests)
            {
                Requests.Add(frame);
            }

            if (SuppressReplies)
            {
                return;
            }

            var reply = Replies.TryGetValue(frame.Type, out var factory)
                ? factory(frame)
                : new WireFrame
                {
                    Type = frame.Type,
                    Id = frame.Id,
                    SentAt = DateTimeOffset.UtcNow.ToString("o"),
                    Ok = true,
                };
            _ = SendAsync(socket, reply);
        }
    }

    private async Task SendAsync(WebSocket socket, WireFrame frame)
    {
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(frame, Json));
        if (socket.State == WebSocketState.Open)
        {
            await socket.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None);
        }
    }

    private static async Task<string> ReadHttpRequestAsync(NetworkStream stream, CancellationToken ct)
    {
        var sb = new StringBuilder();
        var buffer = new byte[4096];
        while (!sb.ToString().Contains("\r\n\r\n"))
        {
            var read = await stream.ReadAsync(buffer, ct);
            if (read == 0)
            {
                break;
            }

            sb.Append(Encoding.ASCII.GetString(buffer, 0, read));
        }

        return sb.ToString();
    }

    private static string? GetHeader(string request, string name)
    {
        foreach (var line in request.Split("\r\n"))
        {
            var idx = line.IndexOf(':');
            if (idx > 0 && line[..idx].Trim().Equals(name, StringComparison.OrdinalIgnoreCase))
            {
                return line[(idx + 1)..].Trim();
            }
        }

        return null;
    }

    private static string? GetRequestUri(string request)
    {
        var first = request.Split("\r\n").FirstOrDefault();
        if (first is null)
        {
            return null;
        }

        var parts = first.Split(' ');
        if (parts.Length < 2)
        {
            return null;
        }

        // 只取查询串（ParseQueryString 需要去掉路径部分）
        var query = parts[1];
        var qIndex = query.IndexOf('?');
        return qIndex >= 0 ? query[(qIndex + 1)..] : null;
    }
}
