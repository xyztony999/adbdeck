// 错误信封与异常：响应 { ok, data | error{ code, message, suggestion } }（api-client-winui §3）。
// 稳定错误码由 sidecar 原样透传核心（WC-06），客户端不新增、不改写能力层错误码。

using System.Text.Json.Serialization;

namespace Adbdeck.WinClient.Models;

/// <summary>错误信封的 error 对象：code / message / suggestion（建议列随契约透传，PageSpec §3）。</summary>
public sealed class SidecarError
{
    [JsonPropertyName("code")]
    public string Code { get; set; } = string.Empty;

    [JsonPropertyName("message")]
    public string Message { get; set; } = string.Empty;

    /// <summary>契约建议列（可缺省）。</summary>
    [JsonPropertyName("suggestion")]
    public string? Suggestion { get; set; }
}

/// <summary>响应信封：成功 { ok, data } / 失败 { ok, error }。</summary>
public sealed class SidecarEnvelope<T>
{
    [JsonPropertyName("ok")]
    public bool Ok { get; set; }

    [JsonPropertyName("data")]
    public T? Data { get; set; }

    [JsonPropertyName("error")]
    public SidecarError? Error { get; set; }
}

/// <summary>
/// 通道异常：能力层错误携带 sidecar 原样透传的 code / message / suggestion（WC-06）；
/// 通道层错误（未连接 / 超时 / 断开）以 Kind 标记、Code 为空——不占用契约错误码空间（api-client-winui §5：本模块不新增错误码）。
/// </summary>
public sealed class SidecarException : Exception
{
    /// <summary>失败环节：Envelope = 能力层（code 透传）；其余为通道层本地条件。</summary>
    public enum FailureKind
    {
        /// <summary>能力层错误信封（code / message / suggestion 来自通道）。</summary>
        Envelope,

        /// <summary>通道未建立（sidecar 未启动 / 发现文件无效）。</summary>
        NotConnected,

        /// <summary>请求发出后在超时内未收到配对响应。</summary>
        Timeout,

        /// <summary>连接在请求途中断开。</summary>
        Disconnected,
    }

    public FailureKind Kind { get; }

    /// <summary>契约错误码（仅 Envelope 有值，原样透传）。</summary>
    public string? Code { get; }

    /// <summary>契约建议列（仅 Envelope 可能携带）。</summary>
    public string? Suggestion { get; }

    public SidecarException(FailureKind kind, string message, string? code = null, string? suggestion = null)
        : base(message)
    {
        Kind = kind;
        Code = code;
        Suggestion = suggestion;
    }

    public static SidecarException FromEnvelope(SidecarError error) =>
        new(FailureKind.Envelope, error.Message, error.Code, error.Suggestion);
}
