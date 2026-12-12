/**
 * EBATT-827 §8.A (final sprint) — the interview surfaces' native controls are readable on a real
 * Workers preview: `@layer components` gives every text-like input, select and textarea inside
 * `.interview-surface` a token background/text, a 44 px minimum height and 16 px text, and every
 * bare button the same surface plus a 44 px target. Issue #2637/#2638.
 *
 * This spec reads computed styles and layout boxes from a real Chromium page served by the Workers
 * preview, so a mocked runtime cannot satisfy it. It self-skips outside the Workers-runtime config
 * (`playwright.interviews.config.ts`, E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run
 * against a non-localhost external preview because `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares.
 *
 * Two contexts, one test: an operator admin measures the `New cohort` form on `/admin-interviews`,
 * a respondent measures the consent step's `Continue` on `/interview`. The console form is never
 * submitted (`Create cohort` is only enabled, never clicked), and no locator is page-wide
 * `getByRole("main")` — the route has nested `<main>` nodes (EBATT-742 lesson).
 *
 * Pre-change discriminators: the console `Kind` select and `Name` input are ~21–24 px tall at 14 px
 * text, so the height and font-size assertions fail; `Create cohort` is ~24 px tall, so its height
 * assertion fails. On the respondent side height/contrast already pass, so the own-background
 * assertion (`Continue` is transparent before the layer) is the discriminator. After the layer every
 * assertion passes.
 *
 * Fixtures: run id `uim827` via `interviewRunIds`; `seedInterviewRun(ids, { gate: "confirmed",
 * invitation: "sent" })`; `cleanupInterviewRun(ids)` runs in `finally`. Cleanup deletes by exact id
 * only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-ui-theme.runtime.spec.ts --reporter=list
 */
import { test, expect, type BrowserContext, type Locator } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { openConsole, UI_WAIT_MS } from "./support/setup-steps";
import { waitForSettledStyles } from "./support/motion";
import { INTERVIEW_AI_SCRIPT_NOTE } from "../../src/lib/interviews/vocab";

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
/** The minimum target height SPEC §2.5 sets on text-like controls and bare buttons. */
const MIN_HEIGHT_PX = 44;
/** 1rem with no root override (SPEC §2.5 / plan V7). */
const INPUT_FONT_SIZE = "16px";
const RUN_ID = "uim827";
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

function expectTextControlMetrics(label: string, measured: Measured): void {
  expect(measured.height, `${label} height`).toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
  expect(measured.fontSize, `${label} font-size`).toBe(INPUT_FONT_SIZE);
}

test("[827] the interview surfaces' native controls are readable, 44 px tall and 16 px on a Workers preview",
  async ({ page, context, browser, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    let respondentContext: BrowserContext | undefined;
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });

      await test.step("operator console controls", async () => {
        await context.addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
        await openConsole(page);
        const form = page.getByRole("form", { name: "New cohort" });

        const kind = await measure(form.getByLabel("Kind"));
        expectReadable("Kind", kind);
        expectTextControlMetrics("Kind", kind);

        const ai = form.getByLabel("Enable the AI interviewer for this cohort");
        await ai.check();
        await expect(form.getByText(INTERVIEW_AI_SCRIPT_NOTE, { exact: true })).toBeVisible({ timeout: UI_WAIT_MS });
        await expect(form).not.toContainText("not approved");
        await expect(form).not.toContainText("TEST cohort");

        const name = form.getByLabel("Name");
        const nameMeasured = await measure(name);
        expectReadable("Name", nameMeasured);
        expectTextControlMetrics("Name", nameMeasured);

        const create = form.getByRole("button", { name: "Create cohort" });
        await name.fill("RA contrast probe");
        await expect(create).toBeEnabled();
        const createMeasured = await measure(create);
        expectReadable("Create cohort", createMeasured);
        expect(createMeasured.height, "Create cohort height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      });

      await test.step("respondent consent step", async () => {
        respondentContext = await browser.newContext({ baseURL });
        await respondentContext.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
        const respondentPage = await respondentContext.newPage();
        await respondentPage.goto(INTERVIEW_PATH);
        const cont = respondentPage.getByRole("button", { name: "Continue" });
        await expect(cont).toBeVisible();

        const ownBackground = await cont.evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        );
        expect(ownBackground, "Continue own background").not.toBe("rgba(0, 0, 0, 0)");
        expect(ownBackground, "Continue own background").not.toBe("transparent");

        const contMeasured = await measure(cont);
        expectReadable("Continue", contMeasured);
        expect(contMeasured.height, "Continue height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      });
    } finally {
      await respondentContext?.close();
      cleanupInterviewRun(ids);
    }
  });
