// 通道帧编解码（api-client-winui v1.1 §2 / D-C1：复用 device-console 通道帧协议，不自定义第二协议）。
// 协议事实源：packages/mcp-server/src/hub/frames.ts（构建产物 dist/hub/frames.js）与 device-console-mcp.md §4.4.4——
// 信封 { v: 1, type, sentAt, … }，JSON 文本帧，8 MB 上限，协议号 1。
// 二选一决策（契约允许「按其语义自实现」）：本文件按 frames.ts 的语义自实现——mcp 的 frames.ts 只有
// MCP→桌面的 hub.hello / hub.event.* 帧，没有 sidecar 方向的请求帧 / 响应帧（契约缺口，见批次记录）；
// 复用其构建产物只能拿到常量与发现文件解析，却引入对 @adbdeck/mcp-server 包内部深路径的依赖。
// 常量值与信封语义与其逐一相同：
//   - HUB_PROTOCOL_VERSION = 1、HUB_FRAME_MAX_BYTES = 8 MB（frames.ts:7-10）
//   - 关闭码 4001（token 不符）/ 4002（hello 超时）/ 4003（帧非法）（mcp §4.4.4 / hub-server.ts:17-19）
'use strict';

const HUB_PROTOCOL_VERSION = 1;
const HUB_FRAME_MAX_BYTES = 8 * 1024 * 1024;
const HUB_CLOSE_TOKEN_REJECTED = 4001;
const HUB_CLOSE_HANDSHAKE_TIMEOUT = 4002;
const HUB_CLOSE_FRAME_INVALID = 4003;
/** 连接后须在此时间内收到 hub.hello（device-console-mcp §4.4.4） */
const HUB_HELLO_TIMEOUT_MS = 5000;

/** 帧无法解析 / 信封不合法（服务端以 4003 关闭）——语义同 apps/desktop activity-bus.ts 的 HubFrameError */
class HubFrameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'HubFrameError';
    this.code = 'HUB_FRAME_INVALID';
  }
}

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 校验信封：{ v: 1, type: string, sentAt: string }；不合法抛 HubFrameError（同 activity-bus.ts decodeHubFrame 的信封检查） */
const requireEnvelope = (raw) => {
  if (!isRecord(raw)) throw new HubFrameError('帧不是对象');
  if (raw.v !== HUB_PROTOCOL_VERSION) throw new HubFrameError(`协议版本不支持：${String(raw.v)}`);
  if (typeof raw.type !== 'string' || raw.type.length === 0) throw new HubFrameError(`帧类型非法：${String(raw.type)}`);
  if (typeof raw.sentAt !== 'string') throw new HubFrameError('缺少 sentAt');
  return raw;
};

/** 解析文本帧 → 信封对象；JSON 不合法 / 信封不合法 / 超 8 MB 抛 HubFrameError */
const parseFrame = (text) => {
  if (Buffer.byteLength(text, 'utf8') > HUB_FRAME_MAX_BYTES) throw new HubFrameError('帧超过 8 MB');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HubFrameError('帧不是合法 JSON');
  }
  return requireEnvelope(raw);
};

/**
 * 请求帧（WinUI3 客户端 → sidecar）：{ v: 1, type: <通道名>, sentAt, id, payload? }。
 * type 直接用通道名（device-console-ipc §4.4.2 的 ipc:<名> 去掉 ipc: 前缀，如 devices.list）；
 * id 供客户端按帧配对响应（api-client-winui §3「按帧 id 配对响应」）。
 */
const requestFrame = (channel, id, payload, sentAt) => {
  const frame = { v: HUB_PROTOCOL_VERSION, type: channel, sentAt, id: id === undefined ? null : id };
  if (payload !== undefined) frame.payload = payload;
  return frame;
};

/**
 * 响应帧（sidecar → 客户端）：与请求同 type / id，载荷信封沿用 IPC 契约 3.1.2：
 * 成功 { ok: true, data, warning? }；失败 { ok: false, error: { code, message, details? } }。
 */
const responseFrame = (channel, id, result, sentAt) => {
  const frame = { v: HUB_PROTOCOL_VERSION, type: channel, sentAt, id: id === undefined ? null : id };
  if (result.error !== undefined) {
    frame.ok = false;
    frame.error = result.error;
  } else {
    frame.ok = true;
    frame.data = result.data;
    if (result.warning !== undefined) frame.warning = result.warning;
  }
  return frame;
};

/** 广播帧（sidecar → 客户端）：{ v: 1, type: <广播通道>, sentAt, event }——形态同 mcp frames.ts 的 eventFrame（hub.event.<type>） */
const eventFrame = (channel, event, sentAt) => ({ v: HUB_PROTOCOL_VERSION, type: channel, sentAt, event });

/** hub.hello 首帧（客户端 → 服务端）：载荷同 mcp frames.ts helloFrame（name / version / pid） */
const helloFrame = (client, sentAt) => ({
  v: HUB_PROTOCOL_VERSION,
  type: 'hub.hello',
  sentAt,
  name: client.name,
  version: client.version,
  pid: client.pid,
});

/** hub.welcome（服务端 → 客户端）：与迁移源 hub-server.ts:276 逐字段一致（v / type / serverVersion，无 sentAt） */
const welcomeFrame = (serverVersion) => ({ v: HUB_PROTOCOL_VERSION, type: 'hub.welcome', serverVersion });

const serializeFrame = (frame) => JSON.stringify(frame);

/** 序列化后字节数（发送前的 8 MB 上限守卫） */
const frameByteLength = (frame) => Buffer.byteLength(serializeFrame(frame), 'utf8');

module.exports = {
  HUB_PROTOCOL_VERSION,
  HUB_FRAME_MAX_BYTES,
  HUB_CLOSE_TOKEN_REJECTED,
  HUB_CLOSE_HANDSHAKE_TIMEOUT,
  HUB_CLOSE_FRAME_INVALID,
  HUB_HELLO_TIMEOUT_MS,
  HubFrameError,
  parseFrame,
  requestFrame,
  responseFrame,
  eventFrame,
  helloFrame,
  welcomeFrame,
  serializeFrame,
  frameByteLength,
};
