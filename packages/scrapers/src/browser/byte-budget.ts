import type { Page } from "playwright";

export type ByteBudget = {
  readonly limitBytes: number;
  readonly usedBytes: number;
  tryConsume(n: number): boolean;
};

/**
 * Tracks approximate egress per browser session against a hard cap (proxy billing).
 */
export function createByteBudget(remainingBytes: number): ByteBudget {
  let consumed = 0;
  const limitBytes = Math.max(0, Math.floor(remainingBytes));
  return {
    get limitBytes() {
      return limitBytes;
    },
    get usedBytes() {
      return consumed;
    },
    tryConsume(n: number): boolean {
      const size = Math.max(0, Math.floor(n));
      if (size === 0) {
        return true;
      }
      if (consumed + size > limitBytes) {
        return false;
      }
      consumed += size;
      return true;
    },
  };
}

/**
 * Counts downloaded response sizes; closes the page when the cap is hit.
 */
export function attachPageByteTracking(page: Page, budget: ByteBudget): void {
  page.on("response", (response) => {
    void (async () => {
      try {
        const headers = response.headers();
        const cl = headers["content-length"];
        let size = 0;
        if (cl) {
          size = parseInt(cl, 10) || 0;
        } else {
          // Avoid buffering every body: conservative estimate when header missing.
          size = 16 * 1024;
        }
        if (size <= 0) {
          return;
        }
        if (!budget.tryConsume(size)) {
          await page.close().catch(() => {});
        }
      } catch {
        // ignore
      }
    })();
  });
}
