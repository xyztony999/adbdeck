// 23 个工具的 zod 输入 schema（契约 §4.4.3 各工具「输入 schema」行；单一事实源，MW-02）。
// 桌面端如需在渲染前预校验可复用本文件；JSON Schema 由 SDK 从这里自动生成。

import { z } from 'zod';

export const serialSchema = z.string().min(1).describe('设备序列号（adb serial；用 device_list_devices 获取）');
const hostSchema = z.string().min(1).describe('IPv4 或主机名');
const portSchema = z.number().int().min(1).max(65535).describe('端口 1–65535');

export const deviceListDevicesSchema = z.object({});

export const deviceGetPropsSchema = z.object({
  serial: serialSchema,
});

export const devicePairWirelessSchema = z.object({
  host: hostSchema.describe('配对地址 IP（设备「无线调试」页面显示的配对地址）'),
  port: portSchema.describe('配对端口（与连接端口不同）'),
  code: z.string().regex(/^\d{6}$/).describe('六位配对码（数字字符串）'),
});

export const deviceConnectWirelessSchema = z.object({
  host: hostSchema.describe('设备 IP'),
  port: portSchema.describe('连接端口'),
});

export const deviceDiscoverWirelessSchema = z.object({
  services: z
    .array(z.enum(['pairing', 'connect']))
    .optional()
    .describe('要发现的服务类型，默认两者：pairing = 配对服务（端口为配对端口），connect = 连接服务（端口为连接端口）'),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(120000)
    .optional()
    .describe('浏览窗口 ms，默认 5000；等待设备开始广播时可给更长的窗口（最多 120000）'),
  mode: z
    .enum(['window', 'first'])
    .optional()
    .describe('window = 窗口结束返回全部（默认）；first = 首个服务到达即返回，用于等待设备开始广播'),
});

export const deviceSwitchTcpipSchema = z.object({
  serial: serialSchema.describe('已授权的 USB 设备序列号'),
  port: z.number().int().min(1024).max(65535).default(5555).describe('TCP 监听端口，默认 5555'),
});

export const deviceDisconnectWirelessSchema = z
  .object({
    host: hostSchema.optional(),
    port: portSchema.optional(),
    all: z.boolean().optional().describe('true = 断开全部无线设备（忽略 host / port）'),
  })
  .refine((v) => v.all === true || (v.host !== undefined && v.host.length > 0 && v.port !== undefined), {
    message: 'all 与 host + port 二选一：要么 all=true，要么同时给出 host 与 port',
    path: ['all'],
  });

export const deviceSwitchUsbSchema = z.object({
  serial: serialSchema.describe('当前为无线连接的设备序列号'),
});

export const screenTakeScreenshotSchema = z.object({
  serial: serialSchema,
});

const coordinate = z.number().int().min(0).describe('屏幕物理像素坐标');

export const inputSendTapSchema = z.object({
  serial: serialSchema,
  x: coordinate,
  y: coordinate,
});

export const inputSendSwipeSchema = z.object({
  serial: serialSchema,
  fromX: coordinate,
  fromY: coordinate,
  toX: coordinate,
  toY: coordinate,
  durationMs: z.number().int().min(50).max(5000).default(300).describe('滑动时长 ms，默认 300'),
});

export const inputSendTextSchema = z.object({
  serial: serialSchema,
  text: z.string().min(1).max(1024).describe('ASCII 可打印文本（中文需设备端输入法，v1 不支持）'),
});

export const inputSendKeySchema = z.object({
  serial: serialSchema,
  key: z.string().min(1).describe('按键：android_keycode 的 code（HOME、BACK、APP_SWITCH、POWER、VOLUME_UP…）或 0–300 的数字键码'),
});

const pkgSchema = z.string().min(1).describe('包名');

export const appListInstalledSchema = z.object({
  serial: serialSchema,
  scope: z.enum(['third_party', 'all']).default('third_party').describe('third_party = 仅用户安装（默认）；all = 含系统应用'),
  keyword: z.string().optional().describe('包名子串过滤'),
});

export const appInstallApkSchema = z.object({
  serial: serialSchema,
  apkPath: z.string().min(1).describe('本机 APK 绝对路径'),
  replace: z.boolean().default(true).describe('覆盖安装并保留数据，默认 true'),
});

export const appUninstallPackageSchema = z.object({
  serial: serialSchema,
  pkg: pkgSchema,
});

export const appStartPackageSchema = z.object({
  serial: serialSchema,
  pkg: pkgSchema,
  component: z.string().min(1).optional().describe('组件 pkg/activity 或 .Activity；缺省解析入口界面'),
});

export const appStopPackageSchema = z.object({
  serial: serialSchema,
  pkg: pkgSchema,
});

export const fileListDirSchema = z.object({
  serial: serialSchema,
  path: z.string().min(1).default('/sdcard').describe('设备目录绝对路径，默认 /sdcard'),
});

export const filePushLocalSchema = z.object({
  serial: serialSchema,
  localPath: z.string().min(1).describe('本机文件或目录的绝对路径'),
  remoteDir: z.string().min(1).describe('设备目标目录（绝对路径）'),
});

export const filePullRemoteSchema = z.object({
  serial: serialSchema,
  remotePath: z.string().min(1).describe('设备文件或目录的绝对路径'),
  localDir: z.string().min(1).describe('本机目标目录的绝对路径'),
});

export const shellRunCommandSchema = z.object({
  serial: serialSchema,
  command: z.string().min(1).max(4096).describe('shell 命令（非交互；stdout / stderr 分离）'),
  timeoutMs: z.number().int().min(1000).max(600000).default(30000).describe('超时 ms，默认 30000；超时后命令被终止，status=timeout'),
});

export const logcatReadLinesSchema = z.object({
  serial: serialSchema,
  maxLines: z.number().int().min(1).max(1000).default(200).describe('返回的最新行数上限，默认 200，最多 1000'),
  durationMs: z.number().int().min(100).max(5000).default(2000).describe('日志不足时的持续读取时长 ms，默认 2000，最多 5000'),
  levelMin: z.enum(['V', 'D', 'I', 'W', 'E', 'F']).optional().describe('最低级别'),
  tags: z.array(z.string()).optional().describe('tag 或 tag:level 列表'),
  pid: z.number().int().positive().optional().describe('进程号'),
  keyword: z.string().optional().describe('消息包含匹配'),
});
