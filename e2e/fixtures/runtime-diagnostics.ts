/**
 * EBATT-354 Sprint 1 — runtime diagnostics: the pure, browser-free half.
 *
 * The runtime-acceptance harness currently cannot answer "why did the affordance
 * not appear". `playwright.preview.config.ts:45,50` sets `retries: 0` with
 * `trace: "on-first-retry"`, so no trace is EVER produced; no runtime spec
 * registers `page.on("console")`; and non-2xx responses are not captured at all
 * (spec §2.4). This module plus `runtime-diagnostics.fixture.ts` close that gap.
 *
 * WHY THIS MODULE IS SPLIT FROM THE FIXTURE — do not "helpfully" re-merge them.
 * Spec §4.2 requires `verdictFor()` to be unit-testable under vitest, while §4.3
 * requires the fixture to VALUE-import `@playwright/test`. Those two demands
 * cannot live in one file: vitest collects `e2e/**\/*.{test,spec}.ts` (verified —
 * the 41 Playwright `.spec.ts` files under `e2e/` are collected and fail at import
 * with "Playwright Test did not expect test() to be called here"), so anything a
 * vitest test imports must stay clear of the Playwright runner. The repo's own
 * precedent went out of its way to do the same, with a comment saying so:
 * `e2e/fixtures/auth-redirect.ts:19` keeps its only Playwright import type-only.
 *
 * Everything here needs `node:fs`/`node:path`/`node:crypto` and nothing else, so
 * the write path is unit-testable in-dispatch against the real filesystem — the
 * component most likely to fail silently in CI and yield an empty artifact, which
 * spec §8.A A1 calls "indistinguishable from not attaching".
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** One captured browser-side observation. */
export interface DiagnosticEvent {
  /** Monotonic ms since the fixture attached — no wall-clock, keeps diffs stable. */
  atMs: number;
  kind: "console" | "pageerror" | "response" | "requestfailed";
  /** console level, or the HTTP method for response/requestfailed. */
  label: string;
  /** URL for network kinds; message text for console/pageerror. */
  detail: string;
  /** HTTP status for `kind === "response"`; null otherwise. */
  status: number | null;
}

export interface DiagnosticReport {
  specFile: string;
  testTitle: string;
  events: DiagnosticEvent[];
}

export type GateVerdict =
  | "compute-non-2xx" // a /api/v1/calculate/* or recommend leg returned non-2xx
  | "page-error" // an uncaught page error was observed
  | "console-error" // a console error was observed, no page error
  | "no-signal"; // nothing anomalous captured

/** Directory (relative to cwd) every report is written into. */
export const DIAGNOSTICS_DIR = join("e2e-results", "runtime-diagnostics");

/**
 * Hard cap on events per report, bounding artifact size (spec §7, "Diagnostic
 * artifact size"). A capped report keeps the first `MAX_EVENTS_PER_REPORT - 1`
 * events and spends its last slot on a visible truncation marker, so a truncated
 * report can never be mistaken for a quiet one.
 */
export const MAX_EVENTS_PER_REPORT = 500;

/** Prefix of the synthetic event appended when a report is truncated. */
export const TRUNCATION_MARKER = "[runtime-diagnostics] truncated:";

/** Max characters of sanitized test title retained in a report basename. */
const MAX_SLUG_LENGTH = 80;

/** Hex characters of the title digest appended to a report basename. */
const SLUG_DIGEST_LENGTH = 8;

/**
 * Reduce a report to a single verdict. Order is load-bearing and mirrors the
 * `classify()` first-match-wins convention in scripts/rebaseline-runtime-matrix.ts:105-111.
 */
export function verdictFor(report: DiagnosticReport): GateVerdict {
  const computeMiss = report.events.find(
    (e) =>
      e.kind === "response" &&
      e.status !== null &&
      (e.status < 200 || e.status >= 300) &&
      /\/api\/(v1\/calculate\/|v1\/dc-systems\/(calculate|recommend)|auth\/check)/.test(
        e.detail,
      ),
  );
  if (computeMiss) return "compute-non-2xx";
  if (report.events.some((e) => e.kind === "pageerror")) return "page-error";
  if (report.events.some((e) => e.kind === "console" && e.label === "error"))
    return "console-error";
  return "no-signal";
}

/**
 * Whether a response is worth recording: every non-2xx (spec §1.2's stated
 * minimum) PLUS every `/api/` response regardless of status.
 *
 * The `/api/` clause is load-bearing, not generosity. Spec §8.A A1 requires each
 * report to carry an event matching `/api/v1/calculate/`, and Sprint 2 case 3
 * needs the STUB-FULFILLED (200) `/api/v1/dc-systems/recommend` response to tell
 * "stub never matched" from "stub matched and the gate still held" — both are 2xx,
 * so a strict non-2xx-only filter would discard exactly the evidence this spec
 * exists to collect. Conversely, recording 2xx static assets would let a page
 * load's JS chunks consume the `MAX_EVENTS_PER_REPORT` budget FIRST and truncate
 * the later compute POST out of the report, since truncation retains the earliest
 * events.
 */
export function shouldRecordResponse(url: string, status: number): boolean {
  if (status < 200 || status >= 300) return true;
  return url.includes("/api/");
}

/**
 * Map a test title to a filesystem-safe report basename.
 *
 * BYTE-FIDELITY CONSTRAINT (spec §2.1): the cluster's tags include both
 * `[§8.A #3]` (with a space, rows 17 and 26) and `[§8.A#3]` (without, row 20),
 * and the EBATT-347 classifier joins on the exact `(specFile, testTag)` pair.
 * Slugging alone collapses both to the same basename, which would silently
 * overwrite one cluster row's report with another's — so the basename carries a
 * digest of the BYTE-VERBATIM title. Sanitization applies to the filename only;
 * `report.testTitle` inside the JSON is never rewritten.
 */
export function sanitizeReportFilename(testTitle: string): string {
  const slug = testTitle
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH);
  const digest = createHash("sha256")
    .update(testTitle, "utf8")
    .digest("hex")
    .slice(0, SLUG_DIGEST_LENGTH);
  return `${slug || "untitled"}-${digest}`;
}

/**
 * Apply `MAX_EVENTS_PER_REPORT`, appending a visible truncation marker when
 * events are dropped. The marker is `kind: "console"` with `label: "warning"`
 * deliberately: `label: "error"` would make `verdictFor()` return
 * `"console-error"` for a report whose only "error" is our own truncation notice.
 */
function capEvents(events: DiagnosticEvent[]): DiagnosticEvent[] {
  if (events.length <= MAX_EVENTS_PER_REPORT) return events;
  const retained = events.slice(0, MAX_EVENTS_PER_REPORT - 1);
  const dropped = events.length - retained.length;
  retained.push({
    // Reuse the last retained timestamp — never a wall-clock read, so the
    // truncation marker stays deterministic across runs.
    atMs: retained[retained.length - 1]?.atMs ?? 0,
    kind: "console",
    label: "warning",
    detail: `${TRUNCATION_MARKER} dropped ${dropped} of ${events.length} events (cap ${MAX_EVENTS_PER_REPORT})`,
    status: null,
  });
  return retained;
}

/**
 * Flush a report to `e2e-results/runtime-diagnostics/<sanitized-title>.json`.
 *
 * Creates the directory when absent (`e2e/reporters/ebatt109-compliance.ts:192-195`
 * precedent) — report writing can precede Playwright's JSON reporter flush, so the
 * directory's existence must never be assumed.
 */
export function writeDiagnostics(report: DiagnosticReport): void {
  const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const payload: DiagnosticReport = {
    specFile: report.specFile,
    testTitle: report.testTitle,
    events: capEvents(report.events),
  };
  const target = join(dir, `${sanitizeReportFilename(report.testTitle)}.json`);
  writeFileSync(target, JSON.stringify(payload, null, 2), "utf-8");
}
