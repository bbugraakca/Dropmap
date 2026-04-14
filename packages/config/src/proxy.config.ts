export type ProxyEntry = {
  server: string;
  username?: string;
  password?: string;
};

export type ProxyConfig = {
  proxies: readonly ProxyEntry[];
};

/**
 * Parses PROXY_LIST: comma or newline separated URLs.
 * Supports http(s)://user:pass@host:port
 */
export function parseProxyList(raw: string | undefined): ProxyConfig {
  if (!raw?.trim()) {
    return { proxies: [] };
  }

  const parts = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const proxies: ProxyEntry[] = [];

  for (const line of parts) {
    try {
      const url = new URL(line);
      const server = `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ""}`;
      const username = url.username ? decodeURIComponent(url.username) : undefined;
      const password = url.password ? decodeURIComponent(url.password) : undefined;
      proxies.push({ server, username, password });
    } catch {
      // Skip invalid entries; caller logs via scraper layer
    }
  }

  return { proxies };
}
