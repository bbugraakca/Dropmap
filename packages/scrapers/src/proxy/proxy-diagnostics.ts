import type { ProxyEntry } from "@repo/config";

/** Safe summary for logs (no credentials). */
export function describeProxyAttempt(proxy: ProxyEntry | undefined): {
  mode: "direct" | "proxy";
  server?: string;
  hasAuth?: boolean;
} {
  if (!proxy) {
    return { mode: "direct" };
  }
  try {
    const raw = proxy.server.includes("://") ? proxy.server : `http://${proxy.server}`;
    const u = new URL(raw);
    return {
      mode: "proxy",
      server: `${u.hostname}${u.port ? `:${u.port}` : ""}`,
      hasAuth: Boolean(proxy.username),
    };
  } catch {
    return { mode: "proxy", server: "[invalid]", hasAuth: Boolean(proxy.username) };
  }
}
