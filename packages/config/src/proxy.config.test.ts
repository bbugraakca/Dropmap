import { describe, expect, it } from "vitest";
import { parseProxyList } from "./proxy.config.js";

describe("parseProxyList", () => {
  it("returns empty list when undefined or blank", () => {
    expect(parseProxyList(undefined).proxies).toEqual([]);
    expect(parseProxyList("   ").proxies).toEqual([]);
  });

  it("parses comma-separated proxies with auth", () => {
    const { proxies } = parseProxyList(
      "http://user:pass@proxy1.example.com:8080,http://proxy2.example.com:3128",
    );
    expect(proxies).toHaveLength(2);
    expect(proxies[0]?.server).toContain("proxy1.example.com");
    expect(proxies[0]?.username).toBe("user");
    expect(proxies[0]?.password).toBe("pass");
  });

  it("parses newline-separated list", () => {
    const { proxies } = parseProxyList("http://a:1\nhttp://b:2");
    expect(proxies).toHaveLength(2);
  });
});
