// tool.device_* —— 设备发现 / 详情 / 无线接入（契约 §4.4.3）。

import { defineTool, OPEN_WORLD, type AnyToolDefinition } from './define';
import {
  deviceConnectWirelessSchema,
  deviceDiscoverWirelessSchema,
  deviceDisconnectWirelessSchema,
  deviceGetPropsSchema,
  deviceListDevicesSchema,
  devicePairWirelessSchema,
  deviceSwitchTcpipSchema,
  deviceSwitchUsbSchema,
} from './schemas';

/** 契约 §4.4.3 tool.device_discover_wireless：unavailable: true 时追加的提示文本 */
const DISCOVER_UNAVAILABLE_HINT = '无法监听局域网发现服务，请让开发者手动输入地址';

export const DEVICE_TOOLS: AnyToolDefinition[] = [
  defineTool({
    name: 'device_list_devices',
    title: '列出设备',
    description:
      '列出当前 adb 可达的全部设备（serial、state、transport、connectionMode、model、product）；每次操作前用它确认 serial 与状态——只有 state=device 的设备才能操作。',
    schema: deviceListDevicesSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true, idempotentHint: true },
    async run(_args, env) {
      const devices = await env.core.devices.list();
      return { devices };
    },
  }),

  defineTool({
    name: 'device_get_props',
    title: '读取设备属性',
    description:
      '读取设备系统属性：型号、品牌、Android 版本、SDK 级、分辨率（summary）与全量 getprop（properties）。' +
      '常见属性带中文名 label 并排在最前（Android 版本、安全补丁级别、Build 号、基带版本、CPU 架构、Bootloader 是否锁定等），可直接按中文名理解、按有无 label 区分常见属性。' +
      '需要屏幕尺寸来换算坐标时调用；只要个别属性时改用 shell_run_command 执行 getprop <key>。',
    schema: deviceGetPropsSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true, idempotentHint: true },
    async run(args, env) {
      const detail = await env.core.devices.detail(args.serial);
      // 每项只保留 key / value / label，不带 group（契约 §4.4.3：分组是界面折叠用的，每项带上会让一次返回 +33%）；
      // label 缺省时省略字段，不留值为 undefined 的字段
      const properties = detail.properties.map(({ key, value, label }) => (label === undefined ? { key, value } : { key, value, label }));
      return { ...detail, properties } as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'device_pair_wireless',
    title: '无线调试配对',
    description:
      'Android 11+ 无线调试第一步：用设备「无线调试 → 使用配对码配对设备」显示的配对地址与六位配对码完成配对；配对成功后再用连接地址（端口与配对端口不同，可先经 device_discover_wireless 取得）调用 device_connect_wireless。只提供配对码方式：二维码配对需要人扫码，仅桌面端提供。',
    schema: devicePairWirelessSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: false, idempotentHint: false },
    async run(args, env) {
      return (await env.core.pair.start({ host: args.host, port: args.port, code: args.code })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'device_connect_wireless',
    title: '连接无线设备',
    description: '连接无线设备（配对后的连接地址，或 adb tcpip 模式的 ip:port）；已连接时幂等成功。设备 5 s 内未上线时仍返回 ok 并附 message。',
    schema: deviceConnectWirelessSchema,
    annotations: { ...OPEN_WORLD, idempotentHint: true },
    async run(args, env) {
      return (await env.core.devices.connect({ host: args.host, port: args.port })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'device_discover_wireless',
    title: '发现无线调试服务',
    description:
      '发现局域网内正在广播的无线调试服务（mDNS）。配对前用它取配对地址（需有人在设备上打开配对弹窗）；配对后用它取连接端口（与配对端口不同）；已配对设备端口变化后用它重新取端口。' +
      '返回 { services: [{ name, serviceType, host, port }], unavailable, scannedMs }：serviceType=pairing 的 host:port 用于 device_pair_wireless，connect 的 host:port 用于 device_connect_wireless。' +
      '只读，不改变任何状态；发现是尽力而为——unavailable=true 表示无法监听局域网发现服务，请让开发者手动输入地址。',
    schema: deviceDiscoverWirelessSchema,
    annotations: { ...OPEN_WORLD, readOnlyHint: true, idempotentHint: true },
    async run(args, env) {
      // 取消信号透传：调用方取消即以已发现的部分返回并关闭套接字
      const result = await env.core.wireless.discover({
        services: args.services,
        timeoutMs: args.timeoutMs,
        mode: args.mode,
        signal: env.signal,
      });
      return result as unknown as Record<string, unknown>;
    },
    notes(result) {
      return result.unavailable === true ? [DISCOVER_UNAVAILABLE_HINT] : undefined;
    },
  }),

  defineTool({
    name: 'device_switch_tcpip',
    title: '切换到 TCP 端口',
    description:
      '让一台已授权的 USB 设备切换到指定 TCP 端口监听（第二种无线模式）；会重启设备上的 adbd，设备会先消失再出现，之后用 device_connect_wireless 连接其 ip:port。',
    schema: deviceSwitchTcpipSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.devices.tcpip({ serial: args.serial, port: args.port })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'device_disconnect_wireless',
    title: '断开无线设备',
    description: '断开一台无线设备（host + port）或全部无线设备（all=true）；未连接时幂等成功。',
    schema: deviceDisconnectWirelessSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.devices.disconnect({ host: args.host, port: args.port, all: args.all })) as unknown as Record<string, unknown>;
    },
  }),

  defineTool({
    name: 'device_switch_usb',
    title: '切回 USB',
    description: '把无线设备切回 USB 方式（之后需重新插线）。',
    schema: deviceSwitchUsbSchema,
    annotations: { ...OPEN_WORLD, destructiveHint: true, idempotentHint: true },
    async run(args, env) {
      return (await env.core.devices.usb({ serial: args.serial })) as unknown as Record<string, unknown>;
    },
  }),
];
