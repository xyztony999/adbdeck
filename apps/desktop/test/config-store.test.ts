import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigStore, DEFAULT_SETTINGS, MAX_PROFILES, PROFILES_FILE, SETTINGS_FILE, localTimestamp } from '../src/main/services/config-store';
import { type FsPort, nodeFs } from '../src/main/services/fs-port';

let dir = '';
const newId = (prefix: string) => `${prefix}_test_${Math.random().toString(36).slice(2, 8)}`;
const now = () => new Date('2026-12-01T10:00:00.000Z');

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'adbdeck-config-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const storeWith = (fs: FsPort) => new ConfigStore({ dir, fs, now, newId });

describe('ConfigStore · 客户端设置', () => {
  it('无文件时返回默认设置且无 warning', async () => {
    const s = new ConfigStore({ dir, now });
    const r = await s.getSettings();
    expect(r.data).toEqual(DEFAULT_SETTINGS);
    expect(r.warning).toBeUndefined();
  });

  it('patch 语义更新并原子写入（UTF-8、缩进 2、末尾换行）', async () => {
    const s = storeWith(nodeFs);
    const next = await s.updateSettings({ hubPort: 52000, rememberLastDevice: false });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, hubPort: 52000, rememberLastDevice: false });
    const text = readFileSync(join(dir, SETTINGS_FILE), 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('"hubPort": 52000');
    expect(text).toContain('"rememberLastDevice": false');
    // 再次读取 = 刚写入的值（未给字段保持原值）
    expect((await s.updateSettings({ lastSerial: 'ABC123' })).hubPort).toBe(52000);
    // 无临时文件残留
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });

  it('settings.update 拒绝 adbPath（只能经 env.setAdbPath）与非法字段值', async () => {
    const s = storeWith(nodeFs);
    await expect(s.updateSettings({ adbPath: 'C:/adb.exe' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'adbPath' } });
    await expect(s.updateSettings({ hubPort: 70000 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    await expect(s.updateSettings({ hubPort: 1.5 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    await expect(s.updateSettings({ rememberLastDevice: 'yes' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'rememberLastDevice' } });
    await expect(s.updateSettings({ whatever: 1 } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID', details: { field: 'whatever' } });
    await expect(s.updateSettings({ locale: 'fr-FR' } as never)).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
  });

  it('allowAdbPath 时可写 adbPath，null 表示恢复自动探测', async () => {
    const s = storeWith(nodeFs);
    const a = await s.updateSettings({ adbPath: 'D:/platform-tools/adb.exe' }, { allowAdbPath: true });
    expect(a.adbPath).toBe('D:/platform-tools/adb.exe');
    const b = await s.updateSettings({ adbPath: null }, { allowAdbPath: true });
    expect(b.adbPath).toBeNull();
  });

  it('损坏文件改名为 .corrupt-<时间戳>，以默认值重建并附 CFG_STORE_CORRUPT', async () => {
    const corruptDir = mkdtempSync(join(tmpdir(), 'adbdeck-corrupt-'));
    try {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(corruptDir, SETTINGS_FILE), '{ not json');
      const s = new ConfigStore({ dir: corruptDir, now, newId });
      const r = await s.getSettings();
      expect(r.data).toEqual(DEFAULT_SETTINGS);
      expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
      const files = readdirSync(corruptDir).sort();
      expect(files).toContain(`settings.json.corrupt-${localTimestamp(now())}`);
      // 已重建为合法 JSON
      expect(JSON.parse(readFileSync(join(corruptDir, SETTINGS_FILE), 'utf8'))).toEqual(DEFAULT_SETTINGS);
    } finally {
      rmSync(corruptDir, { recursive: true, force: true });
    }
  });

  it('结构不合法的设置文件同样视为损坏并重置', async () => {
    const oddDir = mkdtempSync(join(tmpdir(), 'adbdeck-odd-'));
    try {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(oddDir, SETTINGS_FILE), '[1,2,3]');
      const r = await new ConfigStore({ dir: oddDir, now }).getSettings();
      expect(r.warning?.code).toBe('CFG_STORE_CORRUPT');
      expect(r.data).toEqual(DEFAULT_SETTINGS);
    } finally {
      rmSync(oddDir, { recursive: true, force: true });
    }
  });

  it('写入失败抛 CFG_WRITE_FAILED 且不留临时文件', async () => {
    const failing: FsPort = {
      ...nodeFs,
      rename: async () => {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      },
    };
    const s = storeWith(failing);
    await expect(s.updateSettings({ hubPort: 5001 })).rejects.toMatchObject({ code: 'CFG_WRITE_FAILED' });
    expect(readdirSync(dir).filter((f) => f.includes('.tmp-'))).toEqual([]);
  });
});

describe('ConfigStore · 连接档案', () => {
  const base = { alias: '客厅手机', host: '192.168.1.8', port: 37000, connectionMode: 'wireless_pairing' as const };

  it('新建 → 列表 → 编辑（保留 lastConnectedAt）→ 删除', async () => {
    const s = storeWith(nodeFs);
    const created = await s.saveProfile(base);
    expect(created.id.startsWith('prf_')).toBe(true);
    expect(created.lastConnectedAt).toBeNull();
    const touched = await s.touchProfileConnected(created.id);
    expect(touched.lastConnectedAt).toBe('2026-12-01T10:00:00.000Z');
    const edited = await s.saveProfile({ ...base, id: created.id, alias: '卧室手机', port: 37001 });
    expect(edited).toMatchObject({ id: created.id, alias: '卧室手机', port: 37001, lastConnectedAt: '2026-12-01T10:00:00.000Z' });
    expect((await s.listProfiles()).data).toHaveLength(1);
    await s.deleteProfile(created.id);
    expect((await s.listProfiles()).data).toHaveLength(0);
  });

  it('校验失败：空别名 / 超长别名 / 非法主机 / 非法端口 / 非法连接方式', async () => {
    const s = storeWith(nodeFs);
    const cases = [
      { ...base, alias: '  ' },
      { ...base, alias: 'x'.repeat(33) },
      { ...base, host: 'not a host' },
      { ...base, host: '' },
      { ...base, port: 0 },
      { ...base, port: 65536 },
      { ...base, port: 1.2 },
      { ...base, connectionMode: 'usb' as never },
    ];
    for (const c of cases) {
      await expect(s.saveProfile(c)).rejects.toMatchObject({ code: 'CFG_PROFILE_VALIDATE_FAILED' });
    }
    expect((await s.listProfiles()).data).toHaveLength(0);
  });

  it('别名重复抛 CFG_PROFILE_ALIAS_DUPLICATE（编辑自身不算重复）', async () => {
    const s = storeWith(nodeFs);
    const a = await s.saveProfile(base);
    await expect(s.saveProfile({ ...base, host: '192.168.1.9' })).rejects.toMatchObject({ code: 'CFG_PROFILE_ALIAS_DUPLICATE' });
    await expect(s.saveProfile({ ...base, id: a.id })).resolves.toMatchObject({ id: a.id });
    await expect(s.saveProfile({ ...base, id: 'prf_missing', alias: '别的名字' })).rejects.toMatchObject({ code: 'CFG_PROFILE_NOT_FOUND' });
    await expect(s.deleteProfile('prf_missing')).rejects.toMatchObject({ code: 'CFG_PROFILE_NOT_FOUND' });
  });

  it('档案数量上限 200', async () => {
    const capDir = mkdtempSync(join(tmpdir(), 'adbdeck-cap-'));
    try {
      const { writeFileSync } = await import('node:fs');
      const full = Array.from({ length: MAX_PROFILES }, (_, i) => ({
        id: `prf_${i}`,
        alias: `档案 ${i}`,
        host: '10.0.0.1',
        port: 5000 + i,
        connectionMode: 'wireless_tcpip',
        lastConnectedAt: null,
      }));
      writeFileSync(join(capDir, PROFILES_FILE), JSON.stringify(full));
      const s = new ConfigStore({ dir: capDir, now, newId });
      await expect(s.saveProfile(base)).rejects.toMatchObject({ code: 'CFG_PROFILE_VALIDATE_FAILED' });
    } finally {
      rmSync(capDir, { recursive: true, force: true });
    }
  });
});

describe('ConfigStore · 配对记录', () => {
  it('保存 / 同地址覆盖更新 / 删除幂等', async () => {
    const s = storeWith(nodeFs);
    const first = await s.savePairing({ host: '192.168.1.8', port: 38001, alias: '客厅手机' });
    expect(first).toMatchObject({ host: '192.168.1.8', port: 38001, alias: '客厅手机', pairedAt: now().toISOString() });
    expect(first.id.startsWith('pai_')).toBe(true);
    const second = await s.savePairing({ host: '192.168.1.8', port: 38001 });
    expect(second.id).toBe(first.id);
    expect(second.alias).toBeNull();
    expect((await s.listPairings()).data).toHaveLength(1);
    await expect(s.deletePairing(first.id)).resolves.toBeUndefined();
    await expect(s.deletePairing(first.id)).resolves.toBeUndefined();
    expect((await s.listPairings()).data).toHaveLength(0);
  });

  it('非法地址抛 SYS_ARG_INVALID', async () => {
    const s = storeWith(nodeFs);
    await expect(s.savePairing({ host: '', port: 1 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
    await expect(s.savePairing({ host: '1.2.3.4', port: 99999 })).rejects.toMatchObject({ code: 'SYS_ARG_INVALID' });
  });

  it('只存元数据：文件中不含配对码字段', async () => {
    const s = storeWith(nodeFs);
    await s.savePairing({ host: '192.168.1.8', port: 38001, alias: 'x' });
    const text = readFileSync(join(dir, 'pairings.json'), 'utf8');
    expect(text).not.toMatch(/code|pairCode|secret/i);
  });
});
