import { test, expect } from "@playwright/test";

const COSMIC_COOKIE = { name: "ui", value: "cosmic", path: "/" };
const SAMPLE_BOX = { x: 200, y: 200, width: 200, height: 200 };
const SKETCH_SETTLE_MS = 2000;

async function sampleCanvasMeanAlpha(
  page: import("@playwright/test").Page,
): Promise<number> {
  return page.evaluate(({ x, y, width, height }) => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
    if (!canvas) return 0;
    const ctx = canvas.getContext("2d");
    if (!ctx) return 0;
    const data = ctx.getImageData(x, y, width, height).data;
    let total = 0;
    for (let i = 3; i < data.length; i += 4) {
      total += data[i];
    }
    return total / (width * height);
  }, SAMPLE_BOX);
}

test.describe("cosmic-004 reduced-motion canvas attenuation", () => {
  test("baseline: canvas is non-empty under no-preference", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.context().addCookies([{ ...COSMIC_COOKIE, domain: "localhost" }]);
    await page.goto("/");
    await page.waitForTimeout(SKETCH_SETTLE_MS);

    const alpha = await sampleCanvasMeanAlpha(page);
    expect(alpha).toBeGreaterThan(0);
  });

  test("reduced: canvas mean alpha < 70% of no-preference baseline", async ({
    page,
  }) => {
    // Capture no-preference baseline
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.context().addCookies([{ ...COSMIC_COOKIE, domain: "localhost" }]);
    await page.goto("/");
    await page.waitForTimeout(SKETCH_SETTLE_MS);
    const baseline = await sampleCanvasMeanAlpha(page);

    // Capture reduced-motion value
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.waitForTimeout(SKETCH_SETTLE_MS);
    const reduced = await sampleCanvasMeanAlpha(page);

    // Both must have rendered something
    expect(baseline).toBeGreaterThan(0);
    expect(reduced).toBeGreaterThan(0);

    // Reduced opacity should be visibly less than baseline (< 70%)
    expect(reduced).toBeLessThan(baseline * 0.7);
  });
});
