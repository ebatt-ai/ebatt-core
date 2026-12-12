/**
 * EBATT-831 §8.A (final sprint) — the respondent interview steps are on-theme cards with readable,
 * 44 px and 16 px controls at 375 × 812, on a real Workers preview.
 *
 * The five legs of SPEC §8.A: the consent step's `Continue` (contrast, height), a sector option row
 * (contrast, height), the consent card behind the `<h1>` (a non-transparent background different from
 * `<body>`), the answer textarea (`Your answer`: contrast, height, computed 16 px), and no
 * horizontal scroll at 375 px. Every measurement reads `getComputedStyle` and the layout box from a
 * real Chromium page, so a jsdom mock cannot satisfy it.
 *
 * This spec self-skips outside the Workers-runtime config (`playwright.interviews.config.ts`,
 * E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run against a non-localhost external
 * preview because `runSqlite` opens the repo-root `.wrangler/state` D1 that only a localhost
 * preview shares.
 *
 * Discriminators: Sprint 1 (EBATT-831) supplied `CARD_CLASS` to `ConsentStep`, so on this base the
 * card leg is a completion/regression guard, not the pre-change discriminator SPEC §8.A describes.
 * The sector-row and textarea metrics were already satisfied by the EBATT-827 layer; they guard
 * against regression. A missing element fails the test rather than skipping a leg.
 *
 * Fixtures: run id `uim831` via `interviewRunIds`; `seedInterviewRun(ids, { gate: "confirmed",
 * invitation: "sent" })`; `cleanupInterviewRun(ids)` runs in `finally`. Cleanup deletes by exact id
 * only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-respondent-style.runtime.spec.ts --reporter=list
 */
import { test, expect, type Locator } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON = "Workers-runtime config only (playwright.interviews.config.ts).";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";
/** WCAG 2.2 AA normal-text minimum. */
const IMIN = 4.5;
/** The minimum target height SPEC §7 ("Target size") sets on actions, choice rows and text controls. */
const MIN_HEIGHT_PX = 44;
/** 1rem with no root override. */
const INPUT_FONT_SIZE = "16px";
const RUN_ID = "uim831";
const INTERVIEW_PATH = "/interview";

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba {
  const match = value.match(/rgba?\(([^)]+)\)/);
  if (!match) throw new Error(`parseColor: unsupported colour "${value}"`);
  const parts = match[1].split(",").map((part) => Number(part.trim()));
  const [r, g, b] = parts;
  return [r, g, b, parts.length === 4 ? parts[3] : 1];
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgba): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(fg: Rgba, bg: Rgba): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

function composite(layers: string[]): Rgba {
  let base: Rgba = [255, 255, 255, 1];
  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const [r, g, b, a] = parseColor(layers[index]);
    base = [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a), 1];
  }
  return base;
}

interface Measured {
  color: string;
  fontSize: string;
  height: number;
  /** The element's and its ancestors' non-transparent background colours, page-inward last. */
  backgrounds: string[];
}

/** Reads computed colour, font-size and background chain, then the layout height, from the page. */
async function measure(locator: Locator): Promise<Measured> {
  const styles = await locator.evaluate((element) => {
    const view = element.ownerDocument.defaultView;
    if (!view) throw new Error("measure: element has no window");
    const backgrounds: string[] = [];
    let node: Element | null = element;
    while (node) {
      const background = view.getComputedStyle(node).backgroundColor;
      if (background && background !== "transparent" && background !== "rgba(0, 0, 0, 0)") {
        backgrounds.push(background);
      }
      node = node.parentElement;
    }
    const computed = view.getComputedStyle(element);
    return { color: computed.color, fontSize: computed.fontSize, backgrounds };
  });
  const box = await locator.boundingBox();
  if (!box) throw new Error("measure: element has no layout box");
  return { ...styles, height: box.height };
}

/** The control's own and inherited backgrounds composited over white; throws on an empty chain. */
function backgroundOf(measured: Measured): Rgba {
  if (measured.backgrounds.length === 0) {
    throw new Error("measure: element and ancestors have no background colour");
  }
  return composite(measured.backgrounds);
}

function expectReadable(label: string, measured: Measured): void {
  expect(contrastRatio(parseColor(measured.color), backgroundOf(measured)), `${label} contrast`)
    .toBeGreaterThanOrEqual(IMIN);
}

test("[831] the respondent steps are on-theme cards with readable, 44 px, 16 px controls at 375 px",
  async ({ page, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(180_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
    try {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
      await page.goto(INTERVIEW_PATH);

      const proceed = page.getByRole("button", { name: "Continue" });
      await expect(proceed).toBeVisible();
      const proceedMeasured = await measure(proceed);
      expectReadable("Continue", proceedMeasured);
      expect(proceedMeasured.height, "Continue height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);

      const card = page
        .getByRole("heading", { name: "Your interview with eBatt Limited", level: 1 })
        .locator("xpath=..");
      const [cardBg, bodyBg] = await card.evaluate((element) => {
        const view = element.ownerDocument.defaultView;
        if (!view) throw new Error("no window");
        return [
          view.getComputedStyle(element).backgroundColor,
          view.getComputedStyle(element.ownerDocument.body).backgroundColor,
        ];
      });
      expect(cardBg, "consent card background").not.toBe(bodyBg);
      expect(cardBg, "consent card background").not.toBe("rgba(0, 0, 0, 0)");

      await proceed.click();
      const solar = page.getByLabel("Solar and hybrid");
      const row = solar.locator("xpath=..");
      await expect(row).toBeVisible();
      const rowMeasured = await measure(row);
      expectReadable("sector row", rowMeasured);
      expect(rowMeasured.height, "sector row height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      await solar.check();
      await page.getByRole("button", { name: "Agree and start the interview" }).click();

      const answer = page.getByLabel("Your answer");
      await expect(answer).toBeVisible();
      const answerMeasured = await measure(answer);
      expectReadable("answer textarea", answerMeasured);
      expect(answerMeasured.height, "answer textarea height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      expect(answerMeasured.fontSize, "answer textarea font-size").toBe(INPUT_FONT_SIZE);

      const overflow = await page.evaluate(() => {
        const root = document.scrollingElement;
        if (!root) throw new Error("no scrollingElement");
        return root.scrollWidth > window.innerWidth;
      });
      expect(overflow, "horizontal scroll at 375 px").toBe(false);
    } finally {
      cleanupInterviewRun(ids);
    }
  });
