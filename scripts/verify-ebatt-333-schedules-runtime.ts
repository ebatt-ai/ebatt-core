/**
 * EBATT-333 §8.A runtime acceptance — browser-free, dispatch-safe live-edge probe.
 *
 * Technical Schedules v1 shipped the full buyer↔vendor round-trip across
 * Sprints 1–5 (link table 0071, buyer attach/list/remove API + panel, vendor
 * read API + blank download, vendor completed-upload API + portal UI). All are
 * live in production. This probe proves the shipped edge in seconds with NO
 * local build — deliberately avoiding the heavyweight `opennextjs-cloudflare
 * build` / `npm run preview:local` that has repeatedly exceeded the dispatch
 * window and false-halted this exact program (ebatt #333, iwo-dbos #35).
 *
 * ALWAYS-RUN (unauthenticated) block — the IN-DISPATCH gate. Disproves the
 * drawings-500 / live-Worker-500 class on the deployed edge: every schedule
 * route runs its auth gate BEFORE any param validation or D1/R2 access, so an
 * unauthenticated request is 401 (never 500) for ALL SIX routes:
 *   1. GET    /api/v1/quotes/{id}/schedules                              → 401
 *   2. POST   /api/v1/quotes/{id}/schedules                              → 401
 *   3. DELETE /api/v1/quotes/{id}/schedules/{scheduleId}                 → 401
 *   4. GET    /api/v1/manufacturer/rfqs/{id}/schedules                   → 401
 *   5. POST   /api/v1/manufacturer/rfqs/{id}/schedules                   → 401
 *   6. GET    /api/v1/manufacturer/rfqs/{id}/schedules/{sid}/download    → 401
 * For each, we ALSO assert `status !== 500` explicitly (the regression label).
 *
 * AUTHENTICATED §8.A block — the FULL five-step, two-principal round-trip
 * (SPEC §8.A), eight assertions. EBATT-402 changed only WHEN it runs and HOW it
 * reports; no assertion predicate and no request was altered.
 *
 *   - Credentials resolve from the ebatt-333 seed's exported `FIXTURE` by
 *     default, so a seeded preview needs no credential variables at all. The
 *     import is inert: that module runs `main()` only when `process.argv[1]`
 *     matches its own filename.
 *   - The `EBATT_333_*` variables below remain overrides, honoured only when
 *     non-blank (a declared-but-unset CI `env:` key arrives as "", which is not
 *     nullish — the same trap `scripts/lib/probe-fetch.ts` documents for
 *     PROBE_TIMEOUT_MS):
 *       EBATT_333_OWNER_COOKIE           = 'ebatt_session=<user session id>'
 *       EBATT_333_MFR_COOKIE             = 'ebatt_mfr_session=<targeted vendor>'
 *       EBATT_333_NONTARGET_MFR_COOKIE   = 'ebatt_mfr_session=<non-targeted>'
 *       EBATT_333_RFQ_ID                 = <quote_requests.id, project-linked>
 *       EBATT_333_PROJECT_ID             = <project_contexts.id>
 *   - The block runs when required mode is on OR when explicit credentials were
 *     supplied. Required mode is opt-in (EBATT_333_REQUIRE_AUTH=1) so the
 *     deployed-edge invocation keeps today's unauthenticated-only behaviour and
 *     production is never probed with fixture sessions. As of EBATT-403 the
 *     `ebatt-269-runtime` job in .github/workflows/e2e-runtime-acceptance.yml
 *     invokes this probe with
 *     EBATT_333_REQUIRE_AUTH=1, so every authenticated assertion must be
 *     evaluated or the run exits 1 — an assertion that did not run is not a pass.
 *
 * Seed a target with `tsx scripts/seed-runtime-acceptance-e2e.ts` then
 * `tsx scripts/seed-ebatt-333-schedules-e2e.ts` against a --local D1 paired
 * with `npm run preview:local`, then point BASE_URL at that preview.
 *
 * Log grammar (ASCII, one line per assertion, greppable with '^EBATT-333 '):
 *   EBATT-333 UNAUTH <id> <slug>: <PASS|FAIL> <detail>
 *   EBATT-333 AUTH <id> <slug>: <PASS|FAIL> <detail>
 *   EBATT-333 SUMMARY mode=<required|optional> unauth=<p>/<t> auth=<p>/<t> executed=<n>/<n> failed=<n>
 * The `§` character appears in the human header and skip-notice lines, never in
 * one of these. SUMMARY is the last stdout line in every path; failure
 * epilogues go to stderr.
 *
 * Usage:
 *   BASE_URL=https://ebatt.ai npm run verify:runtime:schedules            # unauth block (default)
 *   EBATT_333_REQUIRE_AUTH=1 BASE_URL=http://localhost:8788 \
 *     npm run verify:runtime:schedules                                   # + authenticated §8.A
 *
 * Exit 0 = all evaluated assertions pass; exit 1 = a failure, or (required
 * mode) an authenticated assertion that never ran.
 */

import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-333-schedules-e2e";

const BASE_URL = process.env.BASE_URL ?? "https://ebatt.ai";

/**
 * Required mode. When set to "1" the authenticated §8.A block MUST execute
 * every assertion; a shortfall — for any reason — exits 1. Opt-in so that the
 * deployed-edge invocation (BASE_URL=https://ebatt.ai) keeps its current
 * unauthenticated-only behaviour.
 */
const REQUIRE_AUTH = process.env.EBATT_333_REQUIRE_AUTH === "1";

/**
 * An env override counts only when it carries a non-blank value. A GitHub
 * Actions `env:` key that is declared but unset arrives as "", which is NOT
 * nullish, so `??` alone would hand the probe an empty cookie and turn a
 * configuration slip into an authentication failure.
 */
function envOverride(name: string): string | undefined {
  const raw = process.env[name];
  return raw !== undefined && raw.trim() !== "" ? raw : undefined;
}

/** A syntactically-valid but non-existent id for the unauthenticated probes. */
const DUMMY_ID = "00000000-0000-0000-0000-000000000000";

/** Total authenticated assertions the §8.A block must evaluate. Pinned by
 *  src/__tests__/scripts/ebatt-33x-fail-loud-guard.test.ts; raising it without
 *  adding an assertion turns the run red, which is the intended direction. */
const AUTH_ASSERTIONS_EXPECTED = 8;

interface Probe {
  status: number;
  contentType: string;
  body: unknown;
  bytes: number;
}

interface CallInit {
  method?: string;
  cookie?: string;
  form?: FormData;
}

async function call(path: string, init?: CallInit): Promise<Probe> {
  const headers: Record<string, string> = {};
  if (init?.cookie) headers.cookie = init.cookie;
  // #557: bounded, and NON-RETRYING — `retries` keeps its 0 default because
  // several of these calls POST a multipart upload that creates a row, so they
  // are not idempotent (probe-fetch SPEC §4.3). `init.form` is forwarded through
  // RequestInit untouched, so the runtime still sets the multipart boundary
  // itself and no explicit Content-Type belongs here.
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: init?.method ?? "GET", headers, body: init?.form },
    { label: `§8.A ebatt-333 ${init?.method ?? "GET"} ${path}` },
  );
  let body: unknown = null;
  try {
    // One buffered read, two views (EBATT-398): parse the text we already have
    // rather than making a second pass over a consumed stream.
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON (e.g. a PDF stream) is fine for assertions */
  }
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    body,
    bytes: res.bytes,
  };
}

/** A minimal, valid single-page PDF as multipart `file` (the round-trip payload). */
function pdfForm(name: string): FormData {
  const pdfBytes = new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF",
  );
  const fd = new FormData();
  fd.set("file", new Blob([pdfBytes], { type: "application/pdf" }), name);
  return fd;
}

interface ScheduleRow {
  linkId: string;
  direction: string;
  docId: string;
  manufacturerName: string | null;
}

/** Read `body.result.schedules` from a GET-list envelope (apiSuccess shape). */
function schedulesOf(body: unknown): ScheduleRow[] {
  const result = (body as { result?: { schedules?: ScheduleRow[] } })?.result;
  return result?.schedules ?? [];
}

interface Tally {
  passed: number;
  failed: number;
}

const unauth: Tally = { passed: 0, failed: 0 };
const auth: Tally = { passed: 0, failed: 0 };
const failures: string[] = [];

/** Emit one stable line and tally it. `detail` is printed on pass and fail, and
 *  must stay a newline-free ASCII scalar set so `grep '^EBATT-333 '` keeps
 *  yielding exactly one line per assertion. */
function record(
  block: "UNAUTH" | "AUTH",
  id: string,
  slug: string,
  ok: boolean,
  detail: string,
): void {
  console.log(
    `EBATT-333 ${block} ${id} ${slug}: ${ok ? "PASS" : "FAIL"} ${detail}`,
  );
  const tally = block === "UNAUTH" ? unauth : auth;
  if (ok) tally.passed += 1;
  else {
    tally.failed += 1;
    failures.push(`${id} ${slug}`);
  }
}

/** Assert an unauthenticated route reaches its auth gate: 401, never 500. */
function recordUnauth(idA: string, idB: string, slug: string, p: Probe): void {
  const detail = `status=${p.status} bytes=${p.bytes}`;
  record("UNAUTH", idA, slug, p.status === 401, detail);
  record("UNAUTH", idB, slug, p.status !== 500, detail);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-333 technical-schedules runtime acceptance against ${BASE_URL}`,
  );

  // --- ALWAYS-RUN: unauthenticated 401-not-500 on all six live routes ---
  recordUnauth(
    "U1a",
    "U1b",
    "get-quote-schedules",
    await call(`/api/v1/quotes/${DUMMY_ID}/schedules`),
  );
  recordUnauth(
    "U2a",
    "U2b",
    "post-quote-schedules",
    await call(`/api/v1/quotes/${DUMMY_ID}/schedules`, {
      method: "POST",
      form: pdfForm("blank.pdf"),
    }),
  );
  recordUnauth(
    "U3a",
    "U3b",
    "delete-quote-schedule",
    await call(`/api/v1/quotes/${DUMMY_ID}/schedules/${DUMMY_ID}`, {
      method: "DELETE",
    }),
  );
  recordUnauth(
    "U4a",
    "U4b",
    "get-mfr-schedules",
    await call(`/api/v1/manufacturer/rfqs/${DUMMY_ID}/schedules`),
  );
  recordUnauth(
    "U5a",
    "U5b",
    "post-mfr-schedules",
    await call(`/api/v1/manufacturer/rfqs/${DUMMY_ID}/schedules`, {
      method: "POST",
      form: pdfForm("completed.pdf"),
    }),
  );
  recordUnauth(
    "U6a",
    "U6b",
    "get-mfr-schedule-download",
    await call(
      `/api/v1/manufacturer/rfqs/${DUMMY_ID}/schedules/${DUMMY_ID}/download`,
    ),
  );

  // --- AUTHENTICATED: full §8.A five-step round-trip ---
  // Credentials resolve from FIXTURE; the env vars remain non-blank overrides.
  const ownerCookie =
    envOverride("EBATT_333_OWNER_COOKIE") ??
    `ebatt_session=${FIXTURE.ownerSessionId}`;
  const mfrCookie =
    envOverride("EBATT_333_MFR_COOKIE") ??
    `ebatt_mfr_session=${FIXTURE.targetedMfrSessionId}`;
  const nonTargetMfrCookie =
    envOverride("EBATT_333_NONTARGET_MFR_COOKIE") ??
    `ebatt_mfr_session=${FIXTURE.nonTargetMfrSessionId}`;
  const rfqId = envOverride("EBATT_333_RFQ_ID") ?? FIXTURE.rfqId;
  const projectId =
    envOverride("EBATT_333_PROJECT_ID") ?? FIXTURE.projectContextId;

  // Explicit credentials still switch the block on, exactly as they did before
  // EBATT-402 — that is the deployed-edge path an operator uses against a
  // seeded preview without opting into required mode. FIXTURE supplies the
  // VALUES; it does not decide whether the block runs, so the default
  // BASE_URL=https://ebatt.ai invocation stays unauthenticated-only.
  const hasExplicitCreds = Boolean(
    envOverride("EBATT_333_OWNER_COOKIE") &&
      envOverride("EBATT_333_MFR_COOKIE") &&
      envOverride("EBATT_333_RFQ_ID") &&
      envOverride("EBATT_333_PROJECT_ID"),
  );
  const runAuth = REQUIRE_AUTH || hasExplicitCreds;

  if (!runAuth) {
    console.log(
      "SKIP  authenticated §8.A round-trip — set EBATT_333_REQUIRE_AUTH=1 to " +
        "run it against a seeded preview using the seed's own fixtures, or " +
        "supply EBATT_333_OWNER_COOKIE / EBATT_333_MFR_COOKIE / " +
        "EBATT_333_RFQ_ID / EBATT_333_PROJECT_ID explicitly (+ " +
        "EBATT_333_NONTARGET_MFR_COOKIE for the negative step). " +
        "See scripts/seed-ebatt-333-schedules-e2e.ts.",
    );
  } else {
    if (REQUIRE_AUTH) {
      // Armed marker, NOT one of the tallied assertions — never route it
      // through record(), or the executed count reads 9 and required mode
      // fails every run.
      console.log(
        "EBATT-333 AUTH A0a required-mode-armed: PASS " +
          `expected=${AUTH_ASSERTIONS_EXPECTED}`,
      );
    }

    // §8.A.1 — Buyer attaches a blank schedule → 201; list shows a 'blank'.
    const attach = await call(`/api/v1/quotes/${rfqId}/schedules`, {
      method: "POST",
      cookie: ownerCookie,
      form: pdfForm("blank-schedule.pdf"),
    });
    record(
      "AUTH",
      "A1a",
      "owner-attach-blank",
      attach.status === 201,
      `status=${attach.status} bytes=${attach.bytes}`,
    );

    const buyerList = await call(`/api/v1/quotes/${rfqId}/schedules`, {
      cookie: ownerCookie,
    });
    const blanks = schedulesOf(buyerList.body).filter(
      (s) => s.direction === "blank",
    );
    record(
      "AUTH",
      "A1b",
      "buyer-list-has-blank",
      buyerList.status === 200 && blanks.length > 0,
      `status=${buyerList.status} blanks=${blanks.length}`,
    );
    const scheduleId = blanks[0]?.linkId ?? DUMMY_ID;

    // §8.A.2 — Targeted vendor sees + downloads the blank → 200 with bytes.
    const vendorList = await call(
      `/api/v1/manufacturer/rfqs/${rfqId}/schedules`,
      { cookie: mfrCookie },
    );
    const vendorRows = schedulesOf(vendorList.body);
    record(
      "AUTH",
      "A2a",
      "vendor-list-has-blank",
      vendorList.status === 200 &&
        vendorRows.some((s) => s.linkId === scheduleId),
      `status=${vendorList.status} rows=${vendorRows.length}`,
    );
    const vendorDownload = await call(
      `/api/v1/manufacturer/rfqs/${rfqId}/schedules/${scheduleId}/download`,
      { cookie: mfrCookie },
    );
    record(
      "AUTH",
      "A2b",
      "vendor-blank-download",
      vendorDownload.status === 200 &&
        vendorDownload.bytes > 0 &&
        (vendorDownload.contentType.includes("pdf") ||
          vendorDownload.contentType.includes("octet-stream")),
      `status=${vendorDownload.status} ct=${vendorDownload.contentType.replace(
        /\s+/g,
        "",
      )} bytes=${vendorDownload.bytes}`,
    );

    // §8.A.3 — Vendor uploads a completed schedule (allowlisted type) → 201.
    const vendorUpload = await call(
      `/api/v1/manufacturer/rfqs/${rfqId}/schedules`,
      { method: "POST", cookie: mfrCookie, form: pdfForm("completed.pdf") },
    );
    record(
      "AUTH",
      "A3a",
      "vendor-upload-completed",
      vendorUpload.status === 201,
      `status=${vendorUpload.status} bytes=${vendorUpload.bytes}`,
    );

    // §8.A.4 — Buyer sees the completion, tagged by vendor, and downloads it.
    const buyerList2 = await call(`/api/v1/quotes/${rfqId}/schedules`, {
      cookie: ownerCookie,
    });
    const completed = schedulesOf(buyerList2.body).filter(
      (s) => s.direction === "completed",
    );
    record(
      "AUTH",
      "A4a",
      "buyer-list-has-completed",
      buyerList2.status === 200 && completed.some((s) => !!s.manufacturerName),
      `status=${buyerList2.status} completed=${completed.length}`,
    );
    const completedDocId = completed[0]?.docId ?? DUMMY_ID;
    const buyerDownload = await call(
      `/api/v1/doc-register/${completedDocId}/download?projectId=${encodeURIComponent(
        projectId,
      )}`,
      { cookie: ownerCookie },
    );
    record(
      "AUTH",
      "A4b",
      "buyer-download-completed",
      buyerDownload.status === 200 && buyerDownload.bytes > 0,
      `status=${buyerDownload.status} bytes=${buyerDownload.bytes}`,
    );

    // §8.A.5 — Non-targeted vendor cannot download the blank → 404 (never 200/500).
    // `nonTargetMfrCookie` now resolves from FIXTURE, so the else-branch is a
    // backstop for a hostile/blanked override, not a path a normal run takes.
    // The load-bearing check is the executed-count post-condition below.
    if (nonTargetMfrCookie) {
      const negative = await call(
        `/api/v1/manufacturer/rfqs/${rfqId}/schedules/${scheduleId}/download`,
        { cookie: nonTargetMfrCookie },
      );
      record(
        "AUTH",
        "A5a",
        "nontarget-vendor-download-404",
        negative.status === 404,
        `status=${negative.status} bytes=${negative.bytes}`,
      );
    } else {
      console.log(
        "SKIP  [§8.A#5] non-targeted-vendor negative — EBATT_333_NONTARGET_MFR_COOKIE resolved blank.",
      );
    }
  }

  // SUMMARY is the last stdout write in EVERY path; epilogues below go to
  // stderr so a transcript's terminal stdout line is always this one.
  console.log(
    `EBATT-333 SUMMARY mode=${REQUIRE_AUTH ? "required" : "optional"} ` +
      `unauth=${unauth.passed}/${unauth.passed + unauth.failed} ` +
      `auth=${auth.passed}/${auth.passed + auth.failed} ` +
      `executed=${auth.passed + auth.failed}/${AUTH_ASSERTIONS_EXPECTED} ` +
      `failed=${failures.length}`,
  );

  if (REQUIRE_AUTH) {
    const executed = auth.passed + auth.failed;
    if (executed !== AUTH_ASSERTIONS_EXPECTED) {
      console.error(
        `EBATT-333 REQUIRED-MODE FAIL executed=${executed} ` +
          `expected=${AUTH_ASSERTIONS_EXPECTED} — the authenticated §8.A block ` +
          `did not evaluate every assertion; a skipped assertion is not a pass.`,
      );
      process.exit(1);
    }
  }

  if (failures.length > 0) {
    console.error(`[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
}

void main();
