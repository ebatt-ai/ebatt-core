/**
 * EBATT-830 §8.A (final sprint) — the console's Responses selects and the live-entry field and
 * button are readable, 44 px tall and 16 px on a real Workers preview. Consumes EBATT-827's
 * `control-classes` helpers: `Guide`/`Status` and `Person` must take `fieldClassName`'s token
 * values, and `Record interview` must take `buttonClassName({ variant: "primary" })`.
 *
 * This spec reads computed styles and layout boxes from a real Chromium page served by the Workers
 * preview, so a mocked runtime cannot satisfy it. It self-skips outside the Workers-runtime config
 * (`playwright.interviews.config.ts`, E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run
 * against a non-localhost external preview because `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares.
 *
 * Discrimination (PLAN §15.3): SPEC §8.A's contrast/height/font-size measurements already pass on
 * the bare controls because EBATT-827's `.interview-surface` floor gives them token colours, 44 px
 * and 16 px. The own-background assertion is the red→green discriminator for the primary button:
 * before this item `Record interview` takes the floor's `--surface`; after, `buttonClassName`
 * gives `bg-rim`, which also opts it out of the layer (same shape as the shipped sibling
 * `interview-console-style-a.runtime.spec.ts:136-150`). No spec-mandated measurement is removed.
 *
 * Tab-agnostic (SPEC §8.A): UIM_CTAB's tab shell is optional, so each section is reached by its
 * role/name and a tab is clicked only when a tablist exists. No tab slug is named.
 *
 * Nothing is submitted: the attestation is ticked only so the submit button is enabled; no click
 * lands on a submit. Fixtures: run id `uim830` via `interviewRunIds`; `seedInterviewRun(ids,
 * { gate: "confirmed", invitation: "sent" })` seeds one open invited A4 cohort whose gate is
 * confirmed and whose invitation is sent (live entry is eligible); `cleanupInterviewRun(ids)` runs
 * in `finally` and deletes by exact id only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-console-style-b.runtime.spec.ts --reporter=list
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { openConsole, openCohortInConsole, UI_WAIT_MS } from "./support/setup-steps";
import { waitForSettledStyles } from "./support/motion";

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
/** The minimum target height SPEC §7.2 sets on text-like controls and buttons. */
const MIN_HEIGHT_PX = 44;
/** 1rem with no root override (SPEC §7.2 "Input text"). */
const INPUT_FONT_SIZE = "16px";
const RUN_ID = "uim830";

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
  /** The element's own computed background, before any ancestor is composited. */
  ownBackground: string;
  /** The element's and its ancestors' non-transparent background colours, page-inward last. */
  backgrounds: string[];
}

/** Reads computed colour, font-size, own background and background chain, then the layout height. */
async function measure(locator: Locator): Promise<Measured> {
  await waitForSettledStyles(locator);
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
    return {
      color: computed.color,
      fontSize: computed.fontSize,
      ownBackground: computed.backgroundColor,
      backgrounds,
    };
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

/** The browser-resolved `--rim`, so the comparison is computed value to computed value. */
async function resolvedRim(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--rim)";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return value;
  });
}

function expectOwnBackground(label: string, measured: Measured, rim: string): void {
  expect(parseColor(measured.ownBackground), `${label} own background`).toEqual(parseColor(rim));
}

/** UIM_CTAB's tab shell is optional: click the tab of this name only when a tablist exists. */
async function openTabIfPresent(page: Page, name: string): Promise<void> {
  if (await page.getByRole("tablist").count() === 0) return;
  const tab = page.getByRole("tab", { name, exact: true });
  if (await tab.count() > 0) await tab.click();
}

test("[830] the console's Responses selects and live-entry field/button are readable, 44 px and 16 px on a Workers preview",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      await context.addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
      await openConsole(page);
      const rim = await resolvedRim(page);

      await test.step("select the seeded cohort once (the Cohorts view is the default)", async () => {
        await openCohortInConsole(page, ids.cohortName);
      });

      await test.step("the Responses Guide and Status selects", async () => {
        await openTabIfPresent(page, "Responses");
        const responses = page.getByRole("region", { name: "Responses", exact: true });
        await expect(responses.getByText("No responses match.")).toBeVisible({ timeout: UI_WAIT_MS });

        for (const label of ["Guide", "Status"]) {
          // The <select> sits inside its wrapping <label>, whose full text also holds every
          // option's text, so getByLabel(exact) resolves to 0; the combobox's accessible name
          // is just the label word. getByRole reads the accessible name instead.
          const control = responses.getByRole("combobox", { name: label, exact: true });
          const measured = await measure(control);
          expectReadable(label, measured);
          expect(measured.height, `${label} height`).toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
          expect(measured.fontSize, `${label} font-size`).toBe(INPUT_FONT_SIZE);
        }
      });

      await test.step("the live-entry Person field", async () => {
        await openTabIfPresent(page, "Record an interview");
        const live = page.getByRole("region", { name: "Record an interview", exact: true });
        const person = live.getByLabel("Person", { exact: true });
        await expect(person).toBeVisible({ timeout: UI_WAIT_MS });

        const measured = await measure(person);
        expectReadable("Person", measured);
        expect(measured.height, "Person height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
        expect(measured.fontSize, "Person font-size").toBe(INPUT_FONT_SIZE);
      });

      await test.step("the Record interview primary button", async () => {
        const live = page.getByRole("region", { name: "Record an interview", exact: true });
        const record = live.getByRole("button", { name: "Record interview", exact: true });
        await live.getByLabel(/consent@/).check();
        await expect(record).toBeEnabled();

        const measured = await measure(record);
        expectOwnBackground("Record interview", measured, rim);
        expectReadable("Record interview", measured);
        expect(measured.height, "Record interview height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      });
    } finally {
      cleanupInterviewRun(ids);
    }
  });
