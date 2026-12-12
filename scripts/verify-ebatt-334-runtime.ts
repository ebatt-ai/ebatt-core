/**
 * EBATT-334 §8.A runtime acceptance — browser-free, dispatch-safe live-edge probe.
 *
 * EBATT-334 shipped the vendor→buyer document loop (Sprints 1–3: filing primitive,
 * the authenticated `POST /api/v1/manufacturer/rfqs/{id}/documents` upload route,
 * and the vendor response-form attach UI) plus, in Sprint 4, the buyer-facing
 * Quotes Project column + `?projectId=` filter and the detail "View in Workspace"
 * link. This probe proves the shipped edge in seconds with NO local build —
 * deliberately avoiding the heavyweight `opennextjs-cloudflare build` /
 * `npm run preview:local` that has repeatedly exceeded the dispatch window and
 * false-halted this class of program (ebatt #333, iwo-dbos #35).
 *
 * ALWAYS-RUN (unauthenticated) block — the IN-DISPATCH gate. Disproves the
 * drawings-500 / live-Worker-500 class on the deployed edge: both surfaces run
 * their auth gate BEFORE any param validation or D1/R2 access, so an
 * unauthenticated request is 401 (never 500):
 *   1. GET  /api/v1/quotes?projectId={uuid}                      → 401  (§8.A#3 floor)
 *   2. POST /api/v1/manufacturer/rfqs/{id}/documents (multipart) → 401  (§8.A#1 floor)
 * For each, we ALSO assert `status !== 500` explicitly (the regression label).
 *
 * AUTHENTICATED §8.A block — the full vendor→buyer round-trip (SPEC §8.A), four
 * assertions. EBATT-402 changed only WHEN it runs and HOW it reports; no
 * assertion predicate and no request was altered.
 *
 *   - Credentials resolve from the ebatt-333 seed's exported `FIXTURE` by
 *     default, so a seeded preview needs no credential variables at all. The
 *     import is inert: that module runs `main()` only when `process.argv[1]`
 *     matches its own filename.
 *   - The `EBATT_334_*` variables below remain overrides, honoured only when
 *     non-blank (a declared-but-unset CI `env:` key arrives as "", which is not
 *     nullish — the same trap `scripts/lib/probe-fetch.ts` documents for
 *     PROBE_TIMEOUT_MS):
 *       EBATT_334_OWNER_COOKIE    = 'ebatt_session=<buyer session id>'
 *       EBATT_334_MFR_COOKIE      = 'ebatt_mfr_session=<vendor matched to the RFQ>'
 *       EBATT_334_RFQ_ID          = <quote_requests.id, project-linked & matched>
 *       EBATT_334_PROJECT_ID      = <project_contexts.id> (the RFQ's project)
 *       EBATT_334_ORPHAN_RFQ_ID   = <quote_requests.id with project_id NULL, matched>
 *   - The block runs when required mode is on OR when explicit credentials were
 *     supplied. Required mode is opt-in (EBATT_334_REQUIRE_AUTH=1) so the
 *     deployed-edge invocation keeps today's unauthenticated-only behaviour and
 *     production is never probed with fixture sessions. As of EBATT-403 the
 *     `ebatt-269-runtime` job in .github/workflows/e2e-runtime-acceptance.yml
 *     invokes this probe with
 *     EBATT_334_REQUIRE_AUTH=1, so all 4 authenticated assertions must be
 *     evaluated or the run exits 1 — an assertion that did not run is not a pass.
 *
 * Seed a target with `tsx scripts/seed-runtime-acceptance-e2e.ts` then
 * `tsx scripts/seed-ebatt-333-schedules-e2e.ts` against a --local D1 paired
 * with `npm run preview:local`, then point BASE_URL at that preview. (That seed
 * owns the vendor principals and the orphan RFQ this probe needs; there is no
 * ebatt-334 seed.)
 *
 * Log grammar (ASCII, one line per assertion, greppable with '^EBATT-334 '):
 *   EBATT-334 UNAUTH <id> <slug>: <PASS|FAIL> <detail>
 *   EBATT-334 AUTH <id> <slug>: <PASS|FAIL> <detail>
 *   EBATT-334 SUMMARY mode=<required|optional> unauth=<p>/<t> auth=<p>/<t> executed=<n>/<n> failed=<n>
 * The `§` character appears in the human header and skip-notice lines, never in
 * one of these. SUMMARY is the last stdout line in every path; failure
 * epilogues go to stderr.
 *
 * Usage:
 *   BASE_URL=https://ebatt.ai npm run verify:runtime:vendor-docs           # unauth block (default)
 *   EBATT_334_REQUIRE_AUTH=1 BASE_URL=http://localhost:8788 \
 *     npm run verify:runtime:vendor-docs                                  # + authenticated §8.A
 *
 * Exit 0 = all evaluated assertions pass; exit 1 = a failure, or (required
 * mode) an authenticated assertion that never ran.
 */

import { probeFetch } from "./lib/probe-fetch";
// The vendor principals and the orphan RFQ this probe needs are owned by the
// ebatt-333 seed (EBATT-399 folded both onto the shared RA identity); there is
// no ebatt-334 seed. The import is inert — that module runs main() only when
// process.argv[1] matches its own filename.
import { FIXTURE } from "./seed-ebatt-333-schedules-e2e";

const BASE_URL = process.env.BASE_URL ?? "https://ebatt.ai";

/**
 * Required mode. When set to "1" the authenticated §8.A block MUST execute
 * every assertion; a shortfall — for any reason — exits 1. Opt-in so that the
 * deployed-edge invocation (BASE_URL=https://ebatt.ai) keeps its current
 * unauthenticated-only behaviour.
 */
const REQUIRE_AUTH = process.env.EBATT_334_REQUIRE_AUTH === "1";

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
const AUTH_ASSERTIONS_EXPECTED = 4;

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
  // #557: bounded, and NON-RETRYING — the vendor-document POST creates a
  // doc_register row, so it is not idempotent (probe-fetch SPEC §4.3).
  // `init.form` passes through RequestInit untouched, so the runtime still sets
  // the multipart boundary itself.
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: init?.method ?? "GET", headers, body: init?.form },
    { label: `§8.A ebatt-334 ${init?.method ?? "GET"} ${path}` },
  );
  let body: unknown = null;
  try {
    // One buffered read, two views (EBATT-398): parse the text we already have
    // rather than making a second pass over a consumed stream.
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    body,
    bytes: res.bytes,
  };
}

/** A minimal, valid single-page PDF as multipart form fields. */
function pdfForm(name: string): FormData {
  const pdfBytes = new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF",
  );
  const fd = new FormData();
  fd.set("file", new Blob([pdfBytes], { type: "application/pdf" }), name);
  fd.set("docCategory", "VENDOR_CALC_IEEE485");
  return fd;
}

interface QuoteListItem {
  id: string;
  projectId: string | null;
  projectName: string | null;
}

/** Read `body.result.quotes` from the /api/v1/quotes envelope (apiSuccess shape). */
function quotesOf(body: unknown): QuoteListItem[] {
  const result = (body as { result?: { quotes?: QuoteListItem[] } })?.result;
  return result?.quotes ?? [];
}

interface Tally {
  passed: number;
  failed: number;
}

const unauth: Tally = { passed: 0, failed: 0 };
const auth: Tally = { passed: 0, failed: 0 };
const failures: string[] = [];

/** Emit one stable line and tally it. `detail` is printed on pass and fail, and
 *  must stay a newline-free ASCII scalar set so `grep '^EBATT-334 '` keeps
 *  yielding exactly one line per assertion. */
function record(
  block: "UNAUTH" | "AUTH",
  id: string,
  slug: string,
  ok: boolean,
  detail: string,
): void {
  console.log(
    `EBATT-334 ${block} ${id} ${slug}: ${ok ? "PASS" : "FAIL"} ${detail}`,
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
    `[§8.A] EBATT-334 vendor-docs + quotes-project runtime acceptance against ${BASE_URL}`,
  );

  // --- ALWAYS-RUN: unauthenticated 401-not-500 on the two live surfaces ---
  recordUnauth(
    "U1a",
    "U1b",
    "get-quotes-by-project",
    await call(`/api/v1/quotes?projectId=${DUMMY_ID}`),
  );
  recordUnauth(
    "U2a",
    "U2b",
    "post-mfr-documents",
    await call(`/api/v1/manufacturer/rfqs/${DUMMY_ID}/documents`, {
      method: "POST",
      form: pdfForm("vendor-calc.pdf"),
    }),
  );

  // --- AUTHENTICATED: full §8.A vendor→buyer round-trip ---
  // Credentials resolve from FIXTURE; the env vars remain non-blank overrides.
  const ownerCookie =
    envOverride("EBATT_334_OWNER_COOKIE") ??
    `ebatt_session=${FIXTURE.ownerSessionId}`;
  const mfrCookie =
    envOverride("EBATT_334_MFR_COOKIE") ??
    `ebatt_mfr_session=${FIXTURE.targetedMfrSessionId}`;
  const rfqId = envOverride("EBATT_334_RFQ_ID") ?? FIXTURE.rfqId;
  const projectId =
    envOverride("EBATT_334_PROJECT_ID") ?? FIXTURE.projectContextId;
  const orphanRfqId =
    envOverride("EBATT_334_ORPHAN_RFQ_ID") ?? FIXTURE.orphanRfqId;

  // Explicit credentials still switch the block on, exactly as they did before
  // EBATT-402 — that is the deployed-edge path an operator uses against a
  // seeded preview without opting into required mode. FIXTURE supplies the
  // VALUES; it does not decide whether the block runs, so the default
  // BASE_URL=https://ebatt.ai invocation stays unauthenticated-only. These are
  // exactly the four variables the pre-EBATT-402 gate required —
  // EBATT_334_ORPHAN_RFQ_ID was never part of it and must not be added.
  const hasExplicitCreds = Boolean(
    envOverride("EBATT_334_OWNER_COOKIE") &&
      envOverride("EBATT_334_MFR_COOKIE") &&
      envOverride("EBATT_334_RFQ_ID") &&
      envOverride("EBATT_334_PROJECT_ID"),
  );
  const runAuth = REQUIRE_AUTH || hasExplicitCreds;

  if (!runAuth) {
    console.log(
      "SKIP  authenticated §8.A round-trip — set EBATT_334_REQUIRE_AUTH=1 to " +
        "run it against a seeded preview using the ebatt-333 seed's own " +
        "fixtures, or supply EBATT_334_OWNER_COOKIE / EBATT_334_MFR_COOKIE / " +
        "EBATT_334_RFQ_ID / EBATT_334_PROJECT_ID explicitly (+ " +
        "EBATT_334_ORPHAN_RFQ_ID for the negative step). " +
        "See scripts/seed-ebatt-333-schedules-e2e.ts.",
    );
  } else {
    if (REQUIRE_AUTH) {
      // Armed marker, NOT one of the tallied assertions — never route it
      // through record(), or the executed count reads 5 and required mode
      // fails every run.
      console.log(
        "EBATT-334 AUTH A0a required-mode-armed: PASS " +
          `expected=${AUTH_ASSERTIONS_EXPECTED}`,
      );
    }

    // §8.A#1 — vendor upload files into the buyer's project → 201 (not 500).
    const upload = await call(
      `/api/v1/manufacturer/rfqs/${rfqId}/documents`,
      { method: "POST", cookie: mfrCookie, form: pdfForm("ieee485-calc.pdf") },
    );
    const uploadDoc = (upload.body as {
      result?: { document?: { docRegisterId?: string; projectId?: string } };
    })?.result?.document;
    record(
      "AUTH",
      "A1a",
      "vendor-upload-filed",
      upload.status === 201 &&
        !!uploadDoc?.docRegisterId &&
        uploadDoc?.projectId === projectId,
      `status=${upload.status} bytes=${upload.bytes} ` +
        `filed=${uploadDoc?.docRegisterId ? 1 : 0} ` +
        `ctxmatch=${uploadDoc?.projectId === projectId ? 1 : 0}`,
    );

    // §8.A#3 — quotes list carries the project + narrows to it.
    const list = await call(
      `/api/v1/quotes?projectId=${encodeURIComponent(projectId)}`,
      { cookie: ownerCookie },
    );
    const quotes = quotesOf(list.body);
    record(
      "AUTH",
      "A2a",
      "quotes-list-scoped-to-project",
      list.status === 200 &&
        quotes.length > 0 &&
        quotes.every((q) => q.projectId === projectId),
      `status=${list.status} rows=${quotes.length}`,
    );
    const named = quotes.filter((q) => !!q.projectName).length;
    record(
      "AUTH",
      "A2b",
      "quote-exposes-project-name",
      named > 0,
      `status=${list.status} rows=${quotes.length} named=${named}`,
    );

    // §8.A#2 — orphan quote is refused cleanly → 422 no_project (never 500).
    // `orphanRfqId` now resolves from FIXTURE, so the else-branch is a backstop
    // for a hostile/blanked override, not a path a normal run takes. The
    // load-bearing check is the executed-count post-condition below.
    if (orphanRfqId) {
      const orphan = await call(
        `/api/v1/manufacturer/rfqs/${orphanRfqId}/documents`,
        { method: "POST", cookie: mfrCookie, form: pdfForm("orphan.pdf") },
      );
      const orphanCode = (orphan.body as {
        error?: { details?: { code?: string } };
      })?.error?.details?.code;
      record(
        "AUTH",
        "A3a",
        "orphan-upload-422-no-project",
        orphan.status === 422 && orphanCode === "no_project",
        `status=${orphan.status} bytes=${orphan.bytes} ` +
          `code=${String(orphanCode ?? "none").replace(/\s+/g, "")}`,
      );
    } else {
      console.log(
        "SKIP  [§8.A#2] orphan-quote negative — EBATT_334_ORPHAN_RFQ_ID resolved blank.",
      );
    }
  }

  // SUMMARY is the last stdout write in EVERY path; epilogues below go to
  // stderr so a transcript's terminal stdout line is always this one.
  console.log(
    `EBATT-334 SUMMARY mode=${REQUIRE_AUTH ? "required" : "optional"} ` +
      `unauth=${unauth.passed}/${unauth.passed + unauth.failed} ` +
      `auth=${auth.passed}/${auth.passed + auth.failed} ` +
      `executed=${auth.passed + auth.failed}/${AUTH_ASSERTIONS_EXPECTED} ` +
      `failed=${failures.length}`,
  );

  if (REQUIRE_AUTH) {
    const executed = auth.passed + auth.failed;
    if (executed !== AUTH_ASSERTIONS_EXPECTED) {
      console.error(
        `EBATT-334 REQUIRED-MODE FAIL executed=${executed} ` +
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
