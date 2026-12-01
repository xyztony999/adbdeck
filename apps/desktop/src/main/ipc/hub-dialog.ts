// 通道状态与本机工具：ipc:hub.status / dialog.* / clipboard.write（IPC 契约 4.4.2「通道与工具」）。
import type { SaveResult } from '../../shared/channels';
import { fail, ok } from '../../shared/result';
import type { HubStatus } from '../../shared/types';
import { entry } from './types';
import type { DialogFilter, HandlerEntry, HandlerFn, IpcDeps } from './types';
import { guard } from './util';
import { asRecord, needString, optBool, optString } from './validate';

/** 清理对话框过滤器的扩展名：去掉前导点、丢弃空项 */
export const sanitizeFilters = (raw: unknown): DialogFilter[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  const out: DialogFilter[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { name, extensions } = item as { name?: unknown; extensions?: unknown };
    const clean = Array.isArray(extensions) ? extensions.filter((e): e is string => typeof e === 'string' && e.replace(/^\./, '').length > 0).map((e) => e.replace(/^\./, '')) : [];
    out.push({ name: typeof name === 'string' ? name : '', extensions: clean });
  }
  return out;
};

export function createHubDialogHandlers(deps: IpcDeps): HandlerEntry[] {
  const hubStatus: HandlerFn<'ipc:hub.status'> = () => guard(async () => ok<HubStatus>(deps.hub.status()));

  const openFile: HandlerFn<'ipc:dialog.openFile'> = (payload) =>
    guard(async () => {
      const p = asRecord(payload);
      const multiple = optBool(p, 'multiple') === true;
      const filters = sanitizeFilters(p.filters);
      const choice = await deps.host.showOpenDialog({ ...(multiple ? { multiple: true } : {}), ...(filters ? { filters } : {}) });
      return ok({ canceled: choice.canceled, paths: multiple ? choice.paths : choice.paths.slice(0, 1) });
    });

  const openDirectory: HandlerFn<'ipc:dialog.openDirectory'> = () =>
    guard(async () => {
      const choice = await deps.host.showOpenDialog({ directory: true });
      return ok({ canceled: choice.canceled, paths: choice.paths.slice(0, 1) });
    });

  const saveFile: HandlerFn<'ipc:dialog.saveFile'> = (payload) =>
    guard<SaveResult>(async () => {
      const p = asRecord(payload);
      const defaultName = optString(p, 'defaultName');
      const content = needString(p, 'content');
      const choice = await deps.host.showSaveDialog({ ...(defaultName ? { defaultPath: defaultName } : {}) });
      if (choice.canceled || !choice.filePath) return ok<SaveResult>({ canceled: true });
      try {
        await deps.writeFile(choice.filePath, content);
      } catch (e) {
        return fail('SYS_WRITE_FAILED', `保存失败，检查目标路径：${choice.filePath}（${e instanceof Error ? e.message : String(e)}）`);
      }
      return ok<SaveResult>({ canceled: false, path: choice.filePath });
    });

  const clipboardWrite: HandlerFn<'ipc:clipboard.write'> = (payload) =>
    guard(async () => {
      deps.host.writeText(needString(asRecord(payload), 'text'));
      return ok(undefined);
    });

  return [
    entry('ipc:hub.status', hubStatus),
    entry('ipc:dialog.openFile', openFile),
    entry('ipc:dialog.openDirectory', openDirectory),
    entry('ipc:dialog.saveFile', saveFile),
    entry('ipc:clipboard.write', clipboardWrite),
  ];
}
