// 稳定错误码（D3 契约 device-console-mcp.md §3.4.2，全局唯一，两份 API 文档共用）。
// 格式 {BIZ}_{OBJECT}_{ERROR}；code 字面量在本表登记一次，核心 / MCP / 桌面端三处只引用不内联。
// 「代理自纠建议」列即 MCP 侧 suggestion 的唯一来源（MC-07）。

export const ERROR_CODES = [
  // 环境（adb）
  'ADB_ENV_NOT_FOUND',
  'ADB_ENV_UNUSABLE',
  'ADB_ENV_TIMEOUT',
  // 设备
  'DEV_LIST_TIMEOUT',
  'DEV_TRACK_UNAVAILABLE',
  'DEV_STATE_OFFLINE',
  'DEV_STATE_UNAUTHORIZED',
  'DEV_STATE_LOST',
  'DEV_SERIAL_NOT_FOUND',
  'DEV_PROPS_TIMEOUT',
  'DEV_CONNECT_FAILED',
  'DEV_CONNECT_TIMEOUT',
  'DEV_CONNECT_UNPAIRED',
  'DEV_DISCONNECT_FAILED',
  'DEV_TCPIP_NOT_USB',
  'DEV_TCPIP_FAILED',
  'DEV_TCPIP_REAPPEAR_TIMEOUT',
  'DEV_USB_SWITCH_FAILED',
  // 配对
  'DEV_PAIR_INVALID_ARG',
  'DEV_PAIR_CODE_INVALID',
  'DEV_PAIR_TIMEOUT',
  'DEV_PAIR_UNREACHABLE',
  'DEV_PAIR_BUSY',
  // 截图
  'SCR_CAPTURE_TIMEOUT',
  'SCR_CAPTURE_INVALID',
  'SCR_SAVE_FAILED',
  // 输入
  'INP_ARG_OUT_OF_RANGE',
  'INP_TEXT_ASCII_ONLY',
  'INP_KEY_UNKNOWN',
  'INP_EXEC_FAILED',
  // 应用
  'APP_LIST_TIMEOUT',
  'APP_LABEL_NOT_FOUND',
  'APP_LABEL_FAILED',
  'APP_LABEL_PARSE_FAILED',
  'APP_LABEL_TIMEOUT',
  'APP_INSTALL_LOCAL_NOT_FOUND',
  'APP_INSTALL_FAILED',
  'APP_INSTALL_TIMEOUT',
  'APP_UNINSTALL_FAILED',
  'APP_START_NOT_FOUND',
  'APP_START_NO_LAUNCHER',
  'APP_START_FAILED',
  // 文件
  'FIL_PATH_NOT_FOUND',
  'FIL_PATH_PERMISSION_DENIED',
  'FIL_PATH_NOT_DIR',
  'FIL_LOCAL_NOT_FOUND',
  'FIL_LOCAL_UNWRITABLE',
  'FIL_PUSH_FAILED',
  'FIL_PULL_FAILED',
  'FIL_TRANSFER_TIMEOUT',
  'FIL_TRANSFER_CANCELLED',
  // 命令
  'CMD_ARG_EMPTY',
  'CMD_ARG_TOO_LONG',
  'CMD_ARG_TIMEOUT_RANGE',
  'CMD_QUEUE_FULL',
  'CMD_CANCEL_NOT_FOUND',
  // 日志
  'LOG_START_FAILED',
  'LOG_ARG_INVALID',
  // 桌面端：配置存储
  'CFG_STORE_CORRUPT',
  'CFG_WRITE_FAILED',
  'CFG_PROFILE_VALIDATE_FAILED',
  'CFG_PROFILE_ALIAS_DUPLICATE',
  'CFG_PROFILE_NOT_FOUND',
  'CFG_PAIRING_NOT_FOUND',
  // 桌面端：MCP 注册
  'MCP_CONFIG_UNREADABLE',
  'MCP_CONFIG_INVALID',
  'MCP_CONFIG_UNSUPPORTED',
  'MCP_NODE_NOT_FOUND',
  'MCP_BACKUP_FAILED',
  'MCP_WRITE_FAILED',
  'MCP_VALIDATION_FAILED',
  'MCP_TOOL_UNKNOWN',
  // 通道（服务端关闭码对应的记录码）
  'HUB_TOKEN_REJECTED',
  'HUB_FRAME_INVALID',
  // 通用
  'SYS_ARG_INVALID',
  'SYS_WRITE_FAILED',
  'SYS_INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 契约「代理自纠建议」列 */
export const ERROR_SUGGESTIONS: Record<ErrorCode, string> = {
  ADB_ENV_NOT_FOUND: '安装 Android platform-tools，或让开发者在客户端设置 adb 路径后重试',
  ADB_ENV_UNUSABLE: '检查 adb 是否完整安装；让开发者更换 adb 路径',
  ADB_ENV_TIMEOUT: '稍后重试；若持续，检查 adb server 是否卡死',
  DEV_LIST_TIMEOUT: '重试；仍失败则提示开发者重启 adb server',
  DEV_TRACK_UNAVAILABLE: '仅影响实时跟踪；重新调用 list 仍可获取快照',
  DEV_STATE_OFFLINE: '等待设备重新在线（可轮询 device_list_devices）',
  DEV_STATE_UNAUTHORIZED: '让开发者在设备上允许 USB 调试',
  DEV_STATE_LOST: '重新列出设备后重试',
  DEV_SERIAL_NOT_FOUND: '用 device_list_devices 取最新 serial',
  DEV_PROPS_TIMEOUT: '重试',
  DEV_CONNECT_FAILED: '核对 ip:port 与设备 Wi-Fi；配对码模式需先 device_pair_wireless',
  DEV_CONNECT_TIMEOUT: '核对网段；重试',
  DEV_CONNECT_UNPAIRED: '先完成配对（device_pair_wireless）',
  DEV_DISCONNECT_FAILED: '列出设备确认目标后重试',
  DEV_TCPIP_NOT_USB: '用 device_list_devices 选一台 USB 设备',
  DEV_TCPIP_FAILED: '确认设备已授权；重试',
  DEV_TCPIP_REAPPEAR_TIMEOUT: '用 device_list_devices 确认设备 IP 后直接 device_connect_wireless',
  DEV_USB_SWITCH_FAILED: '确认设备在线后重试',
  DEV_PAIR_INVALID_ARG: '地址为 ip:port，配对码为 6 位数字',
  DEV_PAIR_CODE_INVALID: '让开发者核对设备「无线调试」页面的配对码',
  DEV_PAIR_TIMEOUT: '核对网段后重试',
  DEV_PAIR_UNREACHABLE: '确认电脑与设备同一 Wi-Fi、设备已开启无线调试',
  DEV_PAIR_BUSY: '等待当前流程结束后重试',
  SCR_CAPTURE_TIMEOUT: '重试；持续超时则检查设备负载',
  SCR_CAPTURE_INVALID: '附带前 200 字节里的可读文本（输出是 PNG 时不附带，PNG 拼进消息只会是乱码）；多为设备返回错误文本，先检查设备状态',
  SCR_SAVE_FAILED: '让开发者检查目标路径',
  INP_ARG_OUT_OF_RANGE: '用 device_get_props 取分辨率后修正坐标',
  INP_TEXT_ASCII_ONLY: 'v1 只支持 ASCII；中文需设备端输入法',
  INP_KEY_UNKNOWN: '用 android_keycode 的 code 或数字键码',
  INP_EXEC_FAILED: '检查设备状态后重试',
  APP_LIST_TIMEOUT: '返回已解析部分并 partial=true；可缩小 scope 后重试',
  APP_LABEL_NOT_FOUND: '用 app_list_installed 确认包名',
  APP_LABEL_FAILED: '设备或网络忙时会出现，重试',
  APP_LABEL_PARSE_FAILED: '该应用可能没有常规 label，界面回退包名展示',
  APP_LABEL_TIMEOUT: '设备或网络忙时会出现，重试',
  APP_INSTALL_LOCAL_NOT_FOUND: '修正 apkPath 为本机绝对路径',
  APP_INSTALL_FAILED: '按原因处理：签名不一致先卸载；存储不足清理空间；版本降级换更高版本',
  APP_INSTALL_TIMEOUT: '设备可能仍在安装；稍后用 app_list_installed 确认',
  APP_UNINSTALL_FAILED: '用 app_list_installed 确认包名与是否系统应用',
  APP_START_NOT_FOUND: '用 app_list_installed 确认包名',
  APP_START_NO_LAUNCHER: '指定 component（pkg/activity）',
  APP_START_FAILED: '读输出中的 Exception 信息；确认权限 / 组件存在',
  FIL_PATH_NOT_FOUND: '用 file_list_dir 逐级确认路径',
  FIL_PATH_PERMISSION_DENIED: 'v1 不提供提权；换到可读目录（如 /sdcard）',
  FIL_PATH_NOT_DIR: '修正路径',
  FIL_LOCAL_NOT_FOUND: '修正为本机绝对路径',
  FIL_LOCAL_UNWRITABLE: '更换本地目录',
  FIL_PUSH_FAILED: '先用 file_list_dir 确认目标目录',
  FIL_PULL_FAILED: '确认远端路径与权限',
  FIL_TRANSFER_TIMEOUT: '确认设备存储与连接；大文件分批',
  FIL_TRANSFER_CANCELLED: '无需处理；重试时重新发起传输',
  CMD_ARG_EMPTY: '传入非空命令',
  CMD_ARG_TOO_LONG: '拆分为多条命令',
  CMD_ARG_TIMEOUT_RANGE: '调整 timeoutMs',
  CMD_QUEUE_FULL: '等待运行中的命令结束后重试',
  CMD_CANCEL_NOT_FOUND: '无需处理',
  LOG_START_FAILED: '检查设备状态后重试',
  LOG_ARG_INVALID: '调整参数',
  CFG_STORE_CORRUPT: '让开发者确认配置已重置',
  CFG_WRITE_FAILED: '让开发者检查用户目录权限',
  CFG_PROFILE_VALIDATE_FAILED: '修正 host / port',
  // 以下两码 v1.2 退役（契约 §3.4.2「码位保留不复用」）：不再抛出，建议列契约记为「—」
  CFG_PROFILE_ALIAS_DUPLICATE: '—',
  CFG_PROFILE_NOT_FOUND: '重新读取已配对设备列表',
  CFG_PAIRING_NOT_FOUND: '—',
  MCP_CONFIG_UNREADABLE: '让开发者检查文件权限',
  MCP_CONFIG_INVALID: '让开发者修复文件；此时不写入',
  MCP_CONFIG_UNSUPPORTED: '让开发者改用导出片段手工添加',
  MCP_NODE_NOT_FOUND: '安装 Node 22+ 并确保在 PATH',
  MCP_BACKUP_FAILED: '让开发者检查目录权限；未写入',
  MCP_WRITE_FAILED: '让开发者关闭占用文件的程序后重试',
  MCP_VALIDATION_FAILED: '报告问题；未留下损坏文件',
  MCP_TOOL_UNKNOWN: '使用 ai_tool 的 code',
  HUB_TOKEN_REJECTED: '仅记录；不影响工具',
  HUB_FRAME_INVALID: '仅记录；不影响工具',
  SYS_ARG_INVALID: '按 details.message 修正参数',
  SYS_WRITE_FAILED: '让开发者检查目标路径',
  SYS_INTERNAL_ERROR: '附 cause 摘要；报告问题',
};

/** 结构化附加信息（JSON 可序列化）；不同错误码约定不同字段（如 details.field / details.raw / details.reason） */
export type ErrorDetails = Record<string, unknown>;

/**
 * 核心统一错误：所有能力失败一律 reject 本类型（D3 §1.3 D-03）。
 * MCP 侧映射为 isError:true + { error: { code, message, suggestion, details } }；IPC 侧映射为 { ok:false, error }。
 */
export class CoreError extends Error {
  readonly code: ErrorCode;
  readonly details?: ErrorDetails;

  constructor(code: ErrorCode, message: string, details?: ErrorDetails) {
    super(message);
    this.name = 'CoreError';
    this.code = code;
    this.details = details && Object.keys(details).length > 0 ? details : undefined;
  }

  /** 契约「代理自纠建议」 */
  get suggestion(): string {
    return ERROR_SUGGESTIONS[this.code];
  }

  static isCoreError(value: unknown): value is CoreError {
    return value instanceof CoreError;
  }
}

export function isCoreError(value: unknown): value is CoreError {
  return value instanceof CoreError;
}

/** 通用参数校验失败：details.field 指出字段（契约 SYS_ARG_INVALID） */
export function argError(field: string, message: string, details?: ErrorDetails): CoreError {
  return new CoreError('SYS_ARG_INVALID', message, { field, message, ...details });
}

/** 把任意异常归一为 CoreError：已是 CoreError 原样返回；否则包成 SYS_INTERNAL_ERROR（附 cause 摘要） */
export function toCoreError(err: unknown): CoreError {
  if (isCoreError(err)) return err;
  const cause = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return new CoreError('SYS_INTERNAL_ERROR', `未预期错误：${cause}`, { cause });
}

/** 判断 code 是否为契约登记的稳定错误码 */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
