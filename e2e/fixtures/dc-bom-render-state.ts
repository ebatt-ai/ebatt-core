/**
 * EBATT-379 Sprint 1 — the DC Bill-of-Materials render discriminator.
 *
 * `[S6-2]` (`e2e/ebatt-306-dc-send.runtime.spec.ts:197`) burns its full 30 000 ms
 * budget waiting for a `DC system` table cell that never renders. **Six candidate
 * breaks are alive across four sites and every one of them produces that identical
 * observable** (spec §2.4):
 *
 *   1. `optimResult.candidates.length === 0`            `useLayoutGeneration.ts:478-481`
 *   2. `chosenCandidate.positions.length < enclosures`  `useLayoutGeneration.ts:501-504`
 *   3. `outputsScene` never set — wrapper never mounts  `RoomLayout3DClient.tsx:957`
 *   4. `mode !== "design"` at assert time — same gate   `RoomLayout3DClient.tsx:957`
 *   5. `scene.cabinets` empty → `lineItems: []`         `bom-generator.ts:56-65`
 *   6. `scene.dcSystem` unpopulated → cabinet path      `bom-generator.ts:71-72`
 *
 * The timeout message names the symptom but not which break holds. This module
 * reads a snapshot of the observables and names it, so that a later sprint's
 * corrective edit is selected by a measurement rather than by a guess (spec §5, §7).
 *
 * Three properties this file is built around, each true of the code as written:
 *
 * 1. `classifyBomRenderState` is pure — it takes a plain object, touches no DOM,
 *    and is therefore unit-provable without a browser
 *    (`src/__tests__/e2e/dc-bom-render-state.test.ts`).
 * 2. The only `@playwright/test` import is `import type`, which erases at runtime.
 *    A VALUE import of `@playwright/test` breaks vitest collection ("Playwright
 *    Test did not expect test() to be called here" — documented at
 *    `runtime-diagnostics.ts:12-18`); the safe precedent this follows is
 *    `dcsc-gate-state.ts:41` / `auth-redirect.ts:19`.
 * 3. The classifier is total and `formatBomRenderMarker` is pure, so neither
 *    throws. A later sprint calls the reader from inside a `catch` that must
 *    rethrow the ORIGINAL deadline error; a diagnostic that threw here would
 *    destroy the very evidence this module exists to capture
 *    (`dcsc-gate-state.ts:33-38` contract).
 *
 * NOTHING in this module establishes a cause for `[S6-2]`. It enumerates the
 * candidates and provides the reading; `"indeterminate"` is a STOP that gets
 * reported, never a fallback guess (`dcsc-gate-state.ts:38-42`, spec Appendix A #1).
 */

// Declared in Sprint 1, USED as of Sprint 2 by `readBomRenderState` (spec §4.1,
// §4.2). Sprint 1's unused-vars lint suppression above this line is now DELETED,
// exactly as its own comment instructed: the import is used, so the suppression
// is obsolete, and leaving it would re-hide a genuinely unused import a later
// editor introduces. Pinned by S2-4 in
// `src/__tests__/e2e/dc-bom-render-instrumentation-guard.test.ts`. That guard
// matches the DIRECTIVE form at the start of a comment line, so this sentence
// deliberately describes the suppression rather than quoting it.
import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe under vitest (node)

/**
 * What the browser actually sent to `POST /api/v1/spatial/optimize`, and what
 * came back. Captured by the spec's response listener, NOT read from the DOM —
 * §2.5: the studio's form room (`INITIAL_FORM` 5×4×3, `DesignFormPanel.tsx:78-80`)
 * is not assertion C's probe room (10×8×3, `verify-dc-send-runtime.ts:78`), so
 * the request body is itself evidence.
 *
 * The sentinels are load-bearing: `null` for a room/slot that was never observed,
 * `-1` for a numeric that was observed but unreadable. Neither may be collapsed
 * to `0` — `candidateCount: 0` is a positive finding (break 1) and `-1` is a STOP.
 */
export interface DcOptimizeExchange {
  /** null when no optimize POST was observed at all. */
  requestRoom: { length: number; width: number; height: number } | null;
  /** The conservative slot the client derived (`dc-mode.ts:62-64`). */
  requestSlot: { widthM: number; depthM: number; count: number } | null;
  /** HTTP status; -1 when no response was observed. */
  status: number;
  /** `result.candidates.length`; -1 when unreadable. */
  candidateCount: number;
  /** `result.bestCandidate.positions.length`; -1 when bestCandidate is null/unreadable. */
  bestPositionCount: number;
}

/** DOM observables at assert time. Every field is safe-read; no field throws. */
export interface DcBomRenderState {
  exchange: DcOptimizeExchange;
  /**
   * The exact `dcInfeasibilityMessage` string (`dc-mode.ts:75-86`), verbatim,
   * when present in the DOM; null otherwise. Breaks 1 and 2 share this one
   * rendered string and are separated ONLY by the captured exchange.
   */
  infeasibilityText: string | null;
  /**
   * The DC summary block (`DesignFormPanel.tsx:639`) — a proxy for
   * `form.designMode === "dc" && dcSend != null`, and therefore for the arrival
   * effect at `RoomLayout3DClient.tsx:155-163` having run.
   */
  dcSummaryPresent: boolean;
  /** The fixtures/design toggle state — candidate 4's observable (§2.4). */
  fixturesModeActive: boolean;
  /**
   * `data-testid="bom-outputs"` — the `RoomLayout3DClient.tsx:958` wrapper.
   * Present ⟺ (`mode === "design" && outputsScene`). The attribute is added in
   * Sprint 2; it is the sole observable separating breaks 3/4 from break 5.
   */
  bomWrapperPresent: boolean;
  /**
   * The "Bill of Materials" `h3` (`BomPanel.tsx:62`) — present ⟺ `BomPanel` did
   * NOT take its lineItems-empty early return at `BomPanel.tsx:57`.
   */
  bomTablePresent: boolean;
  /**
   * `getByRole("cell", { name: "DC system", exact: true })` — the assertion under
   * study, re-read so the record is self-describing.
   */
  dcSystemCellPresent: boolean;
  /**
   * Verbatim text of the first summary strip cell (`BomPanel.tsx:110-111`):
   * "Enclosures" | "Racks" | "Cabinets" + count; null when absent.
   */
  summaryStripText: string | null;
}

/** Which break holds. Total over `DcBomRenderState`; never throws. */
export type DcBomRenderVerdict =
  /** candidates: [] — the engine placed nothing. Break 1 (`useLayoutGeneration.ts:478`). */
  | "no-commit-empty-candidates"
  /** candidates non-empty but fewer positions than enclosures. Break 2 (`:501`). */
  | "no-commit-short-placement"
  /** committed, but the wrapper gate is closed. Breaks 3/4 (`RoomLayout3DClient.tsx:957`). */
  | "wrapper-absent"
  /** wrapper present, table absent — lineItems empty. Break 5 (`bom-generator.ts:56-65`). */
  | "table-absent-empty-line-items"
  /** table present, no dc-system row — the cabinet path ran. Break 6 (`:71-72`). */
  | "table-present-no-dc-row"
  /** the cell IS present — `[S6-2]` is not failing for a render reason here. */
  | "cell-present"
  /** none of the above matched. REPORT, NEVER GUESS (`dcsc-gate-state.ts:38-42`). */
  | "indeterminate";

/**
 * Names which of the six candidate breaks holds, from an observed snapshot.
 * Pure — no browser, no DOM, no I/O.
 *
 * **The order below is the contract, not an implementation detail.** It is
 * reproduced verbatim from spec §5 Sprint 1 and must not be "improved":
 * every reordering changes which break a given reading names, and the reading is
 * what authorises a later sprint's `src/` edit.
 */
export function classifyBomRenderState(state: DcBomRenderState): DcBomRenderVerdict {
  // The cell is checked FIRST: if it is present the run did not fail for a
  // render reason and every downstream branch would be a fabrication.
  if (state.dcSystemCellPresent) return "cell-present";

  // Breaks 1 and 2 short-circuit the render path entirely (§2.2 steps 2, 4).
  // They share one rendered string (dc-mode.ts:75-86) and are separated ONLY
  // by the captured response — which is why the exchange is captured at all.
  if (state.infeasibilityText !== null) {
    if (state.exchange.candidateCount === 0) return "no-commit-empty-candidates";
    if (state.exchange.candidateCount > 0) return "no-commit-short-placement";
    return "indeterminate"; // error shown, exchange unreadable — do not guess
  }

  if (!state.bomWrapperPresent) return "wrapper-absent"; // breaks 3/4
  if (!state.bomTablePresent) return "table-absent-empty-line-items"; // break 5
  return "table-present-no-dc-row"; // break 6
}

/** Grep anchor, mirroring `DEADLINE_MARKER` (`deadline-probe.ts:51`). */
export const DC_BOM_RENDER_MARKER = "[DC_BOM_RENDER]";

/**
 * Collapses every whitespace run to a single `_`.
 *
 * Applied to the caller-supplied `spec` label so the one-line property of
 * `formatBomRenderMarker` is TOTAL rather than conditional on the caller. The
 * two free-text DOM fields are handled by `JSON.stringify` instead, which also
 * preserves their exact content.
 */
function oneToken(value: string): string {
  return value.replace(/\s+/g, "_");
}

/**
 * Renders a room/slot triple compactly and space-free, e.g. `10x8x3`.
 * `null` (nothing observed) renders as the literal `null`.
 */
function triple(a: number, b: number, c: number): string {
  return `${a}x${b}x${c}`;
}

/**
 * One single-line, greppable record. **Field order is part of the contract** —
 * a later sprint's guard test and its committed measurement document both quote
 * this exact line, so reordering or renaming a key invalidates them.
 *
 * `infeasibilityText` and `summaryStripText` are emitted via `JSON.stringify`,
 * not bare. Both originate from Playwright `innerText()`, which returns `\n`
 * between block children, and the infeasibility string is a full sentence
 * containing spaces (`dc-mode.ts:75-86`). Emitted bare into a space-separated
 * `key=value` line they would break both the single-line requirement and the
 * field boundaries that make the line greppable. `JSON.stringify` quotes them,
 * escapes the newline to a literal `\n`, and yields `null` for null — all three
 * at once. This is the one part of the format with no line-for-line precedent:
 * `formatDeadlineMarker` (`deadline-probe.ts:143-149`) emits only numbers and
 * enum strings and never has to escape free DOM text.
 */
export function formatBomRenderMarker(
  spec: string,
  state: DcBomRenderState,
  verdict: DcBomRenderVerdict,
): string {
  const { exchange: x } = state;
  const room = x.requestRoom === null ? "null" : triple(x.requestRoom.length, x.requestRoom.width, x.requestRoom.height);
  const slot =
    x.requestSlot === null ? "null" : triple(x.requestSlot.widthM, x.requestSlot.depthM, x.requestSlot.count);

  return (
    `${DC_BOM_RENDER_MARKER} spec=${oneToken(spec)} ` +
    `verdict=${verdict} ` +
    `status=${x.status} ` +
    `room=${room} ` +
    `slot=${slot} ` +
    `candidates=${x.candidateCount} ` +
    `bestPositions=${x.bestPositionCount} ` +
    `dcSummary=${state.dcSummaryPresent} ` +
    `fixturesMode=${state.fixturesModeActive} ` +
    `wrapper=${state.bomWrapperPresent} ` +
    `table=${state.bomTablePresent} ` +
    `dcCell=${state.dcSystemCellPresent} ` +
    `infeasibility=${JSON.stringify(state.infeasibilityText)} ` +
    `summaryStrip=${JSON.stringify(state.summaryStripText)}`
  );
}

/* ------------------------------------------------------------------------- *
 * Sprint 2 — the page reader.                                                *
 * ------------------------------------------------------------------------- */

/**
 * Bounded so a failure-path read cannot extend the timeout it is diagnosing
 * (`dcsc-gate-state.ts:80` precedent).
 *
 * The reader runs only AFTER `deadline.measure` has already thrown, i.e. strictly
 * outside the 30 000 ms window under study, so it cannot dilate the measurement
 * (spec §7.2). This bound protects the surrounding per-test timeout instead.
 *
 * Passed only to reads that auto-wait (`innerText`). `locator.count()` resolves
 * immediately against the current DOM and accepts no `timeout` option — do not
 * invent one for it.
 */
const READ_TIMEOUT_MS = 2_000;

/**
 * The DC summary probe string.
 *
 * **This is the row-12956 payload's `genericSystemId`**, which ties this reader
 * to `[S6-2]`'s fixture rather than to the DC surface in general. Within this
 * spec the coupling is sound: `ebatt-306-dc-send.runtime.spec.ts:209` asserts the
 * same literal and passes today, so a `false` reading here is real evidence that
 * the arrival effect did not run (`RoomLayout3DClient.tsx:155-163`) and not an
 * artefact of the probe. **Any reuse against a different payload must parameterise
 * it.** It is deliberately NOT parameterised now — spec §4.2 pins the
 * two-argument signature of `readBomRenderState`.
 */
export const DC_SUMMARY_PROBE_TEXT = "GEN-108V-750AH";

/**
 * The byte-exact shape of `dcInfeasibilityMessage` (`dc-mode.ts:75-86`): U+2014 em
 * dash, trailing full stop. Anchored so a longer sentence merely containing it
 * does not match.
 *
 * Hoisted to module scope rather than inlined, and this placement is load-bearing
 * for the guard: S2-5 walks the body of `readBomRenderState` counting parentheses
 * to prove every `page.` read sits inside a `safeRead(` argument, and a regex
 * literal containing parens inside that body would unbalance the walk.
 */
const DC_INFEASIBILITY_PATTERN =
  /^DC enclosure slot .* does not fit a .* room — increase the room size\.$/;

/**
 * The BOM summary strip (`BomPanel.tsx:108-112`): two sibling `<span>`s on
 * separate JSX lines inside one `<div>`, so the DOM text is `Enclosures2` with no
 * separator — which is why the shipped assertion at
 * `ebatt-306-dc-send.runtime.spec.ts:232` reads `/^Enclosures2$/`. Generalised to
 * `Racks`/`Cabinets` because a `Cabinets` reading would itself be evidence for
 * break 6 (the cabinet path ran instead of the DC path).
 *
 * The `^…$` anchors are what resolve the inner `BomPanel.tsx:109` `<div>` rather
 * than its ancestors, whose text is strictly longer. Hoisted for the same
 * paren-balance reason as `DC_INFEASIBILITY_PATTERN`.
 *
 * **This is the one locator in the set not verified against a real rendered DOM.**
 * It is diagnostic-only — no branch of `classifyBomRenderState` reads
 * `summaryStripText` — and it degrades to `null` via `safeRead`. Its first real
 * observation is the marker line a later sprint emits.
 */
const SUMMARY_STRIP_PATTERN = /^(Enclosures|Racks|Cabinets)\d+$/;

/**
 * Runs `read`, returning `fallback` if it rejects.
 *
 * The swallow IS the contract, not an oversight: a deliberate, documented
 * exception to the no-bare-catch quality gate. A later sprint calls
 * `readBomRenderState` from inside a `catch` that must rethrow the ORIGINAL
 * deadline error (`dcsc-gate-state.ts:33-38`); a diagnostic DOM read that threw
 * would replace that error and destroy the evidence this module exists to
 * capture. Exported so the never-throw property is unit-provable without a
 * browser — the same reason `dcsc-gate-state.ts:92` exports its copy.
 *
 * **Why this is a copy and not an import from `dcsc-gate-state.ts`.** Reuse was
 * considered and rejected: these are two independent diagnostics for two
 * unrelated specs, whose only shared surface would be this six-line helper.
 * Importing it would couple their failure modes — an edit made for one spec's
 * probe could silently change the other's — for no gain in behaviour. If a
 * reviewer prefers the import, it is a two-line change, but a later sprint's
 * source-text guard then has to pin the imported name rather than this
 * definition.
 */
export async function safeRead<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    // Intentional: see the doc comment above. A failed diagnostic read must
    // degrade to its fallback, never mask the original deadline error.
    return fallback;
  }
}

/**
 * Reads the DOM observables `classifyBomRenderState` consumes.
 *
 * **Performs NO work outside per-field `safeRead` calls, and therefore does not
 * throw** (spec §4.2). Every `page.` reference in this body — including locator
 * construction — is lexically inside a `safeRead(` argument, so a closed, crashed
 * or navigating page yields a conservative record rather than an exception. That
 * property is pinned by S2-5 in
 * `src/__tests__/e2e/dc-bom-render-instrumentation-guard.test.ts`.
 *
 * No `page.evaluate` appears here and none may be added: spec §7.2 forbids it in
 * this instrument's path, after EBATT-375 Sprint 4's `09d5a5b7` revert showed two
 * `evaluate` round-trips injecting ~1.2 s into a 150 ms window and flipping a row
 * green — an instrument that changed the result it measured.
 *
 * `exchange` is passed in rather than read from the DOM because the request body
 * is itself evidence: §2.5 establishes that the studio's form room (`INITIAL_FORM`
 * 5×4×3) is not the browser-free gate's probe room (10×8×3), so what the browser
 * actually sent cannot be inferred from the page.
 *
 * This function reads observables. **It establishes no cause for `[S6-2]`.**
 */
export async function readBomRenderState(
  page: Page,
  exchange: DcOptimizeExchange,
): Promise<DcBomRenderState> {
  return {
    exchange,
    infeasibilityText: await safeRead<string | null>(async () => {
      const locator = page.getByText(DC_INFEASIBILITY_PATTERN);
      return (await locator.count()) > 0
        ? (await locator.first().innerText({ timeout: READ_TIMEOUT_MS })).trim()
        : null;
    }, null),
    dcSummaryPresent: await safeRead(
      async () => (await page.getByText(DC_SUMMARY_PROBE_TEXT).count()) > 0,
      false,
    ),
    fixturesModeActive: await safeRead(
      async () => (await page.locator("#fixture-select").count()) > 0,
      false,
    ),
    bomWrapperPresent: await safeRead(
      async () => (await page.getByTestId("bom-outputs").count()) > 0,
      false,
    ),
    bomTablePresent: await safeRead(
      async () => (await page.getByText("Bill of Materials", { exact: true }).count()) > 0,
      false,
    ),
    dcSystemCellPresent: await safeRead(
      async () => (await page.getByRole("cell", { name: "DC system", exact: true }).count()) > 0,
      false,
    ),
    summaryStripText: await safeRead<string | null>(async () => {
      const locator = page.locator("div", { hasText: SUMMARY_STRIP_PATTERN });
      return (await locator.count()) > 0
        ? (await locator.first().innerText({ timeout: READ_TIMEOUT_MS })).trim()
        : null;
    }, null),
  };
}

/* ------------------------------------------------------------------------- *
 * Sprint 3 — the passive optimize-exchange capture.                          *
 * ------------------------------------------------------------------------- */

/** Narrowing helpers that keep the parser total over JSON of unknown shape. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Nothing observed at all: no optimize response reached the capture inside its
 * budget, or the wait itself failed.
 *
 * Every numeric is the `-1` STOP sentinel, never `0`. The two must not be
 * collapsed: `candidateCount: 0` is break 1's POSITIVE finding
 * (`useLayoutGeneration.ts:478-481` — the engine placed nothing), while `-1`
 * means the reading failed and the verdict is `"indeterminate"`. Frozen, so the
 * shared instance cannot be mutated by a consumer holding it.
 */
export const UNOBSERVED_DC_OPTIMIZE_EXCHANGE: DcOptimizeExchange = Object.freeze({
  requestRoom: null,
  requestSlot: null,
  status: -1,
  candidateCount: -1,
  bestPositionCount: -1,
});

/**
 * Folds one captured request body, status and response body into a
 * `DcOptimizeExchange`.
 *
 * **PURE and TOTAL** — no `Page`, no I/O, no throw for any input, including a
 * malformed request body and a response body of any shape. That is what makes the
 * riskiest part of this instrument unit-provable without a browser
 * (`src/__tests__/e2e/dc-bom-render-state.test.ts`, cases U1-U8).
 *
 * **The response envelope is the highest-risk detail in the whole sprint.**
 * `candidates` and `bestCandidate` are NOT top level: the route wraps its payload
 * with `apiSuccess` (`src/lib/api/response.ts:32-56`) and the client reads
 * `data.result` (`useLayoutGeneration.ts:462-469`), so the shape is
 * `{ success, result: { candidates, roomAnalysis, bestCandidate } }`. Reading
 * `body.candidates` instead would yield `-1` on every run, turn every verdict
 * `"indeterminate"`, and waste the CI run this sprint exists to produce. U1 pins
 * the envelope form and U2 pins the bare form failing to `-1` rather than to `0`.
 *
 * The request half is evidence in its own right (§2.5: the studio's form room is
 * not the browser-free gate's probe room), and its keys are `buildOptimizeBody`'s
 * (`sector-wiring.ts:58-69`), all metres.
 *
 * **It establishes no cause for `[S6-2]`.** It reports what was sent and received.
 */
export function buildDcOptimizeExchange(
  requestBody: string | null,
  status: number,
  responseBody: unknown,
): DcOptimizeExchange {
  const exchange: DcOptimizeExchange = { ...UNOBSERVED_DC_OPTIMIZE_EXCHANGE, status };

  let sent: unknown = null;
  try {
    sent = requestBody === null ? null : JSON.parse(requestBody);
  } catch {
    // Intentional, and the same contract as `safeRead` above: an unparseable
    // request body leaves the request half at its `null` sentinel and must not
    // cost the response half, which is read below regardless.
    sent = null;
  }

  if (isRecord(sent)) {
    const room = isRecord(sent.room) ? sent.room : null;
    const length = finiteNumber(room?.length);
    const width = finiteNumber(room?.width);
    const height = finiteNumber(room?.height);
    // All three or none: a partial room would render as `NaN` in the marker and
    // read as a measurement rather than as an absent observation.
    if (length !== null && width !== null && height !== null) {
      exchange.requestRoom = { length, width, height };
    }

    const widthM = finiteNumber(sent.batteryWidth);
    const depthM = finiteNumber(sent.batteryDepth);
    const count = finiteNumber(sent.batteryCount);
    if (widthM !== null && depthM !== null && count !== null) {
      exchange.requestSlot = { widthM, depthM, count };
    }
  }

  const result = isRecord(responseBody) && isRecord(responseBody.result) ? responseBody.result : null;
  const candidates = result === null ? null : result.candidates;
  if (Array.isArray(candidates)) exchange.candidateCount = candidates.length;

  const best = result !== null && isRecord(result.bestCandidate) ? result.bestCandidate : null;
  const positions = best === null ? null : best.positions;
  if (Array.isArray(positions)) exchange.bestPositionCount = positions.length;

  return exchange;
}

/**
 * Registers a ONE-SHOT passive response wait, and resolves to the fully
 * materialised exchange. The caller registers it BEFORE clicking and awaits it
 * after — exactly the shape `waitForPost` already uses, so the instrument's
 * timing footprint is near-identical to the shipped check's.
 *
 * **Capture, never intercept.** No `page.route`, no request modification, no
 * `page.evaluate`, no added wait — spec §7.2's hard contract after EBATT-375
 * Sprint 4's `09d5a5b7` revert. Pinned by S3-8 in
 * `src/__tests__/e2e/dc-bom-render-instrumentation-guard.test.ts`.
 *
 * **Why one-shot rather than a `page.on("response")` accumulator.** An accumulator
 * resets its fields synchronously but fills the response half behind
 * `await response.json()`, so two matched optimize POSTs interleave and produce a
 * record pairing one exchange's request with another's response — the field that
 * splits break 1 from break 2. A one-shot wait resolving to an immutable record
 * cannot express that state. Accepted consequence, stated so a later sprint does
 * not over-read the marker: **only the FIRST matching optimize POST is captured**,
 * which is precisely the semantics of the shipped non-2xx skip check it replaces.
 *
 * **Never throws or rejects**: a timeout, a malformed URL, an unreadable request
 * body or a non-JSON response degrades to `UNOBSERVED_DC_OPTIMIZE_EXCHANGE` or to
 * a partially populated record.
 */
export function captureDcOptimizeExchange(
  page: Page,
  pathname: string,
  timeoutMs: number,
): Promise<DcOptimizeExchange> {
  return page
    .waitForResponse(
      // The predicate is byte-identical to `waitForPost`'s, so the capture
      // matches exactly what the shipped skip check matched.
      (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === pathname,
      { timeout: timeoutMs },
    )
    .then(async (resp) => {
      // `postData()` is synchronous, so it cannot go through `safeRead`; this is
      // the module's one local guard, and it exists for the same reason — a
      // request whose body was not retained must degrade, never throw.
      let requestBody: string | null = null;
      try {
        requestBody = resp.request().postData();
      } catch {
        requestBody = null;
      }

      return buildDcOptimizeExchange(
        requestBody,
        resp.status(),
        // Read through the exported `safeRead` rather than a second swallow
        // helper: a non-JSON body — the wrangler-route 403 HTML,
        // No-Smoke/iwo-dbos-stack#46 — still leaves the status and the request
        // half behind as evidence.
        await safeRead<unknown>(async () => resp.json(), undefined),
      );
    })
    .catch(() => UNOBSERVED_DC_OPTIMIZE_EXCHANGE);
}
