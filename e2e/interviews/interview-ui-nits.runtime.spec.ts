/**
 * EBATT-BUGFIX-2669 §8.A — three interview-restyle visual leftovers on a real Workers preview:
 * (a) the upload panel's `::file-selector-button` matches the kit secondary button,
 * (b) the `/tools?welcome=true` invitation notice glows in `--rim-soft`,
 * (c) the Cohort setup **Revoke gate** button stays legible while disabled, and
 * (d) **Record interview** on the Record tab shares that same attribute-driven disabled treatment
 *     and no longer reacts to hover while the attestation is unticked.
 *
 * This spec reads computed pseudo-element styles, computed `box-shadow` colours and layout boxes
 * from a real Chromium page served by the Workers preview, so a mocked runtime cannot satisfy it.
 * It self-skips outside the Workers-runtime config (`playwright.interviews.config.ts`,
 * E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run against a non-localhost external
 * preview because `runSqlite` opens the repo-root `.wrangler/state` D1 that only a localhost
 * preview shares (the `interview-tools-notice.runtime.spec.ts` precedent).
 *
 * Pre-change discriminator on main@0d063e911 (each leg must fail there):
 * (a) `#artefact-file` carries no `file:` classes, so the selector button computes Chromium's UA
 *     `buttonface` (`rgb(239, 239, 239)` under Desktop Chrome) instead of the secondary
 *     `rgb(19, 31, 66)` fill, and its UA height is under 44 px.
 * (b) the notice's `shadow-rim` resolves its colour through `colors.rim` (`--rim`,
 *     `rgb(79, 195, 247)`), not `--rim-soft` (`rgb(41, 182, 246)`).
 * (c) the disabled danger button carries `opacity-50`, so computed opacity is `0.5` (not `1`) and
 *     its own background still equals the enabled danger background `rgb(244, 67, 54)`.
 * (d) `Record interview` passes no `disabled` option, and on main the disabled treatment is only
 *     emitted from that option, so the button takes the enabled primary `--rim` fill
 *     (`rgb(79, 195, 247)`) despite its `disabled` attribute. That background differs from the
 *     disabled Revoke gate's danger `rgb(244, 67, 54)` fill, and `hover:bg-rim-deep` still fires so
 *     the background changes to `rgb(2, 136, 209)` on hover. After the fix both buttons take the
 *     attribute-driven `disabled:bg-surface-deep` fill and hover changes nothing.
 *
 * Fixture: run id `uin2669`; `seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" })`
 * creates the admin/super_admin/respondent accounts and one open invited A4 cohort whose gate is
 * confirmed, so both the respondent notice and the super_admin's Revoke gate render.
 * `cleanupInterviewRun(ids)` runs in `finally`. Only synthetic `e2e.invalid` rows are touched.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-ui-nits.runtime.spec.ts --reporter=list
 */
import { test, expect, type Locator } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import { startInterview } from "./support/respond-steps";
import { openConsoleTab, UI_WAIT_MS } from "./support/setup-steps";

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

const RUN_ID = "uin2669";
const UPLOAD_HEADING = "Files (optional)";
const SECONDARY_LABEL = "Prefer not to say";
const INVITATION_SENTENCE = "You have an interview invitation from eBatt Limited.";
/** WCAG 2.2 AA normal-text minimum. */
const IMIN = 4.5;
/** SPEC §7.2: every control and button is >= 44 px tall. */
const MIN_HEIGHT_PX = 44;
/** Chromium's Desktop Chrome UA `buttonface`. */
const UA_BUTTONFACE = "rgb(239, 239, 239)";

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
}

/** Reads the computed colour and background chain, then the layout height. */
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
    return { color: view.getComputedStyle(element).color, backgrounds };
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

/**
 * The selector button's used height. Chromium's `getComputedStyle(..., "::file-selector-button")`
 * usually reports `height: 44px`; when it reports `auto` the height is derived from the pseudo's
 * own padding, border and line-height (Tailwind preflight's 1.5 × 16 px when `normal`).
 */
function selectorHeight(style: {
  height: string; lineHeight: string; fontSize: string;
  paddingTop: string; paddingBottom: string; borderTopWidth: string; borderBottomWidth: string;
}): number {
  const height = Number.parseFloat(style.height);
  if (Number.isFinite(height) && height > 0) return height;
  const line = Number.parseFloat(style.lineHeight);
  const lineHeight = Number.isFinite(line) ? line : Number.parseFloat(style.fontSize) * 1.5;
  return Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
    + Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth)
    + lineHeight;
}

test("[2669] the interview upload button, the /tools notice glow and the disabled Revoke gate render on a Workers preview",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    /** The disabled Revoke gate's composited fill, read in (c) and compared in (d). */
    let disabledGateBackground: Rgba | null = null;
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);

      await test.step("(a) the file selector button matches the kit secondary button", async () => {
        await startInterview(page, true);
        await expect(page.getByRole("heading", { name: UPLOAD_HEADING }))
          .toBeVisible({ timeout: UI_WAIT_MS });
        const fileInput = page.locator("#artefact-file");
        await expect(fileInput).toBeVisible();

        const selector = await fileInput.evaluate((element) => {
          const view = element.ownerDocument.defaultView;
          if (!view) throw new Error("file input has no window");
          const style = view.getComputedStyle(element, "::file-selector-button");
          return {
            backgroundColor: style.backgroundColor,
            height: style.height,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
            paddingTop: style.paddingTop,
            paddingBottom: style.paddingBottom,
            borderTopWidth: style.borderTopWidth,
            borderBottomWidth: style.borderBottomWidth,
          };
        });
        const secondary = page.getByRole("button", { name: SECONDARY_LABEL, exact: true });
        const secondaryBackground = await secondary.evaluate((element) =>
          element.ownerDocument.defaultView?.getComputedStyle(element).backgroundColor ?? "");

        expect(selector.backgroundColor, "selector vs secondary background")
          .toBe(secondaryBackground);
        expect(selector.backgroundColor, "selector is not the UA buttonface")
          .not.toBe(UA_BUTTONFACE);
        expect(selector.fontSize, "selector font size").toBe("16px");
        expect(selectorHeight(selector), "selector height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      });

      await test.step("(b) the invitation notice glows in --rim-soft", async () => {
        await page.goto(`${baseURL}/tools?welcome=true`);
        const notice = page.locator("section[data-waiting-prompt]");
        await expect(notice).toHaveCount(1, { timeout: UI_WAIT_MS });
        await expect(notice).toBeVisible();
        await expect(notice.getByText(INVITATION_SENTENCE)).toBeVisible();

        const read = await notice.evaluate((element) => {
          const view = element.ownerDocument.defaultView;
          if (!view) throw new Error("notice has no window");
          const probe = element.ownerDocument.createElement("div");
          element.ownerDocument.body.appendChild(probe);
          probe.style.color = "var(--rim-soft)";
          const soft = view.getComputedStyle(probe).color;
          probe.style.color = "var(--rim)";
          const rim = view.getComputedStyle(probe).color;
          probe.remove();
          return { boxShadow: view.getComputedStyle(element).boxShadow, soft, rim };
        });

        const colours = [...read.boxShadow.matchAll(/rgba?\([^)]*\)/g)]
          .map((match) => parseColor(match[0]))
          .filter((colour) => colour[3] > 0);
        expect(colours.length, `box-shadow has a colour: ${read.boxShadow}`).toBeGreaterThan(0);
        const glow = colours[colours.length - 1];
        expect(glow, "glow is --rim-soft").toEqual(parseColor(read.soft));
        expect(glow, "glow is not --rim").not.toEqual(parseColor(read.rim));
      });

      await test.step("(c) the disabled Revoke gate is legible and differs from the enabled danger button", async () => {
        await context.addCookies([sessionCookie(ids.superAdmin.sessionId, baseURL)]);
        await page.goto(`${baseURL}/admin-interviews?tab=cohort-setup`);
        await page.getByRole("combobox", { name: "Pick a cohort" }).selectOption(ids.cohortId);
        await expect(page.getByRole("heading", { name: `Cohort: ${ids.cohortName}`, exact: true }))
          .toBeVisible({ timeout: UI_WAIT_MS });
        await expect(page.getByText("Reading the launch gate…"))
          .toHaveCount(0, { timeout: UI_WAIT_MS });

        const revoke = page.getByRole("button", { name: "Revoke gate", exact: true });
        await expect(revoke).toBeDisabled();
        const disabled = await measure(revoke);
        const disabledBackground = backgroundOf(disabled);
        disabledGateBackground = disabledBackground;
        const opacity = await revoke.evaluate((element) =>
          element.ownerDocument.defaultView?.getComputedStyle(element).opacity ?? "");
        expect(opacity, "disabled opacity").toBe("1");
        expect(contrastRatio(parseColor(disabled.color), disabledBackground), "disabled label contrast")
          .toBeGreaterThanOrEqual(IMIN);

        await page.getByRole("button", { name: "Close cohort", exact: true })
          .click({ timeout: UI_WAIT_MS });
        const enabledDanger = page.getByRole("button", { name: "Yes, close it", exact: true });
        await expect(enabledDanger).toBeVisible({ timeout: UI_WAIT_MS });
        const enabledBackground = backgroundOf(await measure(enabledDanger));
        expect(disabledBackground, "disabled background vs enabled danger")
          .not.toEqual(enabledBackground);
        await page.getByRole("button", { name: "Keep it open", exact: true })
          .click({ timeout: UI_WAIT_MS });
      });

      await test.step("(d) the disabled Record interview button shares the disabled treatment and ignores hover", async () => {
        if (disabledGateBackground === null) {
          throw new Error("(c) did not measure the disabled Revoke gate background");
        }
        // The cohort selected in (c) stays selected: a tab change is client state plus a URL replace.
        await openConsoleTab(page, "Record an interview");
        const live = page.getByRole("region", { name: "Record an interview", exact: true });
        const record = live.getByRole("button", { name: "Record interview", exact: true });
        await expect(record).toBeVisible({ timeout: UI_WAIT_MS });
        await expect(live.getByLabel(/consent@/)).not.toBeChecked({ timeout: UI_WAIT_MS });
        await expect(record).toBeDisabled();

        const before = await measure(record);
        const recordBackground = backgroundOf(before);
        expect(recordBackground, "disabled Record interview background vs disabled Revoke gate")
          .toEqual(disabledGateBackground);
        const opacity = await record.evaluate((element) =>
          element.ownerDocument.defaultView?.getComputedStyle(element).opacity ?? "");
        expect(opacity, "disabled opacity").toBe("1");
        expect(contrastRatio(parseColor(before.color), recordBackground), "disabled label contrast")
          .toBeGreaterThanOrEqual(IMIN);

        await record.hover();
        const hovered = await measure(record);
        expect(backgroundOf(hovered), "background unchanged after hover").toEqual(recordBackground);
      });
    } finally {
      cleanupInterviewRun(ids);
    }
  });
