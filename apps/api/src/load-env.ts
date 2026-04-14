import { config } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Loads repo-root `.env` / `.env.local` so `pnpm --filter api dev` sees DATABASE_URL without manual export.
 */
export function loadMonorepoEnv(): void {
  const dir = dirname(fileURLToPath(import.meta.url));
  const monorepoRoot = resolve(dir, "../../..");
  const primary = resolve(monorepoRoot, ".env");
  const local = resolve(monorepoRoot, ".env.local");
  if (existsSync(primary)) {
    config({ path: primary });
  }
  if (existsSync(local)) {
    config({ path: local, override: true });
  }
}

loadMonorepoEnv();
