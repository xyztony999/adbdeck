// SidecarClient——hub 通道客户端（api-client-winui §3）。
//
// 帧协议（device-console-ipc §4.4.4 信封语义，同 packages/mcp-server/src/hub/frames.ts）：
//   信封 { v: 1, type, sentAt, … }，JSON 文本帧，上限 8 MB；
//   请求帧  { v, type: "<channel>", id, sentAt, payload }        —— 例 type: "devices.list"
//   响应帧  { v, type: "<channel>", id, sentAt, ok, data | error{ code, message, suggestion } }
//   事件帧  { v, type: "event.devices", sentAt, event | payload } —— 载荷 { kind, device?, at }
//   首帧 hub.hello（连接建立后立即发送，服务端 5 s 内要求，4002）；hub.welcome 仅信息。
//
// 连接：ClientWebSocket → ws://127.0.0.1:<port>/hub?token=<token>（WC-03：只连回环；连接信息来自发现文件）。
// 请求：TaskCompletionSource 按帧 id 配对；超时 / 通道错误 / 错误信封归一为 SidecarException（能力层 code 原样透传 WC-06）。
// 事件：event.devices 广播 → IObservable<DeviceChangeEvent>（ViewModel 订阅）。
// 断线：指数退避重连（1 s 起，上限 10 s）；重连成功触发 Connected，由上层重新拉取 devices.list 对账。

using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Adbdeck.WinClient.Models;

namespace Adbdeck.WinClient.Services;

/// <summary>通道连接状态变化与事件的对外出口。</summary>
public interface ISidecarClient : IAsyncDisposable
{
    /// <summary>当前是否持有已打开的连接。</summary>
    bool IsConnected { get; }

    /// <summary>连接建立（首连与每次重连成功）；订阅方应重新拉取 devices.list 对账（api-client-winui §3）。</summary>
    event Action? Connected;

    /// <summary>连接断开（横幅「通道未连接，重试中」）。</summary>
    event Action? Disconnected;

    /// <summary>event.devices 广播流。</summary>
    IObservable<DeviceChangeEvent> DeviceEvents { get; }

    /// <summary>请求-响应：发送请求帧并等待按 id 配对的响应；错误信封 → SidecarException(FailureKind.Envelope)。</summary>
    Task<T> RequestAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null);

    /// <summary>设备列表（devices.list）。</summary>
    Task<List<Device>> ListDevicesAsync(CancellationToken cancellationToken = default);

    /// <summary>启动后台连接循环（立即返回；重连在后台持续进行）。</summary>
    void Start();

    /// <summary>停止连接循环并关闭连接。</summary>
    Task StopAsync();
}

public sealed class SidecarClient : ISidecarClient
{
    private const string HelloType = "hub.hello";
    private const string WelcomeType = "hub.welcome";
    private const string DeviceEventType = "event.devices";

    private readonly Func<SidecarEndpoint?> _readEndpoint;
    private readonly JsonSerializerOptions _json;
    private readonly TimeSpan _connectTimeout;
    private readonly TimeSpan _defaultRequestTimeout;
    private readonly TimeSpan _backoffInitial;
    private readonly TimeSpan _backoffMax;
    private readonly Func<TimeSpan, CancellationToken, Task> _delay;
    private readonly string _helloName;
    private readonly string _helloVersion;
    private readonly Action<string>? _log;

    private readonly ConcurrentDictionary<long, TaskCompletionSource<WireFrame>> _pending = new();
    private readonly DeviceEventStream _deviceEvents = new();
    private readonly CancellationTokenSource _lifetime = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private Task _loop = Task.CompletedTask;
    private long _nextId;
    private volatile ClientWebSocket? _socket;
    private volatile bool _running;
    private int _generation;

    public SidecarClient(SidecarClientOptions? options = null)
    {
        var o = options ?? new SidecarClientOptions();
        _readEndpoint = o.ReadEndpoint;
        _connectTimeout = o.ConnectTimeout;
        _defaultRequestTimeout = o.RequestTimeout;
        _backoffInitial = o.BackoffInitial;
        _backoffMax = o.BackoffMax;
        _delay = o.Delay ?? ((t, ct) => Task.Delay(t, ct));
        _helloName = o.ClientName;
        _helloVersion = o.ClientVersion;
        _log = o.Log;
        _json = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true,
        };
    }

    public bool IsConnected => _socket is { State: WebSocketState.Open };

    public event Action? Connected;

    public event Action? Disconnected;

    public IObservable<DeviceChangeEvent> DeviceEvents => _deviceEvents;

    public void Start()
    {
        if (_running)
        {
            return;
        }

        _running = true;
        _loop = Task.Run(() => RunLoopAsync(_lifetime.Token));
    }

    public async Task StopAsync()
    {
        _running = false;
        try
        {
            await _lifetime.CancelAsync().ConfigureAwait(false);
        }
        catch (ObjectDisposedException)
        {
            // 已释放
        }

        if (_loop != Task.CompletedTask)
        {
            try
            {
                await _loop.ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // 预期退出路径
            }
        }

        await CloseSocketAsync(_socket).ConfigureAwait(false);
    }

    public async ValueTask DisposeAsync()
    {
        await StopAsync().ConfigureAwait(false);
        _sendLock.Dispose();
        _lifetime.Dispose();
        _deviceEvents.Complete();
    }

    /// <summary>设备列表（devices.list）。</summary>
    public Task<List<Device>> ListDevicesAsync(CancellationToken cancellationToken = default) =>
        RequestAsync<List<Device>>("devices.list", null, cancellationToken);

    public async Task<T> RequestAsync<T>(string channel, object? payload, CancellationToken cancellationToken = default, TimeSpan? timeout = null)
    {
        var socket = _socket;
        if (socket is null || socket.State != WebSocketState.Open)
        {
            // 不在此等待重连：调用方（ViewModel）的请求是用户动作，通道未建立时立即失败并呈现横幅语义
            throw new SidecarException(SidecarException.FailureKind.NotConnected, "通道未连接");
        }

        var id = Interlocked.Increment(ref _nextId);
        var frame = new WireFrame
        {
            Type = channel,
            Id = id,
            SentAt = DateTimeOffset.UtcNow.ToString("o"),
            Payload = payload is null ? null : JsonSerializer.SerializeToElement(payload, _json),
        };
        var text = JsonSerializer.Serialize(frame, _json);

        var tcs = new TaskCompletionSource<WireFrame>(TaskCreationOptions.RunContinuationsAsynchronously);
        _pending[id] = tcs;
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var effective = timeout ?? _defaultRequestTimeout;
        timeoutCts.CancelAfter(effective);
        // 区分两种取消来源：外部取消（用户取消截图等）→ TaskCanceledException（取消语义，不算失败）；
        // 仅 linked token 自己到时（真超时）→ SidecarException(FailureKind.Timeout)
        using var registration = timeoutCts.Token.Register(() =>
        {
            if (cancellationToken.IsCancellationRequested)
            {
                tcs.TrySetCanceled(cancellationToken);
            }
            else
            {
                tcs.TrySetException(new SidecarException(SidecarException.FailureKind.Timeout, $"请求 {channel} 超时（{(int)effective.TotalSeconds} 秒）"));
            }
        });

        try
        {
            await _sendLock.WaitAsync(timeoutCts.Token).ConfigureAwait(false);
            try
            {
                if (socket.State != WebSocketState.Open)
                {
                    throw new SidecarException(SidecarException.FailureKind.Disconnected, "通道已断开，重试中");
                }

                var bytes = Encoding.UTF8.GetBytes(text);
                if (bytes.Length > SidecarDiscoveryFile.FrameMaxBytes)
                {
                    throw new SidecarException(SidecarException.FailureKind.Disconnected, $"帧超过 8 MB（{channel}）");
                }

                await socket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, timeoutCts.Token).ConfigureAwait(false);
            }
            finally
            {
                _sendLock.Release();
            }

            var reply = await tcs.Task.ConfigureAwait(false);
            return DecodeReply<T>(reply);
        }
        catch (WebSocketException)
        {
            throw new SidecarException(SidecarException.FailureKind.Disconnected, "通道已断开，重试中");
        }
        finally
        {
            _pending.TryRemove(id, out _);
        }
    }

    private T DecodeReply<T>(WireFrame reply)
    {
        if (reply.Ok == true)
        {
            if (typeof(T) == typeof(VoidReply))
            {
                return (T)(object)new VoidReply();
            }

            if (reply.Data is { ValueKind: not JsonValueKind.Null and not JsonValueKind.Undefined } data)
            {
                return data.Deserialize<T>(_json)
                    ?? throw new SidecarException(SidecarException.FailureKind.Envelope, "响应 data 缺失", "SYS_INTERNAL_ERROR");
            }

            // data 为 null / 缺省：仅当 T 可空或为引用类型默认时返回默认（ void 已前置处理）
            return default(T) is null
                ? default!
                : throw new SidecarException(SidecarException.FailureKind.Envelope, "响应 data 缺失", "SYS_INTERNAL_ERROR");
        }

        var error = reply.Error ?? new SidecarError { Code = "SYS_INTERNAL_ERROR", Message = "响应缺少 error 信封" };
        throw SidecarException.FromEnvelope(error);
    }

    private async Task RunLoopAsync(CancellationToken ct)
    {
        var backoff = _backoffInitial;
        while (!ct.IsCancellationRequested)
        {
            ClientWebSocket? socket = null;
            var connectedThisRound = false;
            try
            {
                socket = await ConnectOnceAsync(ct).ConfigureAwait(false);
                if (socket is null)
                {
                    // 本轮失败：退避后重试
                }
                else
                {
                    _socket = socket;
                    var generation = Interlocked.Increment(ref _generation);
                    connectedThisRound = true;
                    backoff = _backoffInitial;
                    Connected?.Invoke();
                    await ReceiveLoopAsync(socket, generation, ct).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _log?.Invoke($"SidecarClient 连接循环异常：{ex.Message}");
            }
            finally
            {
                if (_socket == socket)
                {
                    _socket = null;
                }

                await CloseSocketAsync(socket).ConfigureAwait(false);
                if (connectedThisRound)
                {
                    FailPending(FailureFor(null));
                    Disconnected?.Invoke();
                }
            }

            try
            {
                await _delay(backoff, ct).ConfigureAwait(false);
                backoff = TimeSpan.FromMilliseconds(Math.Min(backoff.TotalMilliseconds * 2, _backoffMax.TotalMilliseconds));
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
        }
    }

    private static SidecarException FailureFor(ClientWebSocket? _) =>
        new(SidecarException.FailureKind.Disconnected, "通道已断开，重试中");

    private async Task<ClientWebSocket?> ConnectOnceAsync(CancellationToken ct)
    {
        var endpoint = _readEndpoint();
        if (endpoint is null)
        {
            return null;
        }

        var socket = new ClientWebSocket();
        try
        {
            var uri = new Uri($"ws://127.0.0.1:{endpoint.Port}/hub?token={Uri.EscapeDataString(endpoint.Token)}");
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(_connectTimeout);
            await socket.ConnectAsync(uri, timeoutCts.Token).ConfigureAwait(false);
            // 首帧 hub.hello（同 client.ts：连接建立后立即发送）
            var hello = new WireFrame
            {
                Type = HelloType,
                SentAt = DateTimeOffset.UtcNow.ToString("o"),
                Payload = JsonSerializer.SerializeToElement(new
                {
                    name = _helloName,
                    version = _helloVersion,
                    pid = Environment.ProcessId,
                }, _json),
            };
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(hello, _json));
            await socket.SendAsync(bytes, WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
            return socket;
        }
        catch (Exception ex) when (ex is WebSocketException or InvalidOperationException or UriFormatException)
        {
            _log?.Invoke($"SidecarClient 连接失败：{ex.Message}");
            await CloseSocketAsync(socket).ConfigureAwait(false);
            return null;
        }
    }

    private async Task ReceiveLoopAsync(ClientWebSocket socket, int generation, CancellationToken ct)
    {
        var buffer = new byte[64 * 1024];
        while (!ct.IsCancellationRequested && socket.State == WebSocketState.Open)
        {
            var total = 0;
            WebSocketReceiveResult result;
            var chunks = new List<ArraySegment<byte>>();
            do
            {
                var segment = new ArraySegment<byte>(buffer, 0, buffer.Length);
                result = await socket.ReceiveAsync(segment, ct).ConfigureAwait(false);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    var code = result.CloseStatus;
                    _log?.Invoke($"SidecarClient 连接被服务端关闭（code={(code.HasValue ? (int)code : 0)}）");
                    await CloseSocketAsync(socket).ConfigureAwait(false);
                    return;
                }

                if (total + result.Count > SidecarDiscoveryFile.FrameMaxBytes)
                {
                    // 超过 8 MB：与服务器对非法帧同语义，断开重连（4003 方向）
                    _log?.Invoke("SidecarClient 帧超过 8 MB，断开重连");
                    await CloseSocketAsync(socket).ConfigureAwait(false);
                    return;
                }

                chunks.Add(new ArraySegment<byte>(buffer, total, result.Count));
                total += result.Count;
            }
            while (!result.EndOfMessage);

            var text = Encoding.UTF8.GetString(chunks.SelectMany(c => c).ToArray());
            HandleFrame(text, generation);
        }
    }

    private void HandleFrame(string text, int generation)
    {
        WireFrame frame;
        try
        {
            frame = JsonSerializer.Deserialize<WireFrame>(text, _json)
                ?? throw new JsonException("空帧");
        }
        catch (JsonException ex)
        {
            // 帧非法：不杀连接（服务器侧负责 4003），记一行诊断继续收
            _log?.Invoke($"SidecarClient 帧解析失败：{ex.Message}");
            return;
        }

        if (frame.V != SidecarDiscoveryFile.ProtocolVersion)
        {
            _log?.Invoke($"SidecarClient 收到未知协议帧 v={frame.V}，忽略");
            return;
        }

        // hub.welcome 仅为信息（同 client.ts：不处理）
        if (frame.Type == WelcomeType || frame.Type == HelloType)
        {
            return;
        }

        // 配对响应：id 命中未决请求
        if (frame.Id is { } id && _pending.TryRemove(id, out var tcs))
        {
            tcs.TrySetResult(frame);
            return;
        }

        // 事件帧：event.devices 广播（兼容 event 包装与裸 payload 两种写法）
        if (frame.Type == DeviceEventType)
        {
            try
            {
                var payloadEl = frame.Event is { ValueKind: JsonValueKind.Object } e
                    ? e
                    : frame.Payload is { ValueKind: JsonValueKind.Object } p ? p : default;
                if (payloadEl.ValueKind == JsonValueKind.Object)
                {
                    var change = payloadEl.Deserialize<DeviceChangeEvent>(_json);
                    if (change is not null)
                    {
                        _deviceEvents.Publish(change);
                    }
                }
            }
            catch (JsonException ex)
            {
                _log?.Invoke($"SidecarClient event.devices 载荷解析失败：{ex.Message}");
            }
        }
    }

    private void FailPending(SidecarException failure)
    {
        foreach (var id in _pending.Keys)
        {
            if (_pending.TryRemove(id, out var tcs))
            {
                tcs.TrySetException(failure);
            }
        }
    }

    private static async Task CloseSocketAsync(WebSocket? socket)
    {
        if (socket is null)
        {
            return;
        }

        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            if (socket.State == WebSocketState.Open)
            {
                await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, null, cts.Token).ConfigureAwait(false);
            }
            else
            {
                socket.Abort();
            }
        }
        catch
        {
            socket.Abort();
        }
        finally
        {
            socket.Dispose();
        }
    }

    /// <summary>void 响应的占位（settings.update 等仍回 data，但本客户端允许 data 缺省的调用）。</summary>
    private sealed class VoidReply
    {
    }
}

public sealed class SidecarClientOptions
{
    /// <summary>读取连接端点（默认读用户目录发现文件；测试注入内存服务器端点，WC-04）。</summary>
    public Func<SidecarEndpoint?> ReadEndpoint { get; init; } = () => SidecarDiscoveryFile.Read(SidecarDiscoveryFile.DefaultPath());

    public TimeSpan ConnectTimeout { get; init; } = TimeSpan.FromSeconds(3);

    public TimeSpan RequestTimeout { get; init; } = TimeSpan.FromSeconds(30);

    /// <summary>指数退避起点（api-client-winui §3：1 s）。</summary>
    public TimeSpan BackoffInitial { get; init; } = TimeSpan.FromSeconds(1);

    /// <summary>指数退避上限（api-client-winui §3：10 s）。</summary>
    public TimeSpan BackoffMax { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>退避等待（测试注入零延迟）。</summary>
    public Func<TimeSpan, CancellationToken, Task>? Delay { get; init; }

    public string ClientName { get; init; } = "adbdeck-winui";

    public string ClientVersion { get; init; } = "0.1.0";

    public Action<string>? Log { get; init; }
}

/// <summary>线帧 DTO（信封 { v, type, sentAt, … }）。</summary>
public sealed class WireFrame
{
    [System.Text.Json.Serialization.JsonPropertyName("v")]
    public int V { get; set; } = 1;

    [System.Text.Json.Serialization.JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [System.Text.Json.Serialization.JsonPropertyName("sentAt")]
    public string SentAt { get; set; } = string.Empty;

    [System.Text.Json.Serialization.JsonPropertyName("id")]
    public long? Id { get; set; }

    [System.Text.Json.Serialization.JsonPropertyName("payload")]
    public JsonElement? Payload { get; set; }

    [System.Text.Json.Serialization.JsonPropertyName("event")]
    public JsonElement? Event { get; set; }

    [System.Text.Json.Serialization.JsonPropertyName("ok")]
    public bool? Ok { get; set; }

    [System.Text.Json.Serialization.JsonPropertyName("data")]
    public JsonElement? Data { get; set; }

    [System.Text.Json.Serialization.JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}

/// <summary>最小 IObservable 实现（不引 Reactive 包；依赖锁定规则）。</summary>
internal sealed class DeviceEventStream : IObservable<DeviceChangeEvent>
{
    private readonly object _gate = new();
    private readonly List<Subscription> _subscriptions = [];

    public void Publish(DeviceChangeEvent change)
    {
        lock (_gate)
        {
            foreach (var s in _subscriptions.ToArray())
            {
                s.OnNext(change);
            }
        }
    }

    public void Complete()
    {
        lock (_gate)
        {
            foreach (var s in _subscriptions.ToArray())
            {
                s.OnCompleted();
            }

            _subscriptions.Clear();
        }
    }

    public IDisposable Subscribe(IObserver<DeviceChangeEvent> observer)
    {
        ArgumentNullException.ThrowIfNull(observer);
        var sub = new Subscription(this, observer);
        lock (_gate)
        {
            _subscriptions.Add(sub);
        }

        return sub;
    }

    private sealed class Subscription(DeviceEventStream owner, IObserver<DeviceChangeEvent> observer) : IDisposable
    {
        public void OnNext(DeviceChangeEvent e) => observer.OnNext(e);

        public void OnCompleted() => observer.OnCompleted();

        public void Dispose()
        {
            lock (owner._gate)
            {
                owner._subscriptions.Remove(this);
            }
        }
    }
}

public static class ObservableExtensionsCompat
{
    /// <summary>把事件流转成 .NET 事件风格的订阅（ViewModel 用 Action 订阅更直接）。</summary>
    public static IDisposable Subscribe(this IObservable<DeviceChangeEvent> source, Action<DeviceChangeEvent> onNext) =>
        source.Subscribe(new ActionObserver(onNext));

    private sealed class ActionObserver(Action<DeviceChangeEvent> onNext) : IObserver<DeviceChangeEvent>
    {
        public void OnNext(DeviceChangeEvent value) => onNext(value);

        public void OnError(Exception error)
        {
        }

        public void OnCompleted()
        {
        }
    }
}
