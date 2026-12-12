/**
 * EBATT-829 §8.A (final sprint) — the console's cohort, invitation and gate controls are readable,
 * 44 px tall and 16 px on a real Workers preview. Consumes EBATT-827's `control-classes` helpers:
 * the add-invitations submit and the channel-role select must take `fieldClassName`/`buttonClassName`
 * token values, not the `interview-surface` fallback's.
 *
 * This spec reads computed styles and layout boxes from a real Chromium page served by the Workers
 * preview, so a mocked runtime cannot satisfy it. It self-skips outside the Workers-runtime config
 * (`playwright.interviews.config.ts`, E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run
 * against a non-localhost external preview because `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares.
 *
 * The own-background assertion is the red→green discriminator for both buttons (SPEC §2.2): before
 * this item the buttons either take the layer's `--surface` or no token background; after,
 * `buttonClassName` gives `bg-rim`, which also opts them out of the layer. The channel-role select
 * assertions are the regression guard for `fieldClassName` plus the pre-existing layer together.
 * `Create cohort` was restyled in Sprint 1; a failure there is reported, not weakened.
 *
 * Nothing is submitted: the Name field and the textarea are filled only so the submit buttons are
 * enabled; no click lands on a submit. Fixtures: run id `uim829` via `interviewRunIds`;
 * `seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" })`; `cleanupInterviewRun(ids)`
 * runs in `finally` and deletes by exact id only, children first, never `LIKE`.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-console-style-a.runtime.spec.ts --reporter=list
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
/** The minimum target height EBATT-827 SPEC §2.5 sets on text-like controls and buttons. */
const MIN_HEIGHT_PX = 44;
/** 1rem with no root override (EBATT-827 SPEC §2.5 / EBATT-827 plan V7). */
const INPUT_FONT_SIZE = "16px";
const RUN_ID = "uim829";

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

test("[829] the console's invitation controls are readable, 44 px tall and 16 px on a Workers preview",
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

      await test.step("the New cohort primary button", async () => {
        const createForm = page.getByRole("form", { name: "New cohort" });
        await createForm.getByLabel("Name").fill("RA style probe");
        const create = createForm.getByRole("button", { name: "Create cohort", exact: true });
        await expect(create).toBeEnabled();
        const createM = await measure(create);
        expectOwnBackground("Create cohort", createM, rim);
        expectReadable("Create cohort", createM);
        expect(createM.height, "Create cohort height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
      });

      await test.step("the Add invitations form and its channel-role select", async () => {
        await openCohortInConsole(page, ids.cohortName);
        if (await page.getByRole("tablist").count() > 0) {
          await page.getByRole("tab", { name: "Invitations", exact: true }).click();
        }

        const addForm = page.getByRole("form", { name: "Add invitations" });
        await expect(addForm).toBeVisible({ timeout: UI_WAIT_MS });

        await addForm.locator("textarea").fill("ra@e2e.invalid");
        const add = addForm.getByRole("button", { name: "Add invitations", exact: true });
        await expect(add).toBeEnabled();
        const addM = await measure(add);
        expectOwnBackground("Add invitations", addM, rim);
        expectReadable("Add invitations", addM);
        expect(addM.height, "Add invitations height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);

        const roleSelect = addForm.getByLabel("Channel role for every line");
        const roleM = await measure(roleSelect);
        expectReadable("Channel role", roleM);
        expect(roleM.height, "Channel role height").toBeGreaterThanOrEqual(MIN_HEIGHT_PX);
        expect(roleM.fontSize, "Channel role font-size").toBe(INPUT_FONT_SIZE);
      });
    } finally {
      cleanupInterviewRun(ids);
    }
  });
