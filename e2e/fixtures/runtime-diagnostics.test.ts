/**
 * EBATT-354 Sprint 1 — unit tests for the pure runtime-diagnostics core.
 *
 * Runs under vitest (node): `vitest.config.ts` declares no `include`, so this
 * `.test.ts` is collected; neither Playwright config matches `.test.ts`, so there
 * is no double-run. Only the pure module is imported — `runtime-diagnostics.fixture.ts`
 * value-imports `@playwright/test` and is exercised by the runtime probes, not here.
 *
 * Cases 1-8 are spec §5's `verdictFor()` table. Cases 9-11 exercise the WRITE PATH
 * against the real filesystem (Sprint 1's runtime acceptance RA-1): the write path
 * is what would otherwise fail silently in CI and yield an empty artifact.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  verdictFor,
  writeDiagnostics,
  sanitizeReportFilename,
  shouldRecordResponse,
  DIAGNOSTICS_DIR,
  MAX_EVENTS_PER_REPORT,
  TRUNCATION_MARKER,
  type DiagnosticEvent,
  type DiagnosticReport,
} from "./runtime-diagnostics";

/** Build a report around the given events; specFile/testTitle are irrelevant to `verdictFor`. */
function reportOf(
  events: DiagnosticEvent[],
  testTitle = "t",
): DiagnosticReport {
  return { specFile: "e2e/example.runtime.spec.ts", testTitle, events };
}

function responseEvent(
  status: number,
  detail: string,
  atMs = 0,
): DiagnosticEvent {
  return { atMs, kind: "response", label: "GET", detail, status };
}

describe("verdictFor", () => {
  it("returns compute-non-2xx for a 401 on /api/v1/calculate/ieee485", () => {
    const report = reportOf([
      responseEvent(401, "http://localhost:8788/api/v1/calculate/ieee485"),
    ]);
    expect(verdictFor(report)).toBe("compute-non-2xx");
  });

  it("returns compute-non-2xx for a 403 on /api/v1/calculate/h2-venting", () => {
    const report = reportOf([
      responseEvent(403, "http://localhost:8788/api/v1/calculate/h2-venting"),
    ]);
    expect(verdictFor(report)).toBe("compute-non-2xx");
  });

  it("returns compute-non-2xx for a 503 on /api/v1/dc-systems/recommend", () => {
    const report = reportOf([
      responseEvent(503, "http://localhost:8788/api/v1/dc-systems/recommend"),
    ]);
    expect(verdictFor(report)).toBe("compute-non-2xx");
  });

  it("returns page-error when only a pageerror was captured", () => {
    const report = reportOf([
      {
        atMs: 12,
        kind: "pageerror",
        label: "pageerror",
        detail: "TypeError: undefined is not a function",
        status: null,
      },
    ]);
    expect(verdictFor(report)).toBe("page-error");
  });

  it("prefers compute-non-2xx over a page error (first-match-wins ordering)", () => {
    const report = reportOf([
      {
        atMs: 5,
        kind: "pageerror",
        label: "pageerror",
        detail: "TypeError: undefined is not a function",
        status: null,
      },
      responseEvent(401, "http://localhost:8788/api/v1/calculate/ieee485", 9),
    ]);
    expect(verdictFor(report)).toBe("compute-non-2xx");
  });

  it("returns console-error for a console error with no page error", () => {
    const report = reportOf([
      {
        atMs: 3,
        kind: "console",
        label: "error",
        detail: "Failed to load resource",
        status: null,
      },
    ]);
    expect(verdictFor(report)).toBe("console-error");
  });

  it("returns no-signal for an empty report", () => {
    expect(verdictFor(reportOf([]))).toBe("no-signal");
  });

  it("returns no-signal for a 200 compute plus an unrelated 404 (URL filter is not over-broad)", () => {
    const report = reportOf([
      responseEvent(200, "http://localhost:8788/api/v1/calculate/ieee485"),
      responseEvent(404, "http://localhost:8788/favicon.ico", 4),
    ]);
    expect(verdictFor(report)).toBe("no-signal");
  });
});

describe("shouldRecordResponse", () => {
  it("keeps every non-2xx and every /api/ response, drops 2xx static assets", () => {
    // 2xx /api/ — required by §8.A A1 and by Sprint 2's stub-fulfilled case.
    expect(
      shouldRecordResponse("http://x/api/v1/calculate/ieee485", 200),
    ).toBe(true);
    expect(
      shouldRecordResponse("http://x/api/v1/dc-systems/recommend", 200),
    ).toBe(true);
    // non-2xx of any kind.
    expect(shouldRecordResponse("http://x/favicon.ico", 404)).toBe(true);
    expect(shouldRecordResponse("http://x/api/auth/check", 403)).toBe(true);
    // 2xx static assets would crowd out the later compute POST under the cap.
    expect(shouldRecordResponse("http://x/_next/static/chunk.js", 200)).toBe(
      false,
    );
  });
});

describe("writeDiagnostics (real filesystem — RA-1)", () => {
  let sandbox: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    sandbox = mkdtempSync(join(tmpdir(), "ebatt354-"));
    process.chdir(sandbox);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(sandbox, { recursive: true, force: true });
  });

  it("creates the diagnostics directory when absent and writes a round-trippable report", () => {
    const report = reportOf(
      [responseEvent(401, "http://localhost:8788/api/v1/calculate/ieee485")],
      "[RA-1] captures the compute leg",
    );

    writeDiagnostics(report);

    const written = readdirSync(join(sandbox, DIAGNOSTICS_DIR));
    expect(written).toHaveLength(1);
    const parsed: DiagnosticReport = JSON.parse(
      readFileSync(join(sandbox, DIAGNOSTICS_DIR, written[0]), "utf-8"),
    );
    expect(parsed).toEqual(report);
  });

  it("does not collide [§8.A #3] with [§8.A#3] and keeps testTitle byte-verbatim", () => {
    const spaced = "[§8.A #3] x";
    const unspaced = "[§8.A#3] x";
    expect(sanitizeReportFilename(spaced)).not.toBe(
      sanitizeReportFilename(unspaced),
    );

    writeDiagnostics(reportOf([], spaced));
    writeDiagnostics(reportOf([], unspaced));

    const written = readdirSync(join(sandbox, DIAGNOSTICS_DIR));
    expect(written).toHaveLength(2);
    const titles = written
      .map(
        (f) =>
          (
            JSON.parse(
              readFileSync(join(sandbox, DIAGNOSTICS_DIR, f), "utf-8"),
            ) as DiagnosticReport
          ).testTitle,
      )
      .sort();
    expect(titles).toEqual([unspaced, spaced].sort());
  });

  it("truncates an oversized report and records a visible truncation marker", () => {
    const overflow = MAX_EVENTS_PER_REPORT + 25;
    const events = Array.from({ length: overflow }, (_, i) =>
      responseEvent(200, `http://localhost:8788/asset-${i}.js`, i),
    );

    writeDiagnostics(reportOf(events, "oversized"));

    const written = readdirSync(join(sandbox, DIAGNOSTICS_DIR));
    const parsed: DiagnosticReport = JSON.parse(
      readFileSync(join(sandbox, DIAGNOSTICS_DIR, written[0]), "utf-8"),
    );
    expect(parsed.events).toHaveLength(MAX_EVENTS_PER_REPORT);
    const marker = parsed.events[parsed.events.length - 1];
    expect(marker.detail).toContain(TRUNCATION_MARKER);
    expect(marker.detail).toContain(`dropped 26 of ${overflow} events`);
    // The marker must not itself flip the verdict to console-error.
    expect(verdictFor(parsed)).toBe("no-signal");
  });
});
