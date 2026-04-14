import type { Page } from "playwright";

/**
 * Drops image / font / media requests to cut bandwidth (HTML + scripts still load for SPAs).
 */
export async function blockHeavyResources(page: Page): Promise<void> {
  await page.route("**/*", (route) => {
    const t = route.request().resourceType();
    if (t === "image" || t === "media" || t === "font") {
      void route.abort();
      return;
    }
    void route.continue();
  });
}
