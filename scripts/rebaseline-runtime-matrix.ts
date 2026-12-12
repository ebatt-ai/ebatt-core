/**
 * EBATT-347 Sprint 2 (P01) — runtime-acceptance signature classifier.
 *
 * Reads a Playwright JSON reporter file (`e2e-results/runtime-results.json`,
 * written by the Sprint-1 `json` reporter), recursively flattens its suites,
 * joins each result to the 26-row failure registry by the (specFile, testTag)
 * PAIR, records a per-test `status` (passed / failed / skipped / absent) and, for
 * failures, a 5-way `signature`, prints a Markdown matrix skeleton to stdout, and
 * writes `e2e-results/runtime-rebaseline.summary.json`.
 *
 * This script REPORTS, it does not GATE: a "26 → N still failing" result is a
 * SUCCESS (exit 0). The ONLY non-zero exit in normal mode is malformed input
 * (missing / unparseable results JSON). `--selftest` classifies an inline
 * fixture and is the Sprint-2 in-dispatch acceptance gate (exit 0 = PASS).
 *
 * Usage:
 *   npx tsx scripts/rebaseline-runtime-matrix.ts [path/to/runtime-results.json]
 *   npx tsx scripts/rebaseline-runtime-matrix.ts --selftest
 *
 * These are Node scripts run by tsx (fs/path/process available); NOT Worker code,
 * so `npm run guard:worker` (which scans `src/` only) is unaffected. Spec §4/§5.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { REGISTRY, type RegistryRow } from "./rebaseline-runtime-registry";

// ---------------------------------------------------------------------------
// Types (spec §4)
// ---------------------------------------------------------------------------

export type RuntimeStatus = "passed" | "failed" | "skipped" | "absent";
export type Signature =
  | "seed-infra"
  | "api-500"
  | "redirect-200-body"
  | "ui-timeout"
  | "assertion-mismatch"
  | "none";

export interface MatrixRow {
  failureNo: number;
  specFile: string;
  testTag: string;
  owningItem: string;
  /** "absent" only when a registered spec has no result row. */
  currentStatus: RuntimeStatus;
  /** Classified from the failed result's error text; "none" when not failed. */
  signature: Signature;
}

/** A single classified result summary derived from a Playwright JSON summary. */
interface Summary {
  total: number;
  stillFailing: number;
  nowGreen: number;
  skipped: number;
  absent: number;
  bySignature: Record<Signature, number>;
}

// Minimal, tolerant shapes for the Playwright 1.59 JSON reporter output.
// Fields are optional because absolute-vs-relative `file` and the
// outcome (`test.status`) vs raw (`results[].status`) fields vary (Risks R2/R3).
interface PwError {
  message?: string;
  stack?: string;
}
interface PwResult {
  status?: string; // raw: passed | failed | timedOut | skipped | interrupted
  error?: PwError;
  errors?: PwError[];
}
interface PwTest {
  status?: string; // outcome: expected | unexpected | flaky | skipped
  results?: PwResult[];
}
export interface PwSpec {
  title?: string;
  file?: string;
  tests?: PwTest[];
}
export interface PwSuite {
  title?: string;
  file?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}
export interface PwReport {
  suites?: PwSuite[];
}

/** A spec resolved to its owning file, with a derived status + concatenated error text. */
export interface FlatSpec {
  file: string;
  title: string;
  status: RuntimeStatus;
  errorText: string;
}

// ---------------------------------------------------------------------------
// classify() — the fixed first-match-wins signature table.
//
// Base table: EBATT-347 §5 (verbatim). EBATT-359 widens two branches; the
// BRANCH ORDER is unchanged and load-bearing (seed-infra pre-empts everything;
// api-500 pre-empts redirect-200-body, because a 5xx on an SSR gate is a server
// error, not a redirect-body defect).
//
// No pattern carries the `g` or `y` flag: `.test()` on a shared /g/ literal is
// stateful (lastIndex) and would return alternating results across rows.
// ---------------------------------------------------------------------------

/** Harness/infra failure — the run never reached the product under test. */
const SEED_INFRA_RE =
  /Couldn't find a D1 DB|no such table|d1 (execute|migrations)|seed/i;

/**
 * A genuine HTTP 5xx from a route under test.
 *
 * `returned\s+5\d\d` (EBATT-359) covers this suite's house assertion-message
 * idiom — expect(cond, `… returned ${res.status()} (expected 2xx …)`) — used
 * by 42 assertions across 22 runtime specs, including matrix row 22
 * (e2e/ebatt-335-add-charger.runtime.spec.ts:233), which mis-bucketed
 * `assertion-mismatch` in CI run 29895656329.
 *
 * The status is bound to the `returned` token ON PURPOSE. A bare /5\d\d/ would
 * swallow the many messages that merely NAME 500 as the thing they forbid, e.g.
 * "buyer attach returned 403 (expected 201, not 500 — drawings-500 class)"
 * (e2e/ebatt-333-tech-schedules.runtime.spec.ts:123) — a 403 failure that must
 * stay `assertion-mismatch`. Selftest row 12 is that negative control.
 *
 * `never-500\/503 safety property FAILED` (EBATT-359 Sprint 2) is emitted by
 * exactly one site — e2e/fixtures/auth-redirect.ts:46 — and only when
 * `status >= 500`. Since EBATT-349 every SSR redirect check routes through
 * expectAuthLoginRedirect(), so before this alternate an SSR gate regressing to
 * a 5xx (the drawings-500 class this suite exists to catch) landed in the
 * catch-all bucket and read as a test defect. Like `returned\s+5\d\d`, it is
 * bound to the helper's literal phrasing rather than to a bare status number, so
 * it cannot swallow messages that merely NAME 500 as the thing they forbid.
 * The `\/` is a REQUIRED escape inside a regex literal, not a useless one.
 *
 * That message contains "redirect" only inside the identifier
 * `expectAuthLoginRedirect`, and no REDIRECT_200_BODY_RE alternate keys on a bare
 * "redirect" — so it buckets `api-500` on its own merits, WITHOUT branch order
 * ever being consulted. Where precedence actually decides is a message matching
 * BOTH patterns — e.g. a 200 carrying no redirect signal whose body is a rendered
 * "Internal Server Error" — and there api-500 wins because a server error outranks
 * a redirect-body defect. That precedence is load-bearing, and the dual-match
 * invariant asserted in selftest() — not fixture row 15 — is the guard that fails
 * if the branch order is ever "tidied".
 */
const API_500_RE =
  /status[^0-9]*500|received:?\s*500|Internal Server Error|returned\s+5\d\d|never-500\/503 safety property FAILED/i;

/**
 * An SSR redirect surfaced as a 200-with-redirect-body, or a redirect assertion
 * that never saw its 30x.
 *
 * `Received array:\s*\[\s*30[2378]` (EBATT-359) is Playwright's
 * `expect(arr).toContain(status)` rendering. The first array element is
 * restricted to the 3xx redirect codes so that a live non-redirect array
 * assertion — `expect([201, 402]).toContain(res.status())`,
 * e2e/ebatt-338-document-set-checkout.runtime.spec.ts:135-137 — does NOT
 * mis-bucket here. Selftest row 14 is that negative control.
 *
 * `no redirect signal targeting` (EBATT-359 Sprint 2) is emitted by exactly one
 * site — e2e/fixtures/auth-redirect.ts:71 — and only when a 200 carries neither
 * the NEXT_REDIRECT digest nor a meta-refresh pointing at the login path. That
 * is precisely the 200-with-no-redirect-body shape this signature names, and it
 * was unclassified before. Phrase-bound, not status-bound. Selftest row 16
 * covers it.
 *
 * A third expectAuthLoginRedirect reason — a 30x whose Location targets the
 * wrong path (auth-redirect.ts:56) — is DELIBERATELY left unclassified; see the
 * documented non-goal asserted in selftest().
 */
const REDIRECT_200_BODY_RE =
  /NEXT_REDIRECT|expected.*30[27].*received.*200|received:?\s*200.*redirect|Received array:\s*\[\s*30[2378]|no redirect signal targeting/i;

/** Locator/response waits that expired before the affordance appeared. */
const UI_TIMEOUT_RE =
  /TimeoutError|Timeout .* exceeded|waiting for (locator|selector)|toBeVisible/i;

/** Classify a FAILED result's error text into a signature. Order is load-bearing. */
export function classify(errorText: string): Signature {
  if (SEED_INFRA_RE.test(errorText)) return "seed-infra";
  if (API_500_RE.test(errorText)) return "api-500";
  if (REDIRECT_200_BODY_RE.test(errorText)) return "redirect-200-body";
  if (UI_TIMEOUT_RE.test(errorText)) return "ui-timeout";
  return "assertion-mismatch";
}

// ---------------------------------------------------------------------------
// flattenSpecs() — recursively walk suites[] AND specs[], carrying the nearest
// ancestor `file` down (F3: load-bearing for ebatt-334 row 20's test.describe).
// ---------------------------------------------------------------------------

/** Concatenate every error message/stack across a spec's tests/results. */
function collectErrorText(spec: PwSpec): string {
  const parts: string[] = [];
  for (const test of spec.tests ?? []) {
    for (const result of test.results ?? []) {
      if (result.error?.message) parts.push(result.error.message);
      if (result.error?.stack) parts.push(result.error.stack);
      for (const e of result.errors ?? []) {
        if (e.message) parts.push(e.message);
        if (e.stack) parts.push(e.stack);
      }
    }
  }
  return parts.join("\n");
}

/** Reduce a single test to passed | failed | skipped, tolerant of both fields (R3). */
function deriveTestStatus(test: PwTest): RuntimeStatus {
  const outcome = test.status;
  if (outcome === "skipped") return "skipped";
  if (outcome === "expected") return "passed";
  if (outcome === "unexpected" || outcome === "flaky" || outcome === "timedOut" || outcome === "failed") {
    return "failed";
  }
  // No usable outcome field — fall back to the raw results[].status.
  const results = test.results ?? [];
  if (results.length === 0) return "skipped";
  const raw = results.map((r) => r.status);
  if (raw.every((s) => s === "skipped")) return "skipped";
  if (raw.some((s) => s === "failed" || s === "timedOut" || s === "interrupted")) return "failed";
  return "passed";
}

/** Reduce a spec's tests to one status: all-skipped → skipped; any failed → failed; else passed. */
function deriveSpecStatus(spec: PwSpec): RuntimeStatus {
  const outcomes = (spec.tests ?? []).map(deriveTestStatus);
  if (outcomes.length === 0) return "skipped";
  if (outcomes.every((o) => o === "skipped")) return "skipped";
  if (outcomes.some((o) => o === "failed")) return "failed";
  return "passed";
}

export function flattenSpecs(suites: PwSuite[] | undefined, inheritedFile = ""): FlatSpec[] {
  const out: FlatSpec[] = [];
  for (const suite of suites ?? []) {
    const suiteFile = suite.file ?? inheritedFile;
    for (const spec of suite.specs ?? []) {
      out.push({
        file: spec.file ?? suiteFile,
        title: spec.title ?? "",
        status: deriveSpecStatus(spec),
        errorText: collectErrorText(spec),
      });
    }
    // Recurse into nested describe suites, carrying the nearest ancestor file.
    out.push(...flattenSpecs(suite.suites, suiteFile));
  }
  return out;
}

// ---------------------------------------------------------------------------
// buildMatrix() — join each registry row to a flat spec by (file, tag) PAIR.
// ---------------------------------------------------------------------------

/** Normalize a spec-file path to its repo-relative `e2e/…` form (absorbs abs-vs-relative, R2). */
function normFile(file: string): string {
  const s = file.replace(/\\/g, "/");
  const lastE2e = s.lastIndexOf("/e2e/");
  if (lastE2e >= 0) return s.slice(lastE2e + 1);
  const firstE2e = s.indexOf("e2e/");
  if (firstE2e >= 0) return s.slice(firstE2e);
  return s;
}

/** File match: normalized equality, plus suffix tolerance for absolute forms. */
export function fileMatches(resultFile: string, registryFile: string): boolean {
  const a = normFile(resultFile);
  const b = normFile(registryFile);
  return a === b || a.endsWith(b) || b.endsWith(a);
}

/**
 * Tag match: plain-string leading token, NEVER a RegExp (tags carry `[`, `]`,
 * `..`, `§` metacharacters — F2). `startsWith(tag + " ")` disambiguates e.g.
 * `[S6]` from `[S6-1]`.
 */
export function tagMatches(title: string, tag: string): boolean {
  return title === tag || title.startsWith(tag + " ");
}

export function buildMatrix(registry: readonly RegistryRow[], flatSpecs: FlatSpec[]): MatrixRow[] {
  return registry.map((row) => {
    const hit = flatSpecs.find(
      (s) => fileMatches(s.file, row.specFile) && tagMatches(s.title, row.testTag),
    );
    if (!hit) {
      return { ...row, currentStatus: "absent", signature: "none" };
    }
    const signature: Signature = hit.status === "failed" ? classify(hit.errorText) : "none";
    return { ...row, currentStatus: hit.status, signature };
  });
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderMarkdown(rows: MatrixRow[]): string {
  const lines: string[] = [];
  lines.push("| # | spec file | tag | owning item | current status | signature |");
  lines.push("|--:|-----------|-----|-------------|----------------|-----------|");
  for (const r of rows) {
    lines.push(
      `| ${r.failureNo} | ${r.specFile} | ${r.testTag} | ${r.owningItem} | ${r.currentStatus} | ${r.signature} |`,
    );
  }
  return lines.join("\n");
}

function renderSummary(rows: MatrixRow[]): Summary {
  const bySignature: Record<Signature, number> = {
    "seed-infra": 0,
    "api-500": 0,
    "redirect-200-body": 0,
    "ui-timeout": 0,
    "assertion-mismatch": 0,
    none: 0,
  };
  for (const r of rows) bySignature[r.signature] += 1;
  return {
    total: rows.length,
    stillFailing: rows.filter((r) => r.currentStatus === "failed").length,
    nowGreen: rows.filter((r) => r.currentStatus === "passed").length,
    skipped: rows.filter((r) => r.currentStatus === "skipped").length,
    absent: rows.filter((r) => r.currentStatus === "absent").length,
    bySignature,
  };
}

const SUMMARY_PATH = "e2e-results/runtime-rebaseline.summary.json";

function writeSummary(summary: Summary): void {
  mkdirSync("e2e-results", { recursive: true });
  writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + "\n", "utf8");
}

// ---------------------------------------------------------------------------
// --selftest — inline Playwright-shaped fixture (spec §8 Unit; the only logic
// runnable without the heavyweight preview). Covers all 5 signatures + skipped +
// passed + a nested-suite case (F3) + one registered-but-missing spec (→ absent).
// ---------------------------------------------------------------------------

function selftest(): number {
  // A self-contained fixture registry (do NOT mutate the real 26-row REGISTRY).
  const fx: RegistryRow[] = [
    { failureNo: 1, specFile: "e2e/fx-seed.runtime.spec.ts", testTag: "[F-SEED]", owningItem: "P05" },
    { failureNo: 2, specFile: "e2e/fx-500.runtime.spec.ts", testTag: "[F-500]", owningItem: "P05" },
    { failureNo: 3, specFile: "e2e/fx-redir.runtime.spec.ts", testTag: "[F-REDIR]", owningItem: "P03" },
    { failureNo: 4, specFile: "e2e/fx-timeout.runtime.spec.ts", testTag: "[F-TO]", owningItem: "P05" },
    { failureNo: 5, specFile: "e2e/fx-assert.runtime.spec.ts", testTag: "[F-ASSERT]", owningItem: "P05" },
    { failureNo: 6, specFile: "e2e/fx-skip.runtime.spec.ts", testTag: "[F-SKIP]", owningItem: "P05" },
    { failureNo: 7, specFile: "e2e/fx-pass.runtime.spec.ts", testTag: "[F-PASS]", owningItem: "P05" },
    { failureNo: 8, specFile: "e2e/fx-nested.runtime.spec.ts", testTag: "[F-NEST]", owningItem: "P15" },
    { failureNo: 9, specFile: "e2e/fx-absent.runtime.spec.ts", testTag: "[F-ABSENT]", owningItem: "P05" },
    // --- EBATT-359 rows 10-14: the two closed gaps + three negative controls ---
    { failureNo: 10, specFile: "e2e/fx-returned-500.runtime.spec.ts", testTag: "[F-RET500]", owningItem: "P05" },
    { failureNo: 11, specFile: "e2e/fx-bool-only.runtime.spec.ts", testTag: "[F-BOOL]", owningItem: "P05" },
    { failureNo: 12, specFile: "e2e/fx-not-500.runtime.spec.ts", testTag: "[F-NOT500]", owningItem: "P05" },
    { failureNo: 13, specFile: "e2e/fx-redir-array.runtime.spec.ts", testTag: "[F-RARR]", owningItem: "P03" },
    { failureNo: 14, specFile: "e2e/fx-array-not-redir.runtime.spec.ts", testTag: "[F-AARR]", owningItem: "P03" },
    // --- EBATT-359 Sprint 2 rows 15-16: the expectAuthLoginRedirect shapes ---
    { failureNo: 15, specFile: "e2e/fx-never500.runtime.spec.ts", testTag: "[F-N500]", owningItem: "P03" },
    { failureNo: 16, specFile: "e2e/fx-nosignal.runtime.spec.ts", testTag: "[F-NOSIG]", owningItem: "P03" },
  ];

  const failed = (msg: string): PwSpec["tests"] => [
    { status: "unexpected", results: [{ status: "failed", error: { message: msg } }] },
  ];
  const fileSuite = (file: string, ...specs: PwSpec[]): PwSuite => ({ title: file, file, specs, suites: [] });

  const report: PwReport = {
    suites: [
      fileSuite("e2e/fx-seed.runtime.spec.ts", {
        title: "[F-SEED] seeds the local D1",
        file: "e2e/fx-seed.runtime.spec.ts",
        tests: failed("Couldn't find a D1 DB with the name or binding ebatt-users-v4"),
      }),
      fileSuite("e2e/fx-500.runtime.spec.ts", {
        title: "[F-500] POST returns 500",
        file: "e2e/fx-500.runtime.spec.ts",
        tests: failed("expected status 200 received: 500 Internal Server Error"),
      }),
      fileSuite("e2e/fx-redir.runtime.spec.ts", {
        title: "[F-REDIR] renders a redirect body",
        file: "e2e/fx-redir.runtime.spec.ts",
        tests: failed("response body carried NEXT_REDIRECT;replace;/auth/login?returnTo=/projects"),
      }),
      fileSuite("e2e/fx-timeout.runtime.spec.ts", {
        title: "[F-TO] waits for a button",
        file: "e2e/fx-timeout.runtime.spec.ts",
        tests: failed("TimeoutError: locator.click: Timeout 30000ms exceeded waiting for locator"),
      }),
      fileSuite("e2e/fx-assert.runtime.spec.ts", {
        title: "[F-ASSERT] value differs",
        file: "e2e/fx-assert.runtime.spec.ts",
        tests: failed("expect(received).toEqual(expected) — Expected 3 Received 4 (values differ)"),
      }),
      fileSuite("e2e/fx-skip.runtime.spec.ts", {
        title: "[F-SKIP] skipped, seed env absent",
        file: "e2e/fx-skip.runtime.spec.ts",
        tests: [{ status: "skipped", results: [{ status: "skipped" }] }],
      }),
      fileSuite("e2e/fx-pass.runtime.spec.ts", {
        title: "[F-PASS] passes cleanly",
        file: "e2e/fx-pass.runtime.spec.ts",
        tests: [{ status: "expected", results: [{ status: "passed" }] }],
      }),
      // Nested-suite case (F3): the file-level suite carries the `file`; the
      // describe sub-suite and its spec OMIT `file`, forcing inheritance carry-down.
      {
        title: "e2e/fx-nested.runtime.spec.ts",
        file: "e2e/fx-nested.runtime.spec.ts",
        specs: [],
        suites: [
          {
            title: "F-NEST describe block",
            specs: [
              {
                title: "[F-NEST] nested test returns 500",
                tests: failed("expected status 200 received: 500 Internal Server Error"),
              },
            ],
            suites: [],
          },
        ],
      },
      // fx-absent: no suite/spec at all → the registry row must resolve "absent".
      // Row 10 — matrix row 22's real shape, verbatim from
      // e2e/ebatt-335-add-charger.runtime.spec.ts:230-234 rendered by expect().
      fileSuite("e2e/fx-returned-500.runtime.spec.ts", {
        title: "[F-RET500] POST doc-register/save returns 500",
        file: "e2e/fx-returned-500.runtime.spec.ts",
        tests: failed(
          "doc-register/save returned 500 (expected 2xx — proves DOC_TYPES_V2 accepts DCSC_REPORT)\n\n" +
            "expect(received).toBe(expected) // Object.is equality\n\nExpected: true\nReceived: false",
        ),
      }),
      // Row 11 — NEGATIVE CONTROL: the bare boolean rendering carries no status, so
      // it must NOT be treated as a 500. `Expected: true / Received: false` is the
      // most common failure rendering in the whole suite; keying api-500 off it would
      // swallow dozens of unrelated rows.
      fileSuite("e2e/fx-bool-only.runtime.spec.ts", {
        title: "[F-BOOL] a boolean assertion fails with no status in the message",
        file: "e2e/fx-bool-only.runtime.spec.ts",
        tests: failed(
          "expect(received).toBe(expected) // Object.is equality\n\nExpected: true\nReceived: false",
        ),
      }),
      // Row 12 — NEGATIVE CONTROL: a 403 whose message NAMES 500 as forbidden.
      // Verbatim shape from e2e/ebatt-333-tech-schedules.runtime.spec.ts:123.
      fileSuite("e2e/fx-not-500.runtime.spec.ts", {
        title: "[F-NOT500] a 403 that merely mentions 500",
        file: "e2e/fx-not-500.runtime.spec.ts",
        tests: failed("buyer attach returned 403 (expected 201, not 500 — drawings-500 class)"),
      }),
      // Row 13 — Playwright's expect(arr).toContain(status) rendering for a redirect.
      fileSuite("e2e/fx-redir-array.runtime.spec.ts", {
        title: "[F-RARR] status not in the accepted redirect array",
        file: "e2e/fx-redir-array.runtime.spec.ts",
        tests: failed(
          "expect(received).toContain(expected) // indexOf\n\nExpected value: 200\nReceived array: [302, 307]",
        ),
      }),
      // Row 14 — NEGATIVE CONTROL: the same rendering for a NON-redirect array, live
      // at e2e/ebatt-338-document-set-checkout.runtime.spec.ts:135-137.
      fileSuite("e2e/fx-array-not-redir.runtime.spec.ts", {
        title: "[F-AARR] status not in a non-redirect accepted array",
        file: "e2e/fx-array-not-redir.runtime.spec.ts",
        tests: failed(
          "expect(received).toContain(expected) // indexOf\n\nExpected value: 404\nReceived array: [201, 402]",
        ),
      }),
      // Row 15 — auth-redirect.ts:43-48, the never-500/503 safety property rejecting a 5xx.
      // Buckets api-500 because ONLY API_500_RE matches it; REDIRECT_200_BODY_RE does not
      // (its "redirect" sits inside the identifier expectAuthLoginRedirect). Branch order
      // is NOT what decides this row — the dual-match invariant below is that guard.
      fileSuite("e2e/fx-never500.runtime.spec.ts", {
        title: "[F-N500] SSR gate returned a 5xx",
        file: "e2e/fx-never500.runtime.spec.ts",
        tests: failed(
          "Error: expectAuthLoginRedirect: got 500 — the never-500/503 safety property FAILED",
        ),
      }),
      // Row 16 — auth-redirect.ts:71, a 200 carrying no redirect marker.
      fileSuite("e2e/fx-nosignal.runtime.spec.ts", {
        title: "[F-NOSIG] 200 with no redirect signal",
        file: "e2e/fx-nosignal.runtime.spec.ts",
        tests: failed(
          "Error: expectAuthLoginRedirect: 200 with no redirect signal targeting /auth/login",
        ),
      }),
    ],
  };

  const expected: Array<{ failureNo: number; status: RuntimeStatus; signature: Signature }> = [
    { failureNo: 1, status: "failed", signature: "seed-infra" },
    { failureNo: 2, status: "failed", signature: "api-500" },
    { failureNo: 3, status: "failed", signature: "redirect-200-body" },
    { failureNo: 4, status: "failed", signature: "ui-timeout" },
    { failureNo: 5, status: "failed", signature: "assertion-mismatch" },
    { failureNo: 6, status: "skipped", signature: "none" },
    { failureNo: 7, status: "passed", signature: "none" },
    { failureNo: 8, status: "failed", signature: "api-500" }, // reached via suite recursion
    { failureNo: 9, status: "absent", signature: "none" },
    { failureNo: 10, status: "failed", signature: "api-500" },
    { failureNo: 11, status: "failed", signature: "assertion-mismatch" }, // negative control
    { failureNo: 12, status: "failed", signature: "assertion-mismatch" }, // negative control
    { failureNo: 13, status: "failed", signature: "redirect-200-body" },
    { failureNo: 14, status: "failed", signature: "assertion-mismatch" }, // negative control
    { failureNo: 15, status: "failed", signature: "api-500" },
    { failureNo: 16, status: "failed", signature: "redirect-200-body" },
  ];

  const matrix = buildMatrix(fx, flattenSpecs(report.suites));
  const failures: string[] = [];
  for (const exp of expected) {
    const got = matrix.find((m) => m.failureNo === exp.failureNo);
    if (!got) {
      failures.push(`row ${exp.failureNo}: no matrix row produced`);
      continue;
    }
    if (got.currentStatus !== exp.status) {
      failures.push(`row ${exp.failureNo}: status ${got.currentStatus} !== expected ${exp.status}`);
    }
    if (got.signature !== exp.signature) {
      failures.push(`row ${exp.failureNo}: signature ${got.signature} !== expected ${exp.signature}`);
    }
  }

  // Cheap insurance on the real registry (spec §5 Sprint-2 test-case 3 + Risk R4).
  const allowedItems = new Set(["P03", "P05", "P06", "P07", "P08", "P09", "P10", "P11", "P12", "P13", "P14", "P15"]);
  if (REGISTRY.length !== 26) failures.push(`REGISTRY.length ${REGISTRY.length} !== 26`);
  for (const r of REGISTRY) {
    if (!allowedItems.has(r.owningItem)) failures.push(`row ${r.failureNo}: owningItem ${r.owningItem} not in allowed set`);
  }
  // R4 byte-fidelity spot-check: row 20 is [§8.A#3] (no space), row 17 is [§8.A #3] (space).
  const row20 = REGISTRY.find((r) => r.failureNo === 20);
  const row17 = REGISTRY.find((r) => r.failureNo === 17);
  if (row20?.testTag !== "[§8.A#3]") failures.push(`row 20 tag ${row20?.testTag} !== "[§8.A#3]" (no space)`);
  if (row17?.testTag !== "[§8.A #3]") failures.push(`row 17 tag ${row17?.testTag} !== "[§8.A #3]" (with space)`);

  // EBATT-359 §2.3 documented NON-GOAL: a 30x whose Location targets the wrong path
  // (auth-redirect.ts:56) is deliberately left unclassified — it has never been
  // observed, and the honest bucket is arguably neither api-500 nor
  // redirect-200-body. Asserted here rather than as a fixture row so it does not
  // inflate the reported row count. If a future spec classifies it, delete this.
  const nonGoalText =
    'expectAuthLoginRedirect: 302 Location "/" does not target /auth/login';
  const nonGoalSig = classify(nonGoalText);
  if (nonGoalSig !== "assertion-mismatch") {
    failures.push(
      `non-goal (auth-redirect.ts:56) classified ${nonGoalSig} !== assertion-mismatch`,
    );
  }

  // Branch-order guard for classify(): a message matching BOTH API_500_RE and
  // REDIRECT_200_BODY_RE must bucket api-500 — a server error outranks a
  // redirect-body defect. No fixture row 1-16 matches both (row 15 matches only
  // API_500_RE), so without this the api-500-before-redirect-200-body precedence is
  // unexercised and could be silently "tidied". Asserted here rather than as a
  // fixture row so it does not inflate the reported row count.
  const dualMatchText =
    "Error: expectAuthLoginRedirect: 200 with no redirect signal targeting /auth/login — body was Internal Server Error";
  // Meta-check: if a future pattern edit stops this text matching both, the
  // precedence assertion below would still pass while guarding nothing.
  if (!API_500_RE.test(dualMatchText) || !REDIRECT_200_BODY_RE.test(dualMatchText)) {
    failures.push(
      "branch-order guard text no longer matches BOTH patterns — it would guard nothing",
    );
  }
  const dualMatchSig = classify(dualMatchText);
  if (dualMatchSig !== "api-500") {
    failures.push(
      `dual-match precedence: classified ${dualMatchSig} !== api-500 (classify() branch order changed)`,
    );
  }

  if (failures.length > 0) {
    console.error("SELFTEST FAIL:");
    for (const f of failures) console.error("  - " + f);
    return 1;
  }
  // Count derived from the fixture list so the literal and the list cannot drift.
  console.log(
    `SELFTEST PASS: ${expected.length}/${expected.length} fixture rows + registry invariants classified as expected.`,
  );
  return 0;
}

// ---------------------------------------------------------------------------
// main() — read results JSON → matrix → stdout + summary JSON. Reports, never gates.
// ---------------------------------------------------------------------------

const DEFAULT_RESULTS_PATH = "e2e-results/runtime-results.json";

function main(): void {
  if (process.argv.includes("--selftest")) {
    process.exit(selftest());
  }

  const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const resultsPath = positional[0] ?? DEFAULT_RESULTS_PATH;

  let report: PwReport;
  try {
    report = JSON.parse(readFileSync(resultsPath, "utf8")) as PwReport;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Malformed / missing input is the ONLY non-zero exit in normal mode (spec §4).
    console.error(`[rebaseline] cannot read/parse results JSON at '${resultsPath}': ${message}`);
    process.exit(1);
  }

  const matrix = buildMatrix(REGISTRY, flattenSpecs(report.suites));
  const summary = renderSummary(matrix);

  console.log(renderMarkdown(matrix));
  console.log("");
  console.log(
    `Summary: ${summary.stillFailing}/${summary.total} still failing, ` +
      `${summary.nowGreen} now green, ${summary.skipped} skipped, ${summary.absent} absent.`,
  );
  writeSummary(summary);
  console.log(`Wrote ${SUMMARY_PATH}`);
  // Reports, does not gate: a "26 → N failing" result exits 0.
}

// Run only when invoked directly (tsx), NOT when imported for a unit test.
// Mirrors scripts/seed-runtime-acceptance-e2e.ts:170-172.
if (process.argv[1] && /rebaseline-runtime-matrix(\.ts)?$/.test(process.argv[1])) {
  main();
}
