// 通道状态与宿主对话框 / 剪贴板：hub.status / dialog.* / clipboard.write / screen.save（IPC 契约 4.4.2「通道与工具」「截图与输入」）。
// hub.status 迁移自 apps/desktop/src/main/ipc/hub-dialog.ts；dialog.* / clipboard.write 的承载在客户端进程。
//
// 【dialog.* / clipboard.write / screen.save 的承载裁决（批次②③收口）】
// 这四个通道在 Electron 架构里由主进程的原生对话框 / 剪贴板承载；client-winui 架构下对话框与剪贴板
// 都在 WinUI3 客户端进程本地（FileOpenPicker / FileSavePicker / Clipboard API，api-client-winui §5：
// 「批次②③实现后仅剩 dialog.* 不经 sidecar——客户端本地 FileOpenPicker」）。sidecar 不实现：
//   - dialog.openFile / dialog.openDirectory / dialog.saveFile：客户端本地 Picker；
//   - clipboard.write：客户端本地剪贴板；
//   - screen.save（契约：主进程弹保存对话框并写文件）：WinUI3 客户端已经持有 png 字节（screen.capture
//     的响应即含 base64 png），保存 = 客户端本地 FileSavePicker + 本地写文件，不经 sidecar 回环。
// 误路由到 sidecar 时回结构化错误信封：码用模块命名空间的过渡码 WINUI_CHANNEL_NOT_IMPLEMENTED
// （details.channel 携带通道名 + details.reason='host-local-channel' 指明本地承载原因），连接不断开。
// 批次②③复核裁决：契约 §5 的「批次③完成后随路由收窄移除」按其字面理解为不再标记「尚未迁移」的
// 通道——路由收窄完成后，该码的使用收窄到唯一不由 sidecar 承载的一族（本文件），作为客户端本地
// 处理的机器可读标记保留（批次 ask §5 摘要与复核点 3 同此口径；C# 客户端按该码分支识别）。
'use strict';

/** 客户端本地承载通道的结构化说明信封（error 载荷；frame 层包装为 ok:false） */
const hostLocalError = (channel) => ({
  error: {
    code: 'WINUI_CHANNEL_NOT_IMPLEMENTED',
    message: `${channel} 由客户端本地承载（对话框 / 剪贴板 / 文件保存不经 sidecar），请在 WinUI3 客户端进程内直接实现`,
    details: { channel, reason: 'host-local-channel' },
  },
});

function createHostHandlers(deps) {
  const hubStatus = async () => ({ data: deps.hub.status() });

  const openFile = async () => hostLocalError('dialog.openFile');
  const openDirectory = async () => hostLocalError('dialog.openDirectory');
  const saveFile = async () => hostLocalError('dialog.saveFile');
  const clipboardWrite = async () => hostLocalError('clipboard.write');
  const screenSave = async () => hostLocalError('screen.save');

  return {
    'hub.status': hubStatus,
    'dialog.openFile': openFile,
    'dialog.openDirectory': openDirectory,
    'dialog.saveFile': saveFile,
    'clipboard.write': clipboardWrite,
    'screen.save': screenSave,
  };
}

module.exports = { createHostHandlers, hostLocalError };
