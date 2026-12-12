/**
 * EBATT-379 Sprint 1 — unit proof for the DC BOM render discriminator.
 *
 * `classifyBomRenderState` is the component of this spec that can be proven
 * correct without a browser, and it is the component whose output later selects a
 * corrective `src/` edit. A classifier that over-claims would buy a wrong change
 * to product code, so every branch — including the `"indeterminate"` STOP — is
 * pinned here.
 *
 * Cases 1-9 are spec §5 Sprint 1 test cases 1-9. Nothing in this file establishes
 * a cause for `[S6-2]`; it proves the reading is faithful, not that any candidate
 * break holds.
 *
 * `readBomRenderState` (Sprint 2) takes a Playwright `Page` and is therefore NOT
 * covered here — it needs a real browser and is first exercised in CI; its
 * never-throw property is proven indirectly, through `safeRead` below and through
 * the source-text guards in `dc-bom-render-instrumentation-guard.test.ts`.
 *
 * Sprint 3 adds cases U1-U8 for `buildDcOptimizeExchange`, the pure half of the
 * optimize-exchange capture. That half carries the sprint's single highest-risk
 * detail — the `apiSuccess` response envelope — and is the one part of the
 * capture that can be proven without a browser at all.
 */
import { describe, expect, it } from "vitest";

import {
  DC_BOM_RENDER_MARKER,
  UNOBSERVED_DC_OPTIMIZE_EXCHANGE,
  buildDcOptimizeExchange,
  classifyBomRenderState,
  formatBomRenderMarker,
  safeRead,
  type DcBomRenderState,
  type DcBomRenderVerdict,
} from "../../../e2e/fixtures/dc-bom-render-state";

/**
 * The byte-exact string `dcInfeasibilityMessage` renders for the 12956 slot in
 * the studio's default room (`dc-mode.ts:75-86`, spec §2.5): U+00D7 multiplication
 * sign, U+2014 em dash. Reproduced verbatim because its spaces are exactly what
 * the marker formatter has to survive.
 */
const INFEASIBILITY_TEXT =
  "DC enclosure slot 1.80 × 0.60 m does not fit a 5 × 4 m room — increase the room size.";

/**
 * A plausible reading of the FAILING `[S6-2]`: the DC summary rendered (proven by
 * `ebatt-306-dc-send.runtime.spec.ts:209-211`), no infeasibility error shown, the
 * optimize exchange readable, and the `DC system` cell absent. Individual cases
 * override only the field under test.
 *
 * The room is the studio form's `INITIAL_FORM` 5×4×3 (`DesignFormPanel.tsx:78-80`),
 * NOT assertion C's 10×8×3 probe room — spec §2.5. This is fixture data chosen to
 * exercise the classifier; it is not a measurement of what `[S6-2]` actually sends.
 */
function base(): DcBomRenderState {
  return {
    exchange: {
      requestRoom: { length: 5, width: 4, height: 3 },
      requestSlot: { widthM: 1.8, depthM: 0.6, count: 2 },
      status: 200,
      candidateCount: 1,
      bestPositionCount: 2,
    },
    infeasibilityText: null,
    dcSummaryPresent: true,
    fixturesModeActive: false,
    bomWrapperPresent: true,
    bomTablePresent: true,
    dcSystemCellPresent: false,
    summaryStripText: "Enclosures\n2",
  };
}

describe("classifyBomRenderState", () => {
  // Case 1
  it("returns cell-present, outranking every other signal, when the DC system cell is in the DOM", () => {
    // The cell is checked FIRST: if it is present the run did not fail for a
    // render reason, so naming any break below would be a fabrication. Every
    // other field here is set to a failing value to prove the precedence.
    const state: DcBomRenderState = {
      exchange: {
        requestRoom: null,
        requestSlot: null,
        status: -1,
        candidateCount: 0,
        bestPositionCount: -1,
      },
      infeasibilityText: INFEASIBILITY_TEXT,
      dcSummaryPresent: false,
      fixturesModeActive: true,
      bomWrapperPresent: false,
      bomTablePresent: false,
      dcSystemCellPresent: true,
      summaryStripText: null,
    };
    expect(classifyBomRenderState(state)).toBe("cell-present");
  });

  // Case 2 — break 1 (useLayoutGeneration.ts:478-481)
  it("returns no-commit-empty-candidates when the error is shown and the engine placed nothing", () => {
    const state = {
      ...base(),
      infeasibilityText: INFEASIBILITY_TEXT,
      exchange: { ...base().exchange, candidateCount: 0, bestPositionCount: -1 },
    };
    expect(classifyBomRenderState(state)).toBe("no-commit-empty-candidates");
  });

  // Case 3 — break 2 (useLayoutGeneration.ts:501-504)
  it("returns no-commit-short-placement when the error is shown and candidates exist", () => {
    // Breaks 1 and 2 render ONE identical string; only the captured exchange
    // separates them, which is the whole reason the exchange is captured.
    const state = {
      ...base(),
      infeasibilityText: INFEASIBILITY_TEXT,
      exchange: { ...base().exchange, candidateCount: 3, bestPositionCount: 1 },
    };
    expect(classifyBomRenderState(state)).toBe("no-commit-short-placement");
  });

  // Case 4 — the anti-confabulation STOP
  it("returns indeterminate when the error is shown but the exchange is unreadable", () => {
    // candidateCount === -1 means the response could not be read, NOT that it was
    // empty. Guessing between breaks 1 and 2 here would authorise an `src/` edit
    // on an unmeasured inference.
    const state = {
      ...base(),
      infeasibilityText: INFEASIBILITY_TEXT,
      exchange: { ...base().exchange, candidateCount: -1, bestPositionCount: -1 },
    };
    expect(classifyBomRenderState(state)).toBe("indeterminate");
  });

  // Case 5 — breaks 3/4 (RoomLayout3DClient.tsx:957)
  it("returns wrapper-absent when no error is shown and the outputs wrapper never mounted", () => {
    // Breaks 3 and 4 share this verdict deliberately: the sub-split lives in the
    // marker's dcSummary=/fixturesMode= fields, not in the verdict.
    for (const dcSummaryPresent of [true, false]) {
      const state = { ...base(), bomWrapperPresent: false, dcSummaryPresent };
      expect(classifyBomRenderState(state)).toBe("wrapper-absent");
    }
  });

  // Case 6 — break 5 (bom-generator.ts:56-65 → BomPanel.tsx:57)
  it("returns table-absent-empty-line-items when the wrapper mounted but the table did not", () => {
    const state = { ...base(), bomWrapperPresent: true, bomTablePresent: false };
    expect(classifyBomRenderState(state)).toBe("table-absent-empty-line-items");
  });

  // Case 7 — break 6 (bom-generator.ts:71-72)
  it("returns table-present-no-dc-row when the table rendered without a dc-system row", () => {
    const state = { ...base(), bomWrapperPresent: true, bomTablePresent: true };
    expect(classifyBomRenderState(state)).toBe("table-present-no-dc-row");
    expect(state.dcSystemCellPresent).toBe(false);
  });
});

describe("formatBomRenderMarker", () => {
  /** Spec §5 Sprint 1 case 8 — the keys a later sprint greps for. */
  const MANDATORY_KEYS = [
    "verdict=",
    "candidates=",
    "bestPositions=",
    "room=",
    "wrapper=",
    "table=",
    "dcSummary=",
  ];

  /**
   * The full emitted field ORDER, pinned. Field order is the contract a later
   * sprint's guard test and its committed measurement document both quote
   * (`dc-bom-render-state.ts:183-185`), so fixing it in the formatter is not
   * enough: `toContain` is order-insensitive, so a reorder — or a dropped
   * `fixturesMode=`/`dcCell=`, which select the arm — would otherwise stay green
   * until the CI run that quotes the line is already spent. The two free-text
   * fields are `.*` because their JSON-quoted values legitimately contain spaces.
   */
  const MARKER_FIELD_ORDER =
    /^\[DC_BOM_RENDER\] spec=\S+ verdict=\S+ status=\S+ room=\S+ slot=\S+ candidates=\S+ bestPositions=\S+ dcSummary=\S+ fixturesMode=\S+ wrapper=\S+ table=\S+ dcCell=\S+ infeasibility=.* summaryStrip=.*$/;

  // Case 8
  it("emits one greppable line that starts with the marker and carries every mandatory key", () => {
    const state = base();
    const line = formatBomRenderMarker(
      "ebatt-306-dc-send.runtime.spec.ts",
      state,
      classifyBomRenderState(state),
    );

    expect(line.startsWith(DC_BOM_RENDER_MARKER)).toBe(true);
    expect(line).not.toContain("\n");
    for (const key of MANDATORY_KEYS) {
      expect(line).toContain(key);
    }
    expect(line).toMatch(MARKER_FIELD_ORDER);
    expect(line).toContain("verdict=table-present-no-dc-row");
    expect(line).toContain("room=5x4x3");
    expect(line).toContain("candidates=1");
    expect(line).toContain("bestPositions=2");
  });

  // Case 8 (sub-case) — without this the "exactly one line" claim is vacuous.
  it("stays one line when the free-text DOM fields carry real newlines and spaces", () => {
    // Both fields come from Playwright innerText(), which returns \n between
    // block children, and the infeasibility string is a full sentence.
    const state: DcBomRenderState = {
      ...base(),
      infeasibilityText: INFEASIBILITY_TEXT,
      summaryStripText: "Enclosures\n2",
    };
    const line = formatBomRenderMarker("a spec\nwith a newline", state, "indeterminate");

    expect(line.split("\n")).toHaveLength(1);
    // Order still holds with a space-bearing sentence and an escaped newline in
    // the free-text fields — the case where a field boundary would actually slip.
    expect(line).toMatch(MARKER_FIELD_ORDER);
    expect(line).toContain("\\n"); // escaped, not literal
    // The sentence survives verbatim inside its quoted field, so the record is
    // still self-describing rather than truncated.
    expect(line).toContain(JSON.stringify(INFEASIBILITY_TEXT));
    for (const key of MANDATORY_KEYS) {
      expect(line).toContain(key);
    }
  });

  it("renders the null sentinels as null rather than dropping the fields", () => {
    const state: DcBomRenderState = {
      ...base(),
      exchange: {
        requestRoom: null,
        requestSlot: null,
        status: -1,
        candidateCount: -1,
        bestPositionCount: -1,
      },
      summaryStripText: null,
    };
    const line = formatBomRenderMarker("spec.ts", state, "indeterminate");

    expect(line).toContain("room=null");
    expect(line).toContain("slot=null");
    expect(line).toContain("status=-1");
    expect(line).toContain("candidates=-1");
    expect(line).toContain("summaryStrip=null");
  });
});

// Case 9 — totality.
describe("classifyBomRenderState totality", () => {
  const VERDICTS: readonly DcBomRenderVerdict[] = [
    "no-commit-empty-candidates",
    "no-commit-short-placement",
    "wrapper-absent",
    "table-absent-empty-line-items",
    "table-present-no-dc-row",
    "cell-present",
    "indeterminate",
  ];

  it("returns a declared verdict without throwing for every combination, from a frozen plain object", () => {
    // Frozen inputs prove the classifier mutates nothing; a plain object with no
    // `page` proves it touches no DOM and needs no browser.
    for (const dcSystemCellPresent of [true, false]) {
      for (const infeasibilityText of [null, INFEASIBILITY_TEXT]) {
        for (const candidateCount of [-1, 0, 3]) {
          for (const bomWrapperPresent of [true, false]) {
            for (const bomTablePresent of [true, false]) {
              for (const dcSummaryPresent of [true, false]) {
                const state = Object.freeze({
                  ...base(),
                  exchange: Object.freeze({ ...base().exchange, candidateCount }),
                  infeasibilityText,
                  dcSystemCellPresent,
                  bomWrapperPresent,
                  bomTablePresent,
                  dcSummaryPresent,
                }) as DcBomRenderState;

                const verdict = classifyBomRenderState(state);
                expect(VERDICTS).toContain(verdict);
                expect(formatBomRenderMarker("spec.ts", state, verdict)).not.toContain("\n");
              }
            }
          }
        }
      }
    }
  });
});

/**
 * Sprint 2 cases S2-1..3 — the never-throw contract of `safeRead`.
 *
 * `readBomRenderState` itself takes a Playwright `Page` and is not vitest-drivable,
 * so its own first exercise is in CI. But the property the whole diagnostic rests
 * on is `safeRead`'s, and that IS provable here: a later sprint calls
 * `readBomRenderState` from inside a `catch` that must rethrow the ORIGINAL
 * deadline error, so a diagnostic read which propagated its own rejection would
 * replace the evidence with an artefact of the instrument.
 *
 * Proving the swallow by unit test rather than by source-text grep is the reason
 * `safeRead` is exported at all — the same trade `dcsc-gate-state.ts:92` makes,
 * and these three cases mirror `dcsc-gate-state.test.ts:111-127`.
 */
describe("safeRead", () => {
  it("resolves to the read's value when the read succeeds", async () => {
    await expect(safeRead(async () => true, false)).resolves.toBe(true);
  });

  it("resolves to the fallback, and does not reject, when the read rejects", async () => {
    const rejecting = async (): Promise<boolean> => {
      throw new Error("locator.count: Target page, context or browser has been closed");
    };

    await expect(safeRead(rejecting, false)).resolves.toBe(false);
  });

  it("preserves a null fallback, so a nullable field is not coerced", async () => {
    // infeasibilityText and summaryStripText are `string | null`. A fallback that
    // came back as "" instead of null would be read by the marker — and by
    // classifyBomRenderState's `infeasibilityText !== null` branch — as a present
    // error string, turning an unreadable page into a fabricated break 1/2.
    const rejecting = async (): Promise<string | null> => {
      throw new Error("locator.innerText: Timeout 2000ms exceeded.");
    };

    await expect(safeRead<string | null>(rejecting, null)).resolves.toBeNull();
  });
});

/**
 * Sprint 3 cases U1-U8 — `buildDcOptimizeExchange`, the pure half of the capture.
 * The Playwright half needs a `Page` and is first exercised in CI, but everything
 * vitest could catch lives here: the response envelope, and the `0`-versus-`-1`
 * sentinel split that separates break 1's positive finding from the STOP.
 *
 * Nothing here establishes a cause for `[S6-2]`. The bodies below are shape
 * fixtures, not measurements of what the browser sends.
 */
describe("buildDcOptimizeExchange", () => {
  /**
   * The body shape `buildOptimizeBody` posts (`sector-wiring.ts:58-69` over
   * `dc-mode.ts:54-69`), all linear dims in METRES.
   */
  const REQUEST_BODY = JSON.stringify({
    room: { length: 5, width: 4, height: 3 },
    batteryWidth: 1.8,
    batteryDepth: 0.6,
    batteryHeight: 2.1,
    batteryCount: 2,
    systemVoltage: 108,
    weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
  });

  /** A placement — only its presence in the arrays is read, never its content. */
  const POSITION = { x: 0, z: 0, rotationDeg: 0 };

  /** The `apiSuccess` envelope (`src/lib/api/response.ts:32-56`). */
  function enveloped(candidates: unknown[], bestPositions: unknown[] | null): unknown {
    return {
      success: true,
      result: {
        candidates,
        roomAnalysis: {},
        bestCandidate: bestPositions === null ? null : { positions: bestPositions },
      },
      metadata: {},
    };
  }

  // U1
  it("reads both halves of a well-formed 12956-shaped exchange", () => {
    const exchange = buildDcOptimizeExchange(
      REQUEST_BODY,
      200,
      enveloped([{}, {}], [POSITION, POSITION]),
    );

    expect(exchange.requestRoom).toEqual({ length: 5, width: 4, height: 3 });
    expect(exchange.requestSlot).toEqual({ widthM: 1.8, depthM: 0.6, count: 2 });
    expect(exchange.status).toBe(200);
    expect(exchange.candidateCount).toBe(2);
    expect(exchange.bestPositionCount).toBe(2);
  });

  // U2 — the envelope pin. This is the case that protects the CI run.
  it("requires the apiSuccess envelope and fails to the STOP sentinel without it", () => {
    // `candidates` and `bestCandidate` are NOT top level: the route wraps its
    // payload with apiSuccess and the client reads `data.result`
    // (useLayoutGeneration.ts:462-469). Reading the bare form would report `-1`
    // on every run, classify every reading "indeterminate", and waste the CI run
    // this whole sprint exists to produce — silently, since the shape is only
    // ever seen in a browser.
    const bare = { success: true, candidates: [{}, {}], bestCandidate: { positions: [POSITION] } };
    const exchange = buildDcOptimizeExchange(REQUEST_BODY, 200, bare);

    expect(exchange.candidateCount).toBe(-1);
    expect(exchange.bestPositionCount).toBe(-1);
    // Not 0: an unreadable envelope must never be reported as "the engine placed
    // nothing", which is break 1's positive finding.
    expect(exchange.candidateCount).not.toBe(0);
    // The request half is independent and still reads.
    expect(exchange.requestRoom).toEqual({ length: 5, width: 4, height: 3 });
  });

  // U3 — break 1's positive finding, and the sentinel that must NOT collapse.
  it("reports an empty candidates array as 0, distinct from the -1 STOP", () => {
    const exchange = buildDcOptimizeExchange(REQUEST_BODY, 200, enveloped([], null));

    expect(exchange.candidateCount).toBe(0);
    expect(exchange.bestPositionCount).toBe(-1);
    // And the classifier reads it as break 1 rather than as the STOP.
    expect(
      classifyBomRenderState({ ...base(), exchange, infeasibilityText: INFEASIBILITY_TEXT }),
    ).toBe("no-commit-empty-candidates");
  });

  // U4
  it("counts candidates while bestCandidate is null", () => {
    const exchange = buildDcOptimizeExchange(REQUEST_BODY, 200, enveloped([{}, {}, {}], null));

    expect(exchange.candidateCount).toBe(3);
    expect(exchange.bestPositionCount).toBe(-1);
  });

  // U5
  it("keeps the response half when the request body is absent or unparseable", () => {
    for (const requestBody of ["{not json", null]) {
      const exchange = buildDcOptimizeExchange(requestBody, 200, enveloped([{}], [POSITION]));

      expect(exchange.requestRoom).toBeNull();
      expect(exchange.requestSlot).toBeNull();
      expect(exchange.status).toBe(200);
      expect(exchange.candidateCount).toBe(1);
      expect(exchange.bestPositionCount).toBe(1);
    }
  });

  // U6 — the resp.json() failure path: the wrangler-route 403 serves HTML.
  it("keeps the status and the request half when the response body is unreadable", () => {
    const exchange = buildDcOptimizeExchange(REQUEST_BODY, 403, undefined);

    expect(exchange.status).toBe(403);
    expect(exchange.candidateCount).toBe(-1);
    expect(exchange.bestPositionCount).toBe(-1);
    expect(exchange.requestRoom).toEqual({ length: 5, width: 4, height: 3 });
    expect(exchange.requestSlot).toEqual({ widthM: 1.8, depthM: 0.6, count: 2 });
  });

  // U7
  it("rejects a partial or non-numeric room rather than emitting NaN or a string", () => {
    // A coerced "5" or a NaN would print into the marker line as if it had been
    // measured, and the marker is what a later sprint reads to select an arm.
    const exchange = buildDcOptimizeExchange(
      JSON.stringify({ room: { length: "5", width: 4 }, batteryWidth: 1.8, batteryDepth: 0.6 }),
      200,
      enveloped([{}], null),
    );

    expect(exchange.requestRoom).toBeNull();
    // batteryCount is missing, so the slot is absent for the same reason.
    expect(exchange.requestSlot).toBeNull();
    expect(JSON.stringify(exchange)).not.toContain("NaN");
  });

  // U8 — totality, and the unobserved record.
  it("returns the unobserved record for a wholly unobserved exchange, and never throws", () => {
    expect(buildDcOptimizeExchange(null, -1, undefined)).toEqual(UNOBSERVED_DC_OPTIMIZE_EXCHANGE);

    // Every shape U1-U7 exercises, plus the hostile ones that have no case of
    // their own: the call is total, so a malformed body can never replace the
    // original deadline error the caller is about to re-throw.
    const bodies: unknown[] = [
      undefined,
      null,
      "not an object",
      42,
      [],
      { result: null },
      { result: { candidates: "two", bestCandidate: { positions: 3 } } },
      { result: { bestCandidate: { positions: [] } } },
      enveloped([], null),
    ];
    for (const requestBody of [null, "", "{not json", "[]", REQUEST_BODY]) {
      for (const responseBody of bodies) {
        expect(() => buildDcOptimizeExchange(requestBody, 200, responseBody)).not.toThrow();
      }
    }

    // `positions: []` is a real reading of zero, not the unreadable sentinel.
    expect(
      buildDcOptimizeExchange(null, 200, { result: { bestCandidate: { positions: [] } } })
        .bestPositionCount,
    ).toBe(0);
  });
});
