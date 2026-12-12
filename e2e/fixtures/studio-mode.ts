/**
 * EBATT-628 (UNIFIED): the one place a probe, e2e spec, capture leg or unit test reaches a Design Studio mode
 * control. Callers name a mode; this module owns how the DOM offers it, so the Sprint 5 sidebar swap edits no
 * caller. Three shapes: a button (clicked; the mode row until Sprint 5), a checkbox (checked; the Equipment toggle)
 * and an <option> (selected in its <select>; the Battery enclosure). No runtime imports: the Playwright types are
 * type-only and the RTL `fireEvent` is passed in, so tsx probes, Playwright and vitest all import this file.
 */
import type { Locator, Page } from "@playwright/test";

export type StudioMode = "cabinet" | "rack" | "dc" | "equipment";

export const STUDIO_MODE_TESTIDS: Readonly<Record<StudioMode, string>> = {
  cabinet: "studio-layout-cabinet",
  rack: "studio-layout-rack",
  dc: "studio-layout-dc",
  equipment: "studio-equipment-toggle",
};

/** The SSR-HTML marker of `mode`'s control: present iff the control rendered (RA-599d/e, RA-605f, RA-628a). */
export const studioModeMarker = (mode: StudioMode): string => `data-testid="${STUDIO_MODE_TESTIDS[mode]}"`;

/** `mode`'s control as a user sees it: the element, or the <select> that offers it as an option. */
export function studioModeControl(page: Page, mode: StudioMode): Locator {
  const id = STUDIO_MODE_TESTIDS[mode];
  return page.locator(`[data-testid="${id}"]:not(option), select:has(> option[data-testid="${id}"])`);
}

/** Puts the studio in `mode` from any mode. Leaving equipment unticks a checkbox toggle first (no-op for a button). */
export async function chooseStudioMode(page: Page, mode: StudioMode): Promise<void> {
  const shape = (l: Locator): Promise<string> =>
    l.evaluate((n) => (n instanceof HTMLInputElement ? n.type : n.tagName.toLowerCase()));
  const toggle = page.getByTestId(STUDIO_MODE_TESTIDS.equipment);
  if (mode !== "equipment" && (await toggle.count()) === 1 && (await shape(toggle)) === "checkbox") {
    await toggle.uncheck();
  }
  const el = page.getByTestId(STUDIO_MODE_TESTIDS[mode]);
  const s = await shape(el);
  if (s === "option") await studioModeControl(page, mode).selectOption(mode);
  else if (s === "checkbox") await el.check();
  else await el.click();
}

/** The two RTL queries used here (the render() result satisfies it). */
export interface StudioView {
  getByTestId(id: string): HTMLElement;
  queryByTestId(id: string): HTMLElement | null;
}
/** The two fireEvent members used here, passed in so this file never imports @testing-library at runtime. */
export interface StudioFire {
  click(el: Element): unknown;
  change(el: Element, init: { target: { value: string } }): unknown;
}

export const studioModeControlIn = (view: StudioView, mode: StudioMode): HTMLElement | null =>
  view.queryByTestId(STUDIO_MODE_TESTIDS[mode]);

export function chooseStudioModeIn(view: StudioView, mode: StudioMode, fire: StudioFire): void {
  const toggle = view.queryByTestId(STUDIO_MODE_TESTIDS.equipment);
  if (mode !== "equipment" && toggle instanceof HTMLInputElement && toggle.type === "checkbox" && toggle.checked) {
    fire.click(toggle);
  }
  const el = view.getByTestId(STUDIO_MODE_TESTIDS[mode]);
  const select = el instanceof HTMLOptionElement ? el.closest("select") : null;
  if (select) fire.change(select, { target: { value: el.getAttribute("value") ?? mode } });
  else if (el instanceof HTMLInputElement && el.type === "checkbox") { if (!el.checked) fire.click(el); }
  else fire.click(el);
}
