import type { Browser } from "playwright";
import type { ProxyEntry } from "@repo/config";

export async function newStealthContext(
  browser: Browser,
  proxy: ProxyEntry | undefined,
  userAgent: string,
): Promise<ReturnType<Browser["newContext"]>> {
  const proxyConfig =
    proxy === undefined
      ? undefined
      : {
          server: proxy.server,
          username: proxy.username,
          password: proxy.password,
        };

  return browser.newContext({
    userAgent,
    proxy: proxyConfig,
    viewport: { width: 1280, height: 800 },
    locale: "en-US",
  });
}

export function pickRandomUserAgent(userAgents: readonly string[]): string {
  const i = Math.floor(Math.random() * userAgents.length);
  return userAgents[i] ?? userAgents[0] ?? "";
}
