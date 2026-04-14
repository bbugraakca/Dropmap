import { config } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const webRoot = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = resolve(webRoot, "../..");
if (existsSync(resolve(monorepoRoot, ".env"))) {
  config({ path: resolve(monorepoRoot, ".env") });
}
if (existsSync(resolve(monorepoRoot, ".env.local"))) {
  config({ path: resolve(monorepoRoot, ".env.local"), override: true });
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
