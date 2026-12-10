// 全部用户可见文案（PageSpec 1.4 / 6.3 / 6.4；ER-04 / EW-03）：简体中文、直白、结果导向；禁 emoji、感叹号堆叠、系统腔。
// 组件与 store 只从这里取文案；带参数的用函数返回。
import type { IpcError } from '../../../shared/result';

const p2 = (n: number): string => String(n).padStart(2, '0');

export const t = {
  app: {
    title: 'adbdeck',
    tagline: 'ADB 可视化客户端 + MCP 服务',
    bridgeUnavailable: '桌面桥不可用：本页面只能在 adbdeck 客户端中运行。',
  },
  nav: {
    devices: '设备',
    console: '控制台',
    collab: '协同',
    others: '其他',
    screenshot: '截图与触控',
    apps: '应用',
    files: '文件',
    terminal: '终端',
    logs: '日志',
    activity: '活动流水',
    mcp: 'MCP 接入',
    settings: '设置',
    pairNew: '配对新设备',
    pairedDevices: '已配对设备',
    adbEnv: 'adb 环境',
    agentsOnline: (n: number) => `${n} 个代理在线`,
    envOk: 'adb 可用',
    envMissing: '未找到 adb',
  },
  common: {
    refresh: '刷新',
    retry: '重试',
    cancel: '取消',
    ok: '确定',
    save: '保存',
    delete: '删除',
    edit: '编辑',
    connect: '连接',
    close: '关闭',
    copy: '复制',
    copied: '已复制',
    back: '返回',
    loading: '读取中…',
    none: '—',
    selectDeviceFirst: '请先选择一台设备',
    more: '更多',
    search: '搜索',
    seconds: (n: number) => `${n} 秒`,
    succeeded: '成功',
    failed: '失败',
    copiedSerial: '已复制序列号',
  },
  devices: {
    title: '设备',
    empty: '没有发现设备。用 USB 线连接手机并在手机上允许 USB 调试，或配对一台无线设备。',
    pairNew: '配对新设备',
    envBanner: '未找到 adb：请安装 Android platform-tools，或在设置中指定 adb 路径。',
    openSettings: '打开设置',
    setAsCurrent: '设为当前设备',
    current: '当前',
    viewDetail: '查看详情',
    disconnect: '断开',
    switchUsb: '切回 USB',
    disconnectAll: '断开全部无线设备',
    disconnected: (target: string) => `已断开 ${target}`,
    disconnectedN: (n: number) => `已断开 ${n} 台无线设备`,
    switchedUsb: '已切回 USB，请重新插线',
    listTimeout: '读取设备列表超时，稍后重试',
    unauthorizedHint: '请在设备上允许 USB 调试',
    model: '型号',
    serial: '序列号',
    state: '状态',
    transport: '传输方式',
    connectionMode: '连接方式',
    product: '产品名',
    noCurrent: '未选择设备',
    untracked: '设备跟踪不可用，显示最近一次列表',
    openConsole: '打开控制台',
    // 设备页汇总带
    count: (n: number) => `${n} 台设备`,
    onlineCount: (n: number) => `${n} 台在线`,
    adbVersion: (v: string) => `adb ${v}`,
  },
  wizard: {
    title: '配对新设备',
    // 方式（Radio 切换四种；配对码 / 二维码的 label 取字典 pairing_method）
    methodTcpip: 'TCP 端口',
    methodDirect: '已知地址',
    // 步骤
    stepPair: '配对',
    stepScan: '扫码配对',
    stepConnect: '连接',
    stepSwitch: '切换端口',
    // 配对码方式 ①
    host: 'IP 地址',
    hostPlaceholder: 'IPv4 或主机名，例如 192.168.1.8',
    pairPort: '配对端口',
    code: '配对码',
    codePlaceholder: '手机「无线调试」页面的六位数字',
    codeHint: '在手机 无线调试 → 使用配对码配对设备 里查看',
    // 二维码方式 ①
    qrName: '名称',
    qrNamePlaceholder: '显示在手机的已配对设备列表里',
    qrHint: '在手机上打开 无线调试 → 使用二维码配对设备，扫描这个二维码',
    qrAlt: '配对二维码',
    waitScan: (n: number) => `等待手机扫码… 剩余 ${n} 秒`,
    cancelWait: '取消等待',
    restartWait: '重新等待',
    waitTimeout: '没有发现手机。请确认手机已扫码，并且和电脑在同一个 Wi-Fi',
    discoverUnavailable: '无法监听局域网发现服务，可能被防火墙拦截',
    discoverUnavailableWithFallback: '无法监听局域网发现服务，可能被防火墙拦截。可以改用配对码方式',
    useCode: '改用配对码',
    // 连接步 ②
    connectPort: '连接端口',
    connectPortPlaceholder: '手机「无线调试」主页面上的端口',
    connectPortFound: '已自动找到连接端口',
    connectPortNotFound: '没有自动找到连接端口，请输入手机 无线调试 主页面的端口',
    discovering: '发现端口中…',
    alias: '别名（可选）',
    // TCP 端口方式 ①
    tcpipDevice: 'USB 设备',
    tcpipPort: '端口',
    switching: '切换中…',
    waitReappear: '等待设备以无线方式重新出现（最多 10 秒）',
    deviceWillReappear: '设备会先消失再出现',
    // 已知地址
    connectionMode: '连接方式',
    // 两种连接方式的连接动作相同，区别只在手机那头是怎么开启无线连接的
    directModeHint: {
      wireless_pairing: '手机「无线调试」主页面上显示的 IP 和端口。电脑之前和这台手机配对过（配对码或二维码）就能直接连',
      wireless_tcpip: '用数据线执行过「切换 TCP 端口」的设备。不用配对，端口固定（默认 5555），手机重启后要重新切换',
    },
    // 按钮
    pairNow: '配对',
    pairing: '配对中…',
    connectNow: '连接',
    connecting: '连接中…',
    // 结果
    connected: '已连接，设备出现在列表中',
    connectedPending: '已发送连接请求，设备尚未上线，稍后自动刷新',
    saveFailed: (m: string) => `设备已连接，但没能保存到已配对设备：${m}`,
    // 校验
    hostRequired: '请输入 IP 地址',
    hostInvalid: 'IP 地址须为 IPv4 或主机名',
    portRequired: '请输入端口',
    portRange: '端口须为 1–65535',
    portRangeHigh: '端口须为 1024–65535',
    codeRequired: '请输入配对码',
    codeInvalid: '配对码须为 6 位数字',
    needUsbDevice: '请选择一台已授权的 USB 设备',
    noUsbDevice: '没有可切换的 USB 设备，先用 USB 线连接并授权',
    progress: '进度',
  },
  pairedDevices: {
    title: '已配对设备',
    empty: '还没有已配对设备。用「配对新设备」完成一次配对，之后会自动出现在这里。',
    loadFailed: '读取已配对设备失败',
    alias: '别名',
    address: '地址',
    lastConnected: '上次连接',
    never: '从未',
    online: '在线',
    offline: '离线',
    switchTo: '切换到该设备',
    refreshPort: '刷新端口',
    connected: (alias: string) => `已连接 ${alias}`,
    connectFailed: '连接失败。核对 IP 和端口是否变了：可「刷新端口」或「编辑」',
    connectUnpaired: '这台设备还没配对，先配对一次',
    connectTimeout: '连接超时（15 秒）。确认手机 Wi-Fi 已开启',
    portUpdated: (port: number) => `已更新端口：${port}`,
    portUpdatedMerged: (port: number, other: string) => `已更新端口：${port}（与「${other}」是同一地址，已合并为一条）`,
    portNotFound: '没有发现这台设备。请确认手机已开启无线调试，或手动修改端口',
    deleted: (alias: string) => `已删除 ${alias}`,
    saved: '已保存',
    deleteConfirm: (alias: string) => `删除 ${alias}？手机上的配对关系不会被取消`,
    // 编辑对话框
    editTitle: '编辑已配对设备',
    aliasPlaceholder: '例如：客厅手机',
    hostPlaceholder: 'IPv4 或主机名',
    portLabel: '连接端口',
    editHint: '手机「无线调试」主页面上「IP 地址和端口」显示的就是这两项',
    aliasTooLong: '别名不能超过 32 个字符',
    hostRequired: '请输入 IP 地址',
    portRequired: '请输入连接端口',
    portRange: '端口须为 1–65535',
  },
  detail: {
    title: '设备详情',
    summary: '设备概要',
    properties: '系统属性',
    actions: '接入操作',
    reread: '重新读取',
    setAsCurrent: '设为当前设备',
    model: '型号',
    brand: '品牌',
    android: 'Android 版本',
    sdk: 'SDK 级',
    resolution: '分辨率',
    notRead: '未读取',
    serial: '序列号',
    product: '产品名',
    filterProps: '按中文名、属性名或值过滤',
    noProps: '未读取到属性',
    noMatchedProps: '没有匹配的系统属性',
    // 系统属性卡的常见属性区与卡头的两个文字按钮
    commonProps: '常见属性',
    expandAll: '全部展开',
    collapseAll: '全部折叠',
    offline: '设备离线，属性读取失败',
    unauthorized: '未授权：请在设备上允许 USB 调试',
    propsTimeout: '读取属性超时，点「重新读取」',
    notOnline: '设备已不在线',
    back: '返回设备列表',
    switchTcpip: '切换到 TCP 端口…',
    disconnect: '断开无线设备',
    switchUsb: '切回 USB',
    pairNew: '配对新设备…',
    state: '状态',
    transport: '传输方式',
    connectionMode: '连接方式',
    loading: '正在读取设备属性…',
  },
  gate: {
    unauthorized: '请在设备上允许 USB 调试',
    offline: '设备离线，重新连接后自动刷新',
    recovery: '设备处于 recovery 模式，无法操作',
    connecting: '正在连接…',
  },
  console: {
    title: '截图与触控',
    capture: '截图',
    refresh: '刷新截图',
    save: '保存',
    capturing: '正在截图…',
    empty: '还没有截图',
    autoRefresh: '自动刷新',
    savedTo: (p: string) => `已保存到 ${p}`,
    outOfRange: (w: number, h: number) => `坐标超出屏幕范围（${w}×${h}）`,
    size: '尺寸',
    took: '耗时',
    source: '来源',
    mcpBanner: '此图由 AI 编码代理截取',
    tapMark: '最近点按',
    text: '文本',
    textPlaceholder: '输入 ASCII 文本，回车发送',
    send: '发送',
    asciiOnly: 'v1 只支持 ASCII，中文需在手机上用输入法输入',
    keys: '按键',
    moreKeys: '更多按键',
    keyCode: '键码 0–300',
    unknownKey: '未知按键，用按键名或 0–300 的键码',
    mcpDot: '有新的代理截图',
  },
  apps: {
    title: '应用',
    scopeThird: '第三方',
    scopeAll: '全部',
    search: '按包名搜索',
    install: '安装应用',
    refresh: '刷新',
    empty: '设备上没有应用',
    emptyFiltered: '没有匹配的应用',
    name: '应用名',
    package: '包名',
    version: '版本',
    system: '系统',
    systemTag: '系统',
    enabled: '已启用',
    disabled: '已停用',
    start: '启动',
    stop: '停止',
    uninstall: '卸载',
    partial: '部分应用的版本信息未读取完整。',
    installTitle: '安装应用',
    installConfirm: (n: number) => `安装 ${n} 个应用？`,
    installing: (f: string, s: number) => `安装中 ${f}（已用时 ${s} 秒）`,
    installedN: (n: number) => `已安装 ${n} 个应用`,
    started: (n: string) => `已启动 ${n}`,
    stopped: '已停止',
    uninstallTitle: '卸载应用',
    uninstallConfirm: (n: string) => `卸载 ${n}？应用数据会一并删除`,
    uninstalled: '已卸载',
    noLauncherTitle: '该应用没有入口界面',
    noLauncher: '输入组件名（pkg/activity）启动',
    listTimeout: '读取应用列表超时，稍后重试或缩小范围',
    replace: '覆盖安装（保留数据）',
    localNotFound: (p: string) => `找不到安装包：${p}`,
  },
  files: {
    title: '文件',
    path: '路径',
    go: '前往',
    up: '返回上级',
    quick: '快捷目录',
    push: '推送',
    pushFile: '推送文件',
    pushDir: '推送目录',
    pull: '拉取',
    empty: '目录为空',
    notFound: (p: string) => `目录不存在：${p}`,
    permissionDenied: '该目录需要 root 权限，v1 不提供提权',
    notDir: '这不是目录',
    name: '名称',
    size: '大小',
    mtime: '修改时间',
    pushTarget: '目标目录',
    pushTitle: '推送到设备',
    pushConfirm: (n: number, dir: string) => `推送 ${n} 项到 ${dir}？`,
    pushedN: (n: number) => `已推送 ${n} 项`,
    pulledN: (n: number) => `已拉取 ${n} 项`,
    queue: '传输队列',
    queueEmpty: '没有传输',
    direction: '方向',
    pathPair: '本地 ⇄ 设备',
    bytes: '已传输',
    status: '状态',
    duration: '用时',
    selectPullTarget: '选择拉取到的本地目录',
    loading: '正在读取目录…',
  },
  terminal: {
    title: '终端',
    placeholder: 'shell 命令',
    run: '运行',
    running: '运行中',
    cancel: '取消',
    timeout: '超时（秒）',
    history: '历史',
    clear: '清空',
    clearConfirm: '清空本设备的命令历史？',
    empty: '输入一条 shell 命令，回车运行。↑ ↓ 浏览历史。',
    runningCount: (n: number) => `运行中 ${n}`,
    exit: (code: number | null) => `退出码 ${code === null ? '—' : code}`,
    rerun: '重跑',
    startedAt: '开始时间',
    elapsed: '耗时',
    truncated: '输出超过 1 MB，已截断',
    timeoutNote: (s: number) => `超过 ${s} 秒未结束，已终止`,
    cancelled: '已取消',
    command: '命令',
    showHistory: '展开历史',
    hideHistory: '收起历史',
    deviceLost: '设备已断开，命令未完成',
  },
  logs: {
    title: '日志',
    start: '开始',
    stop: '停止',
    clear: '清屏',
    levelMin: '最低级别',
    tags: '标签',
    tagsPlaceholder: '输入 tag 或 tag:level 后回车',
    pid: '进程',
    pidHint: '进程号可在终端用 pidof <包名> 查询',
    keyword: '关键字',
    waiting: '等待日志…',
    emptyFiltered: '当前过滤条件下暂无日志',
    statusRunning: (n: number, d: number) => `运行中 · 已接收 ${n} 行 · 已丢弃 ${d} 行`,
    ended: '日志已停止',
    deviceLost: '设备离线，日志已停止',
    autoScroll: '自动滚动',
    time: '时间',
    process: '进程',
    level: '级别',
    tag: '标签',
    message: '内容',
  },
  activity: {
    title: '活动流水',
    stream: '流水',
    wall: '截图墙',
    source: '来源',
    type: '类型',
    device: '设备',
    allSources: '全部来源',
    allTypes: '全部类型',
    allDevices: '全部设备',
    timeRange: '时间范围',
    empty: '还没有活动。操作设备或让 AI 编码代理调用 MCP 工具后，这里会出现记录。',
    wallEmpty: '截图墙还没有图片',
    clear: '清空',
    clearConfirm: '清空活动流水？截图墙不受影响',
    summary: '摘要',
    time: '时间',
    commandDetail: '命令详情',
    saveImage: '保存',
    removeImage: '删除（本地）',
    stdout: '标准输出',
    stderr: '标准错误',
    previewOnly: '来自 MCP 代理，只保留不超过 4 KB 的输出预览',
    noOutput: '没有可显示的输出',
    shotSummary: (w: number, h: number, ms: number) => `截图 ${w}×${h} · ${ms} ms`,
    clearTitle: '清空活动流水',
  },
  mcp: {
    title: 'MCP 接入',
    intro: '把 adbdeck 的 MCP 服务登记到 AI 编码工具。写入前会备份配置文件，只新增或更新本服务的条目，其他内容保持不变；失败时自动恢复原文件。',
    redetect: '重新检测',
    registerSelected: '注册所选工具',
    registerOne: '注册',
    update: '更新',
    exportFragment: '导出片段',
    tool: '工具',
    status: '状态',
    configFile: '配置文件',
    notDetected: '未检测到配置文件',
    entry: '当前条目',
    expected: '应有条目',
    lastRegistered: '上次注册',
    staleHint: '安装路径已变化，需更新',
    confirmTitle: '一键注册',
    confirmBody: '将写入以下文件',
    writing: '写入中…',
    registeredN: (n: number) => `已注册 ${n} 个工具`,
    missingAfterRegister: (p: string) => `未写入：${p} 不存在。可点「导出片段」手工添加`,
    backupAt: (p: string) => `备份：${p}`,
    exportTitle: '导出配置片段',
    copy: '复制',
    saveAs: '保存为文件',
    nodePlaceholderHint: '未找到 Node.js，片段中 command 为占位符，请替换为本机 node 路径',
    unknownTool: '未知工具',
    selectAtLeastOne: '请至少勾选一个工具',
    partialN: (ok: number, bad: number) => `已注册 ${ok} 个工具，${bad} 个未完成`,
    allFailed: '没有写入任何配置',
  },
  settings: {
    title: '设置',
    env: '调试环境',
    general: '通用',
    hub: '同步通道',
    about: '关于',
    adbPath: 'adb 路径',
    version: '版本',
    source: '来源',
    error: '错误',
    notFound: '未找到 adb',
    redetect: '重新检测',
    chooseAdb: '选择 adb 路径',
    autoDetect: '恢复自动探测',
    detectOrderHint: '探测顺序：这里指定的 adb 路径 → ANDROID_HOME / ANDROID_SDK_ROOT 下的 platform-tools → PATH 中的 adb。MCP 服务启动时按同一顺序探测。',
    changeAdbConfirm: '修改 adb 路径会重启设备跟踪，并结束正在进行的日志与命令。继续？',
    adbUpdated: '已更新，正在重新检测',
    language: '界面语言',
    languageNote: 'v1 预设简体中文，切换在后续版本提供',
    rememberDevice: '记住上次选中的设备',
    hubPort: '同步通道端口',
    hubPortPlaceholder: '空 = 每次随机',
    status: '状态',
    hubListening: '监听中',
    hubStopped: '已停止',
    port: '端口',
    agents: '在线代理数',
    hubNote: 'AI 编码代理经 MCP 操作设备时，截图与命令会实时显示在活动流水。客户端未运行时代理仍可工作。',
    saved: '已保存',
    savedNextStart: '已保存，下次启动生效',
    appVersion: '版本',
    coreVersion: '核心版本',
    nodeVersion: 'Node',
    electronVersion: 'Electron',
    platform: '平台',
    adbFileFilter: 'adb 可执行文件',
  },
};

/** 错误码 → 文案（PageSpec 6.3；未知码显示 message 原文 + code） */
/** 切换当前设备已生效、但记忆值写盘失败时的专属提示（CFG_WRITE_FAILED 在这个场景的含义是「已切换、未记住」，与其它写盘失败不同） */
export const switchedButNotSaved = '已切换到该设备，但未能记住这次选择（配置文件写入失败），下次启动需要重新选择';

export const errorText = (e: IpcError): string => {
  const msg = e.details?.message;
  const message = typeof msg === 'string' ? msg : e.message;
  switch (e.code) {
    case 'ADB_ENV_NOT_FOUND':
      return '未找到 adb：请安装 Android platform-tools，或在设置中指定 adb 路径';
    case 'ADB_ENV_UNUSABLE': {
      const p = e.details?.path;
      return `adb 不可用（${typeof p === 'string' ? p : '当前路径'}）：请在设置中更换路径`;
    }
    case 'ADB_ENV_TIMEOUT':
      return '检测 adb 超时，稍后重试';
    case 'DEV_TRACK_UNAVAILABLE':
      return '设备跟踪暂不可用，列表显示最近一次结果；重新点「刷新」仍可读取';
    case 'DEV_LIST_TIMEOUT':
      return '读取设备列表超时，稍后重试';
    case 'DEV_STATE_OFFLINE':
      return '设备离线，重新连接后自动刷新';
    case 'DEV_STATE_UNAUTHORIZED':
      return '未授权：请在设备上允许 USB 调试';
    case 'DEV_STATE_LOST':
      return '设备已断开，操作未完成';
    case 'DEV_SERIAL_NOT_FOUND':
      return '设备已不在线，刷新列表';
    case 'DEV_PROPS_TIMEOUT':
      return '读取属性超时，点「重新读取」';
    case 'DEV_CONNECT_FAILED':
      return '连接失败。核对地址和端口；没配对过的设备要先配对';
    case 'DEV_CONNECT_TIMEOUT':
      return '连接超时（15 秒）。确认手机 Wi-Fi 已开启';
    case 'DEV_CONNECT_UNPAIRED':
      return '这台设备还没配对，先完成配对再连接';
    case 'DEV_DISCONNECT_FAILED':
      return `断开失败：${message}`;
    case 'DEV_TCPIP_NOT_USB':
      return '只能对已授权的 USB 设备切换端口';
    case 'DEV_TCPIP_FAILED':
      return `切换失败：${message}`;
    case 'DEV_TCPIP_REAPPEAR_TIMEOUT':
      return '设备没有以无线方式重新出现。确认手机 IP 后用「已知地址」';
    case 'DEV_USB_SWITCH_FAILED':
      return `切回 USB 失败：${message}`;
    case 'DEV_PAIR_INVALID_ARG':
      return '配对地址或配对码格式错误';
    case 'DEV_PAIR_CODE_INVALID':
      return '配对码不对。核对手机上的六位数字后重试';
    case 'DEV_PAIR_TIMEOUT':
      return '配对超时（15 秒无响应）。确认手机和电脑在同一个 Wi-Fi';
    case 'DEV_PAIR_UNREACHABLE':
      return '连不上配对地址。确认同一个 Wi-Fi、手机已开启无线调试';
    case 'DEV_PAIR_BUSY':
      return '已有一次配对正在进行，等它结束再试';
    case 'SCR_CAPTURE_TIMEOUT':
      return '截图超时（10 秒），设备负载高时会出现，重试';
    case 'SCR_CAPTURE_INVALID':
      // 核心消息带诊断信息（字节数 / 退出码 / 是否被截断）；details.raw 可能是 PNG 的二进制，不拼进文案
      return `截图数据无效：${message}。设备正忙或输出被截断时会出现，重试`;
    case 'SCR_SAVE_FAILED':
      return '保存失败，检查目标路径';
    case 'INP_ARG_OUT_OF_RANGE': {
      const w = e.details?.width;
      const h = e.details?.height;
      return typeof w === 'number' && typeof h === 'number' ? `坐标超出屏幕范围（${w}×${h}）` : '坐标超出屏幕范围';
    }
    case 'INP_TEXT_ASCII_ONLY':
      return 'v1 只支持 ASCII，中文需在手机上用输入法输入';
    case 'INP_KEY_UNKNOWN':
      return '未知按键，用按键名或 0–300 的键码';
    case 'INP_EXEC_FAILED':
      return `输入未执行：${message}`;
    case 'APP_LIST_TIMEOUT':
      return '读取应用列表超时，稍后重试或缩小范围';
    // 应用显示名（v1.8，PageSpec 4.4「获取显示名」行）：NOT_FOUND / PARSE_FAILED / FAILED+TIMEOUT 三种走向
    case 'APP_LABEL_NOT_FOUND':
      return '应用不存在，刷新列表';
    case 'APP_LABEL_PARSE_FAILED':
      return '无法解析显示名，继续用包名';
    case 'APP_LABEL_FAILED':
      return '获取显示名失败，重试';
    case 'APP_LABEL_TIMEOUT':
      return '获取显示名超时，重试';
    case 'APP_INSTALL_LOCAL_NOT_FOUND': {
      const p = e.details?.path;
      return `找不到安装包：${typeof p === 'string' ? p : message}`;
    }
    case 'APP_INSTALL_FAILED': {
      const reason = typeof e.details?.reason === 'string' ? (e.details.reason as string) : '';
      if (reason.includes('UPDATE_INCOMPATIBLE')) return '签名与已安装版本不一致，先卸载旧版';
      if (reason.includes('INSUFFICIENT_STORAGE')) return '设备存储不足';
      if (reason.includes('VERSION_DOWNGRADE')) return '安装包版本低于已安装版本';
      return `安装失败：${message}`;
    }
    case 'APP_INSTALL_TIMEOUT':
      return '安装超时，设备可能仍在安装，稍后刷新查看';
    case 'APP_UNINSTALL_FAILED':
      return `卸载失败：${message}`;
    case 'APP_START_NOT_FOUND':
      return '应用未安装，刷新列表';
    case 'APP_START_NO_LAUNCHER':
      return '该应用没有入口界面，需要指定组件';
    case 'APP_START_FAILED':
      return `启动失败：${message}`;
    case 'FIL_PATH_NOT_FOUND':
      return `目录不存在：${message}`;
    case 'FIL_PATH_PERMISSION_DENIED':
      return '该目录需要 root 权限，v1 不提供提权';
    case 'FIL_PATH_NOT_DIR':
      return '这不是目录';
    case 'FIL_LOCAL_NOT_FOUND':
      return '本地路径不存在';
    case 'FIL_LOCAL_UNWRITABLE':
      return '本地目录不可写，换一个目录';
    case 'FIL_PUSH_FAILED':
      return `推送失败：${message}（目标目录是否存在？）`;
    case 'FIL_PULL_FAILED':
      return `拉取失败：${message}`;
    case 'FIL_TRANSFER_TIMEOUT':
      return '传输超时，大文件可分批';
    case 'FIL_TRANSFER_CANCELLED':
      return '传输已取消';
    case 'CMD_ARG_EMPTY':
      return '请输入命令';
    case 'CMD_ARG_TOO_LONG':
      return '命令超过 4096 字符，拆成多条';
    case 'CMD_ARG_TIMEOUT_RANGE':
      return '超时须在 1–600 秒';
    case 'CMD_QUEUE_FULL':
      return '该设备排队命令已满（32 条），等运行中的结束';
    case 'CMD_CANCEL_NOT_FOUND':
      return '命令已结束，无需取消';
    case 'LOG_START_FAILED':
      return '无法开始日志，确认设备在线后重试';
    case 'LOG_ARG_INVALID':
      return `日志过滤参数不合法：${message}`;
    case 'CFG_STORE_CORRUPT':
      return '配置文件损坏，已备份并重置为默认值';
    case 'CFG_WRITE_FAILED':
      // 该码由设置 / 已配对设备的全部写盘共用，文案保持中性（ER-04 / Gate 2 W-02）；切换设备场景用上面的 switchedButNotSaved
      return '未能写入配置文件：请检查文件是否被占用、目录是否可写，然后重试';
    case 'CFG_PROFILE_VALIDATE_FAILED': {
      // 通用情形是「主机或端口格式不正确」；别名超长、地址与另一条记录相同带 details 以便说清原因
      if (e.details?.field === 'alias') return '别名不能超过 32 个字符';
      if (e.details?.reason === 'address_in_use') return '这个地址已被另一台已配对设备使用';
      return '主机或端口格式不正确';
    }
    case 'CFG_PROFILE_NOT_FOUND':
      return '这台设备已从已配对设备中移除，列表已刷新';
    case 'MCP_CONFIG_UNREADABLE':
      return '配置文件不可读，检查文件权限';
    case 'MCP_CONFIG_INVALID':
      return `配置文件解析失败，未写入：${message}。修复格式后重试`;
    case 'MCP_CONFIG_UNSUPPORTED':
      return 'Codex 配置用了本工具暂不支持的 TOML 写法，未写入。可点「导出片段」手工添加';
    case 'MCP_NODE_NOT_FOUND':
      return '找不到 Node.js。安装 Node 22+ 并确保在 PATH 中后重试';
    case 'MCP_BACKUP_FAILED':
      return '备份失败，未写入。检查目录权限';
    case 'MCP_WRITE_FAILED':
      return '写入失败，已恢复原文件。关闭占用该文件的程序后重试';
    case 'MCP_VALIDATION_FAILED':
      return '写入后校验失败，已恢复原文件';
    case 'MCP_TOOL_UNKNOWN':
      return '未知工具';
    case 'SYS_ARG_INVALID':
      // 字段级提示：优先 details.message
      return message || '参数不合法';
    case 'SYS_WRITE_FAILED':
      return '保存失败，检查目标路径';
    case 'SYS_INTERNAL_ERROR':
      return `操作失败：${message}（${e.code}）`;
    default:
      return `操作失败：${message}（${e.code}）`;
  }
};

/** 连接已配对设备失败的文案（PageSpec 4.1 区块 B「连接」行）：提醒地址可能变了，可刷新端口或编辑 */
export const pairedConnectErrorText = (e: IpcError): string => {
  switch (e.code) {
    case 'DEV_CONNECT_FAILED':
      return t.pairedDevices.connectFailed;
    case 'DEV_CONNECT_UNPAIRED':
      return t.pairedDevices.connectUnpaired;
    case 'DEV_CONNECT_TIMEOUT':
      return t.pairedDevices.connectTimeout;
    default:
      return errorText(e);
  }
};

export const pad2 = p2;
