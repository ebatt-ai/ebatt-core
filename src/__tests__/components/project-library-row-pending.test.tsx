// @vitest-environment jsdom
/**
 * EBATT-498 Sprint 3 — project-library row click acknowledgement.
 *
 * Covers SPEC §5 Sprint 3 T1–T6 against BOTH row variants (T5 is expressed as
 * the `describe.each` below rather than as a seventh case).
 *
 * TWO LIMITS OF THIS SUITE, STATED SO THEY ARE NOT OVER-READ:
 *
 * 1. T4 proves the `e.button !== 0` guard — NOT browser middle-click behaviour.
 *    Real browsers dispatch `auxclick`, not `click`, for button 1, so this
 *    handler is never reached there at all. `fireEvent.click(el, { button: 1 })`
 *    synthesises a `click` carrying `button: 1`, which no browser does. The
 *    guard is correct and defensive; this is a unit test of the guard.
 *
 * 2. T2 proves that OUR handler calls `preventDefault()`. Because this file
 *    mocks `next/link`, it does NOT prove that the real Next `<Link>` honours
 *    `defaultPrevented` and skips its navigation. That link in the chain is
 *    covered ONLY by the Builder's source verification of
 *    `next/dist/client/app-dir/link.js:301-313` (plan §29.1) — it has NO
 *    runtime evidence. RA-3b in
 *    `e2e/ebatt-498-project-create-escapable.runtime.spec.ts` was intended to
 *    supply it and was downgraded to an observation under the plan's fallback
 *    F5: a control build with the absorb removed produced the same request
 *    counts, because Next de-duplicates a second push against the in-flight
 *    navigation. That spec's header records the measurement.
 *
 * The `next/link` mock below spreads ALL props through on purpose. The
 * three-prop mock used by `cosmic-project-library-row.test.tsx` drops `onClick`,
 * `aria-disabled` and `tabIndex`, which would render an anchor with no handler
 * and make every assertion here describe a component that was never wired.
 *
 * EBATT-534 Sprint 1 adds T7–T10 (second `describe.each`): the pending state
 * ends after PENDING_RESET_MS and on a back/forward-cache `pageshow`. LIMIT:
 * T8/T9 dispatch a synthetic `Event` with `persisted` defined on it — NOT a
 * real bfcache restore. The real restore is covered only by the browser run of
 * the #1141 J6 spec (`e2e/zero-reentry/j6-library-open.acceptance.spec.ts`) and
 * the manual checklist.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, createEvent, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

import CosmicProjectLibraryRow from "@/components/project-library/CosmicProjectLibraryRow";
import LegacyProjectLibraryRow from "@/components/project-library/LegacyProjectLibraryRow";
import { PENDING_RESET_MS } from "@/components/project-library/useRowNavigationPending";
import type { ProjectContextSummary } from "@/lib/project-context/types";

const baseRow: ProjectContextSummary = {
  id: "prj_pending_1",
  name: "Pending Project",
  projectCode: "PND-001",
  application: "telecom",
  projectType: "battery",
  stage: 4,
  updatedAt: "2026-05-10T00:00:00.000Z",
  archivedAt: null,
};

/** U+2026 HORIZONTAL ELLIPSIS — the same bytes appear in both row components. */
const PENDING_LABEL = "Opening…";
const IDLE_LABEL = "Open";

const noop = (): void => {};
const noopWith = (_: string): void => {};

function renderCosmic(): void {
  render(
    <ul>
      <CosmicProjectLibraryRow
        row={baseRow}
        isActive={false}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />
    </ul>,
  );
}

function renderLegacy(): void {
  render(
    <ul>
      <LegacyProjectLibraryRow
        row={baseRow}
        renaming={false}
        onStartRename={noop}
        onSubmitRename={noopWith}
        onCancelRename={noop}
        onArchive={noop}
        onRestore={noop}
      />
    </ul>,
  );
}

/** The row's name link, which is what a user clicks to open the project. */
function nameLink(): HTMLElement {
  return screen.getByRole("link", { name: baseRow.name });
}

function row(): HTMLElement {
  return screen.getByTestId("project-library-row");
}

/**
 * Dispatch a click we can inspect afterwards. `cancelable: true` is mandatory —
 * on a non-cancelable event `preventDefault()` is a no-op and `defaultPrevented`
 * stays false, which would read as a broken absorb when the code is correct.
 */
function dispatchClick(
  el: HTMLElement,
  init: Partial<MouseEventInit> = {},
): Event {
  const evt = createEvent.click(el, {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  fireEvent(el, evt);
  return evt;
}

afterEach(() => {
  cleanup();
});

describe.each([
  ["CosmicProjectLibraryRow", renderCosmic],
  ["ProjectLibraryRow", renderLegacy],
])("%s — EBATT-498 row click acknowledgement", (_name, renderRow) => {
  it("T1: a primary click marks the row busy and swaps the Open label", () => {
    renderRow();

    expect(row()).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("link", { name: IDLE_LABEL })).toBeInTheDocument();

    fireEvent.click(nameLink());

    expect(row()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("link", { name: PENDING_LABEL })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: IDLE_LABEL })).not.toBeInTheDocument();
  });

  it("T2: a second primary click is absorbed — our handler calls preventDefault", () => {
    renderRow();

    const first = dispatchClick(nameLink());
    expect(first.defaultPrevented).toBe(false);

    const second = dispatchClick(nameLink());
    expect(second.defaultPrevented).toBe(true);
  });

  it("T3: a modified (meta) click leaves the row idle and is not absorbed", () => {
    renderRow();

    const evt = dispatchClick(nameLink(), { metaKey: true });

    expect(evt.defaultPrevented).toBe(false);
    expect(row()).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("link", { name: IDLE_LABEL })).toBeInTheDocument();
  });

  it("T4: a non-primary (button 1) click leaves the row idle and is not absorbed", () => {
    renderRow();

    const evt = dispatchClick(nameLink(), { button: 1 });

    expect(evt.defaultPrevented).toBe(false);
    expect(row()).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("link", { name: IDLE_LABEL })).toBeInTheDocument();
  });

  it("T6: both links still point at the project route before and after going pending", () => {
    renderRow();

    const href = `/projects/${baseRow.id}`;
    expect(nameLink()).toHaveAttribute("href", href);
    expect(screen.getByRole("link", { name: IDLE_LABEL })).toHaveAttribute("href", href);

    fireEvent.click(nameLink());

    expect(nameLink()).toHaveAttribute("href", href);
    expect(screen.getByRole("link", { name: PENDING_LABEL })).toHaveAttribute("href", href);
  });
});

/** jsdom-independent pageshow: only `persisted` is read by the hook. */
function pageShow(persisted: boolean): Event {
  const evt = new Event("pageshow");
  Object.defineProperty(evt, "persisted", { value: persisted });
  return evt;
}

describe.each([
  ["CosmicProjectLibraryRow", renderCosmic],
  ["ProjectLibraryRow", renderLegacy],
])("%s — EBATT-534 the pending state always ends", (_name, renderRow) => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("T7: busy until PENDING_RESET_MS, then idle, and the next click is not absorbed", () => {
    renderRow();
    fireEvent.click(nameLink());
    act(() => {
      vi.advanceTimersByTime(PENDING_RESET_MS - 1);
    });
    expect(row()).toHaveAttribute("aria-busy", "true");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(row()).not.toHaveAttribute("aria-busy");
    expect(screen.getByRole("link", { name: IDLE_LABEL })).toBeInTheDocument();

    const retry = dispatchClick(nameLink());
    expect(retry.defaultPrevented).toBe(false);
    expect(row()).toHaveAttribute("aria-busy", "true");
  });

  it("T8: a pageshow restored from the back/forward cache clears pending at once", () => {
    renderRow();
    fireEvent.click(nameLink());
    act(() => {
      window.dispatchEvent(pageShow(true));
    });
    expect(row()).not.toHaveAttribute("aria-busy");
  });

  it("T9: an ordinary (non-persisted) pageshow leaves a pending row pending", () => {
    renderRow();
    fireEvent.click(nameLink());
    act(() => {
      window.dispatchEvent(pageShow(false));
    });
    expect(row()).toHaveAttribute("aria-busy", "true");
  });

  it("T10: unmounting a pending row leaves no timer behind", () => {
    renderRow();
    fireEvent.click(nameLink());
    // The click also queues one zero-delay React scheduler task; drain it so
    // the only timer left is the PENDING_RESET_MS one.
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(vi.getTimerCount()).toBe(1);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
