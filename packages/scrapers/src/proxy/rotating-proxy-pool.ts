import type { ProxyEntry } from "@repo/config";

/**
 * Round-robin proxy pool; callers rotate on retry after failures.
 */
export class RotatingProxyPool {
  private readonly proxies: readonly ProxyEntry[];
  private index = 0;

  constructor(proxies: readonly ProxyEntry[]) {
    this.proxies = proxies;
  }

  next(): ProxyEntry | undefined {
    if (this.proxies.length === 0) {
      return undefined;
    }
    const p = this.proxies[this.index % this.proxies.length];
    this.index += 1;
    return p;
  }

  resetRound(): void {
    this.index = 0;
  }

  size(): number {
    return this.proxies.length;
  }
}
