// 「配对新设备」向导（PageSpec 4.1 区块 C；I-17：流程编排在渲染层，向导 store 逐步调用原子通道）。
// 四种方式：配对码 / 二维码两步（配对 → 自动发现连接端口 → 连接）、TCP 端口两步（切换端口 → 连接）、已知地址一步。
// 进度：进行中的状态（pairing / waiting / discovering / connecting）由 ipc:event.pairing 驱动；终态（paired / failed）以本次调用的返回为准。
// 会话：每次打开 / 关闭是一个会话。配对 / 切换端口 / 连接不可取消：关闭后已发出的流程在后台走完
// （配对 → 发现连接端口 → 连接 → 自动保存并提示），但属于旧会话——不再改界面，重新打开后的新一轮不受它影响。
// 连接成功即自动保存为已配对设备（UI-13）；二维码内容含配对密码，只在向导内存中存在，关闭即清空（P-11）。
import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { DiscoverResult, MdnsService, PairingStatus, WirelessConnectionMode } from '../../../shared/types';
import { buildQrUri, qrNameOrDefault, sanitizeQrName } from '../../../shared/wireless';
import { connectDevice, onPairingProgress, startPairing, switchTcpip } from '@/api/devices';
import type { IpcError, IpcResult } from '@/api/client';
import { cancelDiscover, discoverWireless, prepareQrPair } from '@/api/wireless';
import { errorText, t } from '@/locales/zh-CN';
import { useDevicesStore } from './devices';
import { usePairedDevicesStore } from './pairedDevices';

export type WizardMethod = 'code' | 'qr' | 'tcpip' | 'direct';

/** 等待扫码窗口固定 120 s；配对后取连接端口 5 s（IPC 契约 3.4.3） */
const QR_WAIT_MS = 120_000;
const CONNECT_DISCOVER_MS = 5000;
/** 改二维码名称后重新开始等待的防抖：避免每敲一个字符就重启一次发现 */
const QR_RENAME_DEBOUNCE_MS = 300;

/** 流程结束时给界面的提示；向导可能在流程结束前已被关闭，由常驻的向导组件 watch noticeSeq 后弹 message */
interface WizardNotice {
  level: 'success' | 'warning';
  text: string;
}

/**
 * 当前会话进行中的一步。host = 这一步针对的设备（服务发现没有）；states = 这一步会出现的进行中状态。
 * 每次调用各自持有自己的登记：向导关闭或重新打开后，旧调用的收尾动不到新一轮的登记。
 */
interface InFlight {
  host: string | undefined;
  states: readonly PairingStatus[];
}

const newDiscoverId = (): string => `disc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** IPv4 或主机名（与配置存储对已配对设备 host 的校验同一口径） */
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$/;
const validHost = (v: string): boolean => v.length <= 253 && HOST_RE.test(v);
const validPort = (v: number | undefined, min = 1): v is number => v !== undefined && Number.isInteger(v) && v >= min && v <= 65535;

/** 连接端口候选：只认与连接 IP 相同的连接服务——同网段多台设备时，别的设备的端口对本机 IP 没有意义；多个候选取第一个 */
const pickConnectService = (services: MdnsService[], host: string): MdnsService | undefined =>
  services.find((s) => s.serviceType === 'connect' && s.host === host);

export const useWizardStore = defineStore('wizard', () => {
  const devices = useDevicesStore();
  const paired = usePairedDevicesStore();

  const open = ref(false);
  const method = ref<WizardMethod>('code');
  /** 从设备详情页 / 当前设备条打开时预选的 USB 设备（TCP 端口方式） */
  const presetSerial = ref<string | null>(null);
  /** 0 = 第一步；1 = 连接步 */
  const step = ref(0);
  /** 进度（pairing_status）：进行中由 ipc:event.pairing 驱动，终态由本次调用的返回给出（Steps 与进度文案显示） */
  const state = ref<PairingStatus>('idle');
  /** 有不可取消的调用在进行（配对 / 发现连接端口 / 切换端口 / 连接；adb 自带 15 秒超时） */
  const busy = ref(false);
  /** 二维码等待扫码中（可随时取消） */
  const waiting = ref(false);
  /** 等待扫码的剩余秒数 */
  const remaining = ref(0);
  /** 失败原因；field = 出错的表单字段（字段级提示） */
  const error = ref<{ code: string; text: string; field?: string } | null>(null);
  /** 非失败的提示：等待超时 / 未发现连接端口 / 发现服务不可用 */
  const hint = ref<string | null>(null);
  /** 发现服务不可用（防火墙 / 无网络）：二维码方式提示可改用配对码，连接步附防火墙提示 */
  const unavailable = ref(false);
  /** 连接端口由自动发现预填 */
  const portFound = ref(false);

  // 表单（向导内存；配对码与二维码密码在各自调用发起后即不留在表单里，P-11）
  const pairHost = ref('');
  const pairPort = ref<number | undefined>(undefined);
  const pairCode = ref('');
  const connectHost = ref('');
  const connectPort = ref<number | undefined>(undefined);
  const alias = ref('');
  const usbSerial = ref<string | undefined>(undefined);
  const tcpipPort = ref(5555);
  const directModeOverride = ref<WirelessConnectionMode | null>(null);
  /** 二维码名称（可改）与内容（含配对密码：只在向导内展示，不截图、不进活动流水） */
  const qrName = ref('');
  const qrUri = ref('');

  const notice = ref<WizardNotice | null>(null);
  const noticeSeq = ref(0);
  const notify = (level: WizardNotice['level'], text: string): void => {
    notice.value = { level, text };
    noticeSeq.value += 1;
  };

  /** 已知地址的连接方式：默认按端口推断（5555 → 无线（TCP 端口），否则 → 无线调试（配对）），用户选过以后以用户选择为准（UI-15） */
  const directMode = computed<WirelessConnectionMode>(() => directModeOverride.value ?? (connectPort.value === 5555 ? 'wireless_tcpip' : 'wireless_pairing'));

  const stepTitles = computed<string[]>(() => {
    if (method.value === 'qr') return [t.wizard.stepScan, t.wizard.stepConnect];
    if (method.value === 'tcpip') return [t.wizard.stepSwitch, t.wizard.stepConnect];
    return method.value === 'direct' ? [t.wizard.stepConnect] : [t.wizard.stepPair, t.wizard.stepConnect];
  });

  // 只在向导内存里、不进界面的流程数据
  let password = '';
  let pairedAt: string | null = null;
  let discoverId: string | null = null;
  /** 当前会话进行中的那一步（进度事件只跟它） */
  let inflight: InFlight | null = null;
  /** 等待扫码那一步的登记（取消等待时立即作废） */
  let waitFlight: InFlight | null = null;
  let waitToken = 0;
  /** 每次打开 / 关闭 +1：关闭后仍在进行的调用属于旧会话 */
  let session = 0;
  let countdown: ReturnType<typeof setInterval> | undefined;
  let renameTimer: ReturnType<typeof setTimeout> | undefined;

  const offs: Array<() => void> = [];
  const ensureSubscribed = (): void => {
    if (offs.length > 0) return;
    // 进度由 ipc:event.pairing 驱动（PageSpec 4.1 区块 C）。广播不带流程标识，所以只采纳「本向导进行中的这一步、同一设备、进行中」的进度：
    // 终态（paired / failed）以本次调用的返回为准——旧流程迟到的终态、侧栏「连接 / 刷新端口」的进度都分不出来，不能拿来改状态
    offs.push(
      onPairingProgress((p) => {
        if (!inflight || !inflight.states.includes(p.state) || p.host !== inflight.host) return;
        state.value = p.state;
      }),
    );
  };

  const stopCountdown = (): void => {
    if (countdown) clearInterval(countdown);
    countdown = undefined;
  };

  const startCountdown = (token: number): void => {
    stopCountdown();
    countdown = setInterval(() => {
      if (token !== waitToken) return stopCountdown();
      remaining.value = Math.max(0, remaining.value - 1);
    }, 1000);
  };

  const clearQr = (): void => {
    password = '';
    qrUri.value = '';
    qrName.value = '';
  };

  /** 结束一次等待（正常返回 / 取消 / 改名重启共用）：作废它的返回值、倒计时、进度登记与待执行的改名重启 */
  const finishWait = (): void => {
    waitToken += 1;
    stopCountdown();
    if (renameTimer) clearTimeout(renameTimer);
    renameTimer = undefined;
    waiting.value = false;
    if (waitFlight) end(waitFlight);
    discoverId = null;
  };

  /** 清掉当前方式的流程与提示（表单回到初始值）；进行中的步骤不再采纳进度 */
  const resetFlow = (): void => {
    finishWait();
    inflight = null;
    step.value = 0;
    state.value = 'idle';
    busy.value = false;
    error.value = null;
    hint.value = null;
    unavailable.value = false;
    portFound.value = false;
    pairHost.value = '';
    pairPort.value = undefined;
    pairCode.value = '';
    connectHost.value = '';
    connectPort.value = undefined;
    alias.value = '';
    tcpipPort.value = 5555;
    directModeOverride.value = null;
    pairedAt = null;
    clearQr();
  };

  const formError = (field: 'host' | 'port' | 'code' | 'usb', text: string): void => {
    error.value = { code: 'FORM', text, field };
  };

  /** 是否仍是发起这次调用的那一轮向导。关闭或重新打开后就不是了：流程可以在后台走完，但不再改界面 */
  const live = (s: number): boolean => s === session;

  /** 本次调用失败：只有还属于当前会话才写进界面（旧会话的失败不显示） */
  const failWith = (e: IpcError, s: number): void => {
    if (!live(s)) return;
    const field = e.details?.field;
    error.value = { code: e.code, text: errorText(e), ...(typeof field === 'string' ? { field } : {}) };
    state.value = 'failed';
    busy.value = false;
  };

  /** 发起一步（只在当前会话）：清提示并登记这一步（进度事件据此采纳）。busy 由各步骤自己置位：等待扫码可随时取消，不算 busy */
  const begin = (host: string | undefined, states: readonly PairingStatus[]): InFlight => {
    error.value = null;
    hint.value = null;
    inflight = { host, states };
    return inflight;
  };

  /** 这一步结束：只撤销自己那次登记（旧会话调用的收尾动不到新一轮的登记） */
  const end = (flight: InFlight): void => {
    if (inflight === flight) inflight = null;
    if (waitFlight === flight) waitFlight = null;
  };

  /** 本次连接成功后保存为已配对设备时用的连接方式 */
  const modeOf = (m: WizardMethod, direct: WirelessConnectionMode): WirelessConnectionMode =>
    m === 'tcpip' ? 'wireless_tcpip' : m === 'direct' ? direct : 'wireless_pairing';

  // ---------- 连接步（配对码 / 二维码 ②、TCP 端口 ②、已知地址 ①） ----------

  /** 连接用的参数：在发起时定格，不随向导关闭或重新打开而变 */
  interface ConnectArgs {
    host: string;
    port: number;
    connectionMode: WirelessConnectionMode;
    alias?: string;
    pairedAt?: string | null;
  }

  /**
   * 连接：devices.connect → 成功后自动保存为已配对设备（后台，不弹确认；保存失败只提示）。
   * 向导在连接期间被关闭时照样走完并提示，只是不动界面（PageSpec 4.1：关闭向导只隐藏界面、流程自然结束）。
   */
  async function runConnect(args: ConnectArgs, s: number): Promise<void> {
    const flight = live(s) ? begin(args.host, ['connecting']) : null;
    if (flight) busy.value = true;
    try {
      const r = await connectDevice(args.host, args.port);
      if (!r.ok) return failWith(r.error, s);
      const failed = await paired.saveAuto({
        host: args.host,
        port: args.port,
        connectionMode: args.connectionMode,
        ...(args.alias ? { alias: args.alias } : {}),
        // 配对方式记下配对成功时间；TCP 端口 / 已知地址不传（新记录为 null，已有记录保留原值）
        ...(args.pairedAt && args.connectionMode === 'wireless_pairing' ? { pairedAt: args.pairedAt } : {}),
      });
      notify('success', r.data.message ? t.wizard.connectedPending : t.wizard.connected);
      if (failed) notify('warning', t.wizard.saveFailed(failed));
      // 连接期间向导已被关闭：连接与自动保存都已生效，界面不再动
      if (!live(s)) return;
      busy.value = false;
      close();
    } finally {
      if (flight) end(flight);
      if (live(s)) busy.value = false;
    }
  }

  /** 读取并校验连接步表单：通过返回连接地址，否则返回字段级错误 */
  const readConnectForm = (): { ok: true; host: string; port: number } | { ok: false; field: 'host' | 'port'; text: string } => {
    const host = connectHost.value.trim();
    const port = connectPort.value;
    if (!host) return { ok: false, field: 'host', text: t.wizard.hostRequired };
    if (!validHost(host)) return { ok: false, field: 'host', text: t.wizard.hostInvalid };
    if (port === undefined) return { ok: false, field: 'port', text: t.wizard.portRequired };
    if (!validPort(port)) return { ok: false, field: 'port', text: t.wizard.portRange };
    return { ok: true, host, port };
  };

  /** 连接步的「连接」：读取并校验连接步表单后发起连接（校验不过只给字段级提示，不发请求） */
  function connect(): Promise<void> {
    const form = readConnectForm();
    if (!form.ok) {
      formError(form.field, form.text);
      return Promise.resolve();
    }
    const connectionMode = modeOf(method.value, directMode.value);
    const name = alias.value.trim();
    return runConnect(
      {
        host: form.host,
        port: form.port,
        connectionMode,
        ...(name ? { alias: name } : {}),
        ...(pairedAt && connectionMode === 'wireless_pairing' ? { pairedAt } : {}),
      },
      session,
    );
  }

  /**
   * 自动发现连接端口（≤ 5 s）：取到 → 返回端口（当前会话里同时预填表单）；未取到 → 返回 undefined，
   * 端口留空、提示手填（不算失败）。向导已关闭时只做发现、不动界面。
   */
  async function discoverConnectPort(host: string, s: number): Promise<number | undefined> {
    const flight = live(s) ? begin(undefined, ['discovering']) : null;
    if (flight) {
      unavailable.value = false;
      portFound.value = false;
      busy.value = true;
    }
    let r: IpcResult<DiscoverResult>;
    try {
      r = await discoverWireless({ id: newDiscoverId(), services: ['connect'], timeoutMs: CONNECT_DISCOVER_MS });
    } finally {
      if (flight) end(flight);
    }
    // 当前会话的连接步里 IP 可以改：以表单里的为准（发现期间表单不可编辑）
    const service = r.ok ? pickConnectService(r.data.services, live(s) ? connectHost.value.trim() : host) : undefined;
    if (!live(s)) return service?.port;
    busy.value = false;
    // 主进程在发现结束时不广播终态：流程停在「已配对」，等用户手填端口
    state.value = 'paired';
    if (!r.ok) {
      hint.value = t.wizard.connectPortNotFound;
      return undefined;
    }
    unavailable.value = r.data.unavailable;
    if (!service) {
      hint.value = unavailable.value ? `${t.wizard.connectPortNotFound}。${t.wizard.discoverUnavailable}` : t.wizard.connectPortNotFound;
      return undefined;
    }
    connectPort.value = service.port;
    portFound.value = true;
    return service.port;
  }

  /**
   * 配对成功：进入连接步，自动发现连接端口，取到就接着连接（PRD 4.1.8）。
   * 向导在配对期间被关闭时，流程照样在后台走完（连接成功仍自动保存并提示），只是不动界面。
   */
  const afterPaired = async (host: string, s: number): Promise<void> => {
    const pairedTime = new Date().toISOString();
    if (live(s)) {
      pairedAt = pairedTime;
      connectHost.value = host;
      connectPort.value = undefined;
      step.value = 1;
      // paired 的终态取 pair.start 的返回
      state.value = 'paired';
    }
    const port = await discoverConnectPort(host, s);
    if (port === undefined) return;
    if (live(s)) await connect();
    else await runConnect({ host, port, connectionMode: 'wireless_pairing', pairedAt: pairedTime }, s);
  };

  // ---------- 配对码方式 ----------

  /** 读取并校验配对码表单：通过返回三项，否则返回字段级错误 */
  const readPairForm = (): { ok: true; host: string; port: number; code: string } | { ok: false; field: 'host' | 'port' | 'code'; text: string } => {
    const host = pairHost.value.trim();
    const port = pairPort.value;
    const code = pairCode.value.trim();
    if (!host) return { ok: false, field: 'host', text: t.wizard.hostRequired };
    if (!validHost(host)) return { ok: false, field: 'host', text: t.wizard.hostInvalid };
    if (port === undefined) return { ok: false, field: 'port', text: t.wizard.portRequired };
    if (!validPort(port)) return { ok: false, field: 'port', text: t.wizard.portRange };
    if (!code) return { ok: false, field: 'code', text: t.wizard.codeRequired };
    if (!/^\d{6}$/.test(code)) return { ok: false, field: 'code', text: t.wizard.codeInvalid };
    return { ok: true, host, port, code };
  };

  /** 配对码方式 ①：校验 → pair.start → 进入 ② 并自动发现连接端口 */
  async function pairWithCode(): Promise<void> {
    const form = readPairForm();
    if (!form.ok) return formError(form.field, form.text);
    const s = session;
    const flight = begin(form.host, ['pairing']);
    busy.value = true;
    // 配对码只在这次调用的内存中存在：发起即清空输入
    pairCode.value = '';
    try {
      // 配对不可取消：向导在配对期间被关闭时，配对成功后流程在后台走完（见 afterPaired），配对失败不显示
      const r = await startPairing(form.host, form.port, form.code);
      if (!r.ok) return failWith(r.error, s);
      await afterPaired(form.host, s);
    } finally {
      end(flight);
      if (live(s)) busy.value = false;
    }
  }

  // ---------- 二维码方式 ----------

  /** 发现配对服务后自动配对（code = 二维码密码）；配对成功后二维码不再需要，立即清空 */
  async function pairQr(service: MdnsService, s: number): Promise<void> {
    const code = password;
    const flight = begin(service.host, ['pairing']);
    busy.value = true;
    try {
      const r = await startPairing(service.host, service.port, code);
      if (!r.ok) return failWith(r.error, s);
      // 配对成功后二维码（含密码）不再需要：当前会话立即清空。旧会话的在关闭时已清空，新一轮的材料不动
      if (live(s)) clearQr();
      await afterPaired(service.host, s);
    } finally {
      end(flight);
      if (live(s)) busy.value = false;
    }
  }

  /** 等待手机扫码：监听配对服务，首个到达即返回（≤ 120 s，可取消）；发现后自动以二维码密码配对 */
  async function waitQr(): Promise<void> {
    const s = session;
    const token = ++waitToken;
    const id = newDiscoverId();
    discoverId = id;
    unavailable.value = false;
    waiting.value = true;
    remaining.value = QR_WAIT_MS / 1000;
    const flight = begin(undefined, ['waiting']);
    waitFlight = flight;
    startCountdown(token);
    let r: IpcResult<DiscoverResult>;
    try {
      r = await discoverWireless({ id, services: ['pairing'], mode: 'first', timeoutMs: QR_WAIT_MS });
    } finally {
      end(flight);
    }
    // 已被取消 / 改名重启 / 向导已关闭：这次等待的返回值作废
    if (token !== waitToken || !live(s)) return;
    finishWait();
    if (!r.ok) return failWith(r.error, s);
    const service = r.data.services.find((x) => x.serviceType === 'pairing');
    unavailable.value = r.data.unavailable;
    if (!service) {
      // 等待超时 / 发现不可用都不算失败：回到本步并提示
      state.value = 'idle';
      hint.value = unavailable.value ? t.wizard.discoverUnavailableWithFallback : t.wizard.waitTimeout;
      return;
    }
    await pairQr(service, s);
  }

  /** 二维码方式 ①：取材料（名称 = 电脑主机名、6 位密码）→ 展示二维码 → 等待手机扫码后广播的配对服务 */
  async function startQr(): Promise<void> {
    const s = session;
    busy.value = true;
    try {
      const r = await prepareQrPair();
      if (!live(s)) return;
      if (!r.ok) return failWith(r.error, s);
      password = r.data.password;
      qrName.value = r.data.name;
      qrUri.value = r.data.uri;
    } finally {
      if (live(s)) busy.value = false;
    }
    await waitQr();
  }

  /** 取消等待扫码（可随时取消）：wireless.discoverCancel 让本次发现立即以已发现的部分结束，流程回到 idle */
  async function cancelWait(): Promise<void> {
    if (!waiting.value) return;
    const id = discoverId;
    finishWait();
    state.value = 'idle';
    if (id) await cancelDiscover(id);
  }

  /** 用当前二维码内容（重新）等待：取消上一次发现，窗口重新计 120 秒 */
  async function restartWait(): Promise<void> {
    const s = session;
    const id = discoverId;
    finishWait();
    if (id) await cancelDiscover(id);
    if (!live(s) || !open.value || method.value !== 'qr' || !qrUri.value) return;
    await waitQr();
  }

  /** 改二维码名称：只允许字母 / 数字 / - / .，其余字符输入即被替换为 -；名称变了二维码也变 → 用同一密码重新拼 uri 并重新开始等待（UI-14） */
  function setQrName(raw: string): void {
    const name = sanitizeQrName(raw);
    qrName.value = name;
    if (password) qrUri.value = buildQrUri(qrNameOrDefault(name), password);
    if (!waiting.value) return;
    if (renameTimer) clearTimeout(renameTimer);
    renameTimer = setTimeout(() => {
      renameTimer = undefined;
      void restartWait();
    }, QR_RENAME_DEBOUNCE_MS);
  }

  // ---------- TCP 端口方式 ----------

  /** TCP 端口方式 ①：USB 设备切换到 TCP 监听，等待它以无线方式重新出现（最多 10 秒） */
  async function switchPort(): Promise<void> {
    const serial = usbSerial.value;
    const port = tcpipPort.value;
    if (!serial) return formError('usb', t.wizard.needUsbDevice);
    if (!validPort(port, 1024)) return formError('port', t.wizard.portRangeHigh);
    const s = session;
    // 切换端口没有进度广播：登记一个不采纳任何进度的一步，别的流程的广播也不会打进来
    const flight = begin(undefined, []);
    busy.value = true;
    try {
      const r = await switchTcpip(serial, port);
      // 向导已关闭：切换已在设备侧完成；连接步要用户填 IP，这一轮不再进入
      if (!live(s)) return;
      if (!r.ok) return failWith(r.error, s);
      connectHost.value = '';
      connectPort.value = port;
      step.value = 1;
    } finally {
      end(flight);
      if (live(s)) busy.value = false;
    }
  }

  // ---------- 向导开关与方式切换 ----------

  /** 回到第一步（配对码 / TCP 端口的连接步；进行中不可回） */
  const back = (): void => {
    if (busy.value || waiting.value) return;
    step.value = 0;
    state.value = 'idle';
    error.value = null;
    hint.value = null;
    connectPort.value = undefined;
    portFound.value = false;
    unavailable.value = false;
  };

  /** 主按钮：第一步按方式分派（配对码 → 配对；二维码 → 取消 / 重新等待；TCP 端口 → 切换端口；已知地址 → 连接）；连接步 → 连接 */
  const primary = (): Promise<void> => {
    if (busy.value) return Promise.resolve();
    if (method.value === 'qr' && step.value === 0) return waiting.value ? cancelWait() : restartWait();
    if (step.value === 0 && method.value === 'code') return pairWithCode();
    if (step.value === 0 && method.value === 'tcpip') return switchPort();
    return connect();
  };

  /** 切换方式：清掉上一种方式的流程与提示（等待扫码中的先取消）；二维码方式立即取材料并开始等待 */
  async function setMethod(next: WizardMethod): Promise<void> {
    if (busy.value || next === method.value) return;
    const s = session;
    if (waiting.value) await cancelWait();
    // 取消等待的调用返回前向导已被关闭并重新打开：不动新一轮
    if (!live(s) || next === method.value) return;
    method.value = next;
    resetFlow();
    if (next === 'qr') await startQr();
  }

  const setDirectMode = (mode: WirelessConnectionMode): void => {
    directModeOverride.value = mode;
  };

  function show(options: { method?: WizardMethod; presetSerial?: string | null } = {}): void {
    ensureSubscribed();
    session += 1;
    presetSerial.value = options.presetSerial ?? null;
    method.value = options.method ?? 'code';
    resetFlow();
    usbSerial.value = presetSerial.value ?? devices.usbReadyDevices[0]?.serial;
    open.value = true;
    if (method.value === 'qr') void startQr();
  }

  /**
   * 关闭向导：界面与流程状态立即复位。等待扫码可随时取消；配对 / 切换端口 / 连接不可取消（adb 自带 15 秒超时），
   * 已发出的流程会走完（连接成功仍自动保存并提示），但属于旧会话——不改界面，重新打开后的新一轮不受它影响。
   * 二维码含配对密码：关闭即清空。
   */
  function close(): void {
    session += 1;
    if (waiting.value) void cancelWait();
    open.value = false;
    resetFlow();
  }

  return {
    open,
    method,
    presetSerial,
    step,
    state,
    busy,
    waiting,
    remaining,
    error,
    hint,
    unavailable,
    portFound,
    pairHost,
    pairPort,
    pairCode,
    connectHost,
    connectPort,
    alias,
    usbSerial,
    tcpipPort,
    directMode,
    qrName,
    qrUri,
    notice,
    noticeSeq,
    stepTitles,
    show,
    close,
    setMethod,
    setDirectMode,
    setQrName,
    cancelWait,
    restartWait,
    back,
    primary,
  };
});
