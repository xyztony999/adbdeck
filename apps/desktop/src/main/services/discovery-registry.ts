// 进行中的无线服务发现登记（IPC 契约 I-15）：ipc:wireless.discover 是长驻 invoke（最长 120 s），
// Electron invoke 没有内建取消，所以每次发现登记一个 AbortController，由独立通道 ipc:wireless.discoverCancel({ id }) 触发，
// 核心随即以已发现的部分 resolve。electron-free，测试直接构造（EC-05）。
export class DiscoveryRegistry {
  private readonly controllers = new Map<string, AbortController>();

  /** 登记一次发现；同一 id 已有进行中的发现时先取消旧的（新的调用取代它） */
  start(id: string): AbortController {
    this.controllers.get(id)?.abort();
    const controller = new AbortController();
    this.controllers.set(id, controller);
    return controller;
  }

  /** 发现结束（返回或抛出）后注销；只注销自己那次，避免误删后来取代它的调用 */
  finish(id: string, controller: AbortController): void {
    if (this.controllers.get(id) === controller) this.controllers.delete(id);
  }

  /** 取消进行中的发现；没有匹配的进行中发现时返回 false（幂等） */
  cancel(id: string): boolean {
    const controller = this.controllers.get(id);
    if (!controller) return false;
    this.controllers.delete(id);
    controller.abort();
    return true;
  }

  /** 取消全部进行中的发现（核心重建 / 退出前），返回取消的个数 */
  cancelAll(): number {
    const ids = Array.from(this.controllers.keys());
    return ids.filter((id) => this.cancel(id)).length;
  }
}
