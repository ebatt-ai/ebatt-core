/**
 * EBATT-832 §8.A (final sprint) — the `/tools?welcome=true` invitation notice is a distinct,
 * on-theme card on a real Workers preview: a raised `--surface-raised` surface with a rim left
 * accent and a rim glow, and an "Open your interview" link that is readable (>= 4.5:1) and at
 * least 44 px tall. Issue #2643.
 *
 * This spec reads computed styles and layout boxes from a real Chromium page served by the Workers
 * preview, so a mocked runtime cannot satisfy it. It self-skips outside the Workers-runtime config
 * (`playwright.interviews.config.ts`, E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run
 * against a non-localhost external preview because `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares (the `interview-ui-theme.runtime.spec.ts` precedent).
 *
 * Distinctness is asserted by comparing the notice's computed `box-shadow` and `border-left-color`
 * with the plain IEEE 485 tool card's. Before this item the notice computes `box-shadow: none`
 * (the same as the tool card), so the shadow comparison is the pre-change discriminator; the
 * non-`none` guard stops it passing vacuously.
 *
 * Fixture: run id `uim832`; `seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" })`
 * creates the admin/super_admin/respondent accounts and one open invited A4 cohort whose invitation
 * address is the respondent's email, so `GET /me` returns a non-`complete` stage and the notice
 * renders. `cleanupInterviewRun(ids)` runs in `finally`. Only synthetic `e2e.invalid` rows are
 * touched; the seeded cohort is `invited`, so `foreignOpenRegistrationCohorts()` is unaffected.
 *
 * Every notice locator is scoped to `section[data-waiting-prompt]`: the feedback panel can render
 * its own "Open your interview" link and the survey card can render beside the notice.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-tools-notice.runtime.spec.ts --reporter=list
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
/** SPEC §7.2: every control and button is >= 44 px tall. */
const MIN_HEIGHT_PX = 44;
const RUN_ID = "uim832";
const INVITATION_SENTENCE = "You have an interview invitation from eBatt Limited.";
const OPEN_LABEL = "Open your interview";
const INTERVIEW_PATH = "/interview";
const TOOL_CARD = 'a.card[href="/tools/ieee-485-battery-sizing"]';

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
  height: number;
  /** The element's and its ancestors' non-transparent background colours, page-inward last. */
  backgrounds: string[];
  boxShadow: string;
  borderLeftColor: string;
}

/** Reads computed colour, background chain, shadow and left-border colour, then the layout height. */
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
    return {
      color: computed.color,
      backgrounds,
      boxShadow: computed.boxShadow,
      borderLeftColor: computed.borderLeftColor,
    };
  });
  const box = await locator.boundingBox();
  if (!box) throw new Error("measure: element has no layout box");
  return { ...styles, height: box.height };
}

/** The element's own and inherited backgrounds composited over white; throws on an empty chain. */
function backgroundOf(measured: Measured): Rgba {
  if (measured.backgrounds.length === 0) {
    throw new Error("measure: element and ancestors have no background colour");
  }
  return composite(measured.backgrounds);
}

test("[832] the /tools invitation notice is a distinct card with a readable 44 px Open link on a Workers preview",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
      await page.goto(`${baseURL}/tools?welcome=true`);

      const notice = page.locator("section[data-waiting-prompt]");
      await expect(notice).toHaveCount(1);
      await expect(notice).toBeVisible();
      await expect(notice.getByText(INVITATION_SENTENCE)).toBeVisible();

      const open = notice.getByRole("link", { name: OPEN_LABEL });
      await expect(open).toHaveCount(1);
      await expect(open).toHaveAttribute("href", INTERVIEW_PATH);

      const openMeasured = await measure(open);
      const openContrast = contrastRatio(
        parseColor(openMeasured.color),
        backgroundOf(openMeasured),
      );
      expect(openContrast, "Open link contrast").toBeGreaterThanOrEqual(IMIN);
      expect(openMeasured.height, "Open link height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);

      const toolCard = page.locator(TOOL_CARD);
      await expect(toolCard).toHaveCount(1);
      const noticeMeasured = await measure(notice);
      const cardMeasured = await measure(toolCard);

      expect(noticeMeasured.boxShadow, "notice box-shadow").not.toBe("none");
      expect(noticeMeasured.boxShadow, "notice box-shadow vs tool card")
        .not.toBe(cardMeasured.boxShadow);
      expect(noticeMeasured.borderLeftColor, "notice border-left-color vs tool card")
        .not.toBe(cardMeasured.borderLeftColor);
    } finally {
      cleanupInterviewRun(ids);
    }
  });
