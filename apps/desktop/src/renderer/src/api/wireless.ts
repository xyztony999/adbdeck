// API：无线服务发现与二维码材料（ipc:pair.prepare / ipc:wireless.discover / ipc:wireless.discoverCancel）
import type { DiscoverMode, MdnsServiceType } from '../../../shared/types';
import { invoke } from './client';

/** 二维码配对的准备材料：名称（电脑主机名）、6 位密码、二维码内容；只在内存中使用（P-11） */
export const prepareQrPair = () => invoke('ipc:pair.prepare');

/** 无线服务发现（长驻调用，最长 120 s）：id 用于取消；环境不可用不失败，以 unavailable 表达 */
export const discoverWireless = (args: { id: string; services?: MdnsServiceType[]; timeoutMs?: number; mode?: DiscoverMode }) =>
  invoke('ipc:wireless.discover', args);

/** 取消进行中的发现；没有匹配的进行中发现时 cancelled=false（幂等） */
export const cancelDiscover = (id: string) => invoke('ipc:wireless.discoverCancel', { id });
