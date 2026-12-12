/**
 * EBATT-963 §8.A Runtime Acceptance — the public issue log at /features/issues.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- issue-log
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-issue-log.ts --seed-only
 *
 *   RA-5020-seed     — the six fixture rows, their source and the throwaway tenant read back.
 *   RA-5020-page     — GET /features/issues?status=all shows only the three visible rows, the
 *                      reviewed detail, the pre-notice line, noindex and the synced count line.
 *   RA-5020-filters  — status=open, status=all&kind=fault and status=open&kind=task slice as ruled.
 *   RA-5020-tab      — GET /features links to /features/issues.
 *   RA-5020-branded  — the fixture host gets 404 and none of the refs, titles or security line.
 *   RA-5020-cleanup  — the seeded rows, source and tenant are gone again.
 *
 * Browser-free, GET-only, seeds only its own fixed rows and deletes them in a finally.
 */
import { request } from "node:http";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");

const SOURCE = "RA5020";
const OWNER = "ra5020-owner";
const REPO = "ra5020-repo";
const PREFIX = "RA5020";
const NOTICE = "2026-06-01T00:00:00Z";
const WATERMARK = "2026-12-09T03:00:00Z";
const BACKLOG = 1;
const TENANT_ID = "ra-issue-log-fixture";
const FIXTURE_HOST = "issue-log-fixture.test";
const SECURITY_LINE = "A security fault goes to security@ebatt.ai, not this list.";
const PRE_NOTICE_LINE = "Sent before we published reports. Title and state only.";

/** The six A5 fixtures: ref, origin, kind, state, visibility, override, detail, shown, opened, closed. */
const ROWS: ReadonlyArray<{
  ref: string;
  title: string;
  origin: string;
  kind: string;
  state: string;
  visibility: string;
  override: string | null;
  detail: string | null;
  detailShown: number;
  opened: string;
  closed: string | null;
}> = [
  { ref: "RA5020-1", title: "RA5020 shown first", origin: "internal", kind: "fault", state: "Done", visibility: "shown", override: null, detail: "RA5020-FIRST-DETAIL-ONLY", detailShown: 1, opened: "2026-12-05T00:00:00Z", closed: "2026-12-06T00:00:00Z" },
  { ref: "RA5020-2", title: "RA5020 shown second", origin: "in-app", kind: "request", state: "Not yet reviewed", visibility: "shown", override: null, detail: "RA5020-SECOND-DETAIL-ONLY", detailShown: 0, opened: "2026-12-04T00:00:00Z", closed: null },
  { ref: "RA5020-3", title: "RA5020 pre notice", origin: "in-app", kind: "task", state: "Accepted", visibility: "shown", override: null, detail: null, detailShown: 0, opened: "2026-01-01T00:00:00Z", closed: null },
  { ref: "RA5020-4", title: "RA5020 held security", origin: "internal", kind: "fault", state: "Logged", visibility: "held_security", override: null, detail: null, detailShown: 0, opened: "2026-12-03T00:00:00Z", closed: null },
  { ref: "RA5020-5", title: "RA5020 held filter", origin: "in-app", kind: "request", state: "Not yet reviewed", visibility: "held_filter", override: null, detail: null, detailShown: 0, opened: "2026-12-03T00:00:00Z", closed: null },
  { ref: "RA5020-6", title: "RA5020 hidden", origin: "internal", kind: "task", state: "Done", visibility: "shown", override: "hide", detail: null, detailShown: 0, opened: "2026-12-02T00:00:00Z", closed: null },
] as const;

const HIDDEN = ROWS.slice(3);

const probe = createProbe("§8.A EBATT-963");

interface HostResponse {
  status: number;
  text: string;
}

type Row = Record<string, unknown>;

const rows = (sql: string): Row[] => runSqlite(sql).map((row) => ({ ...row }));
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

function tableExists(name: string): boolean {
  return count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`) > 0;
}

/** Delete only this probe's rows, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM public_issues WHERE source = ${sqlLit(SOURCE)};
DELETE FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)};
DELETE FROM tenants WHERE id = ${sqlLit(TENANT_ID)};`);
}

function insertRow(row: (typeof ROWS)[number], issueNumber: number): string {
  const override = row.override === null ? "NULL" : sqlLit(row.override);
  const detail = row.detail === null ? "NULL" : sqlLit(row.detail);
  const closed = row.closed === null ? "NULL" : sqlLit(row.closed);
  return `(${sqlLit(row.ref)}, ${sqlLit(SOURCE)}, ${sqlInt(issueNumber)}, ${sqlLit(row.kind)},
   ${sqlLit(row.origin)}, NULL, ${sqlLit(row.title)}, ${detail}, ${sqlInt(row.detailShown)},
   ${sqlLit(row.state)}, ${sqlLit(row.visibility)}, ${override}, ${sqlLit(row.opened)}, ${closed},
   ${sqlLit(row.opened)}, ${sqlLit(`${PREFIX}-hash-${issueNumber}`)})`;
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT OR REPLACE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  (${sqlLit(TENANT_ID)}, ${sqlLit("RA Issue Log Fixture")}, ${sqlLit(FIXTURE_HOST)},
   ${sqlLit("RA Issue Log Fixture Ltd")},
   ${sqlLit("RA Issue Log <ra@issue-log-fixture.test>")}, ${sqlLit("ra@issue-log-fixture.test")},
   ${sqlLit("https://issue-log-fixture.test")}, ${sqlLit("issue-log-fixture.test")},
   ${sqlLit("RA Issue Log")}, ${sqlLit("issue-log-fixture.test")}, 1);
INSERT INTO public_issue_sources (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
VALUES (${sqlLit(SOURCE)}, ${sqlLit(OWNER)}, ${sqlLit(REPO)}, ${sqlLit(PREFIX)}, ${sqlLit(NOTICE)}, ${sqlInt(BACKLOG)}, ${sqlLit(WATERMARK)});
INSERT INTO public_issues
  (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown, state,
   visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
VALUES
  ${ROWS.map((row, index) => insertRow(row, index + 1)).join(",\n  ")};`);
}

async function preflight(): Promise<string | null> {
  try {
    const required = ["public_issue_sources", "public_issues", "tenants"];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (count("SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'") === 0) {
      return "local D1 lacks the ebatt tenant";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  return null;
}

/** One GET that can set the Host header (WHATWG fetch forbids it). Fully buffered. */
function getWithHost(path: string, host: string): Promise<HostResponse> {
  const base = new URL(BASE_URL);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: base.hostname,
        port: base.port,
        path,
        method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" },
      },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

async function get(path: string, label: string): Promise<HostResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, { redirect: "manual" }, {
    timeoutMs: TIMEOUT_MS,
    retries: 0,
    label,
  });
  return { status: res.status, text: res.text };
}

async function seedLeg(): Promise<string | null> {
  const problem = await preflight();
  if (problem !== null) return problem;
  seed();
  if (count(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${sqlLit(SOURCE)}`) !== 6) {
    return "the six fixture rows did not read back from local D1";
  }
  if (count(`SELECT COUNT(*) AS n FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`) !== 1) {
    return "the fixture source did not read back from local D1";
  }
  if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT_ID)}`) !== 1) {
    return "the fixture tenant did not read back from local D1";
  }
  return null;
}

async function pageLeg(): Promise<string | null> {
  const res = await get("/features/issues?status=all", "RA-5020-page GET /features/issues");
  if (res.status !== 200) return `status=${res.status} (expected 200)`;
  const required = [
    "<title>Issue log</title>",
    "Issue log",
    "RA5020-1",
    "RA5020-2",
    "RA5020-3",
    "RA5020-FIRST-DETAIL-ONLY",
    PRE_NOTICE_LINE,
  ];
  const missing = required.filter((needle) => !res.text.includes(needle));
  if (missing.length > 0) return `page body is missing: ${missing.join(", ")}`;
  const forbidden = [
    "RA5020-SECOND-DETAIL-ONLY",
    ...HIDDEN.flatMap((row) => [row.ref, row.title]),
  ];
  const leaked = forbidden.filter((needle) => res.text.includes(needle));
  if (leaked.length > 0) return `page body leaks hidden rows: ${leaked.join(", ")}`;
  if (!/name="robots"[^>]*content="noindex/.test(res.text)) return "the page omits the noindex robots meta";
  if (!/\d+ open · \d+ closed · synced /.test(res.text)) return "the count line is missing its synced segment";
  return null;
}

async function filtersLeg(): Promise<string | null> {
  const open = await get("/features/issues?status=open", "RA-5020-filters status=open");
  if (open.text.includes("RA5020-1")) return "status=open still lists the closed RA5020-1";
  if (!open.text.includes("RA5020-2")) return "status=open omits the open RA5020-2";

  const faults = await get("/features/issues?status=all&kind=fault", "RA-5020-filters kind=fault");
  if (!faults.text.includes("RA5020-1")) return "status=all&kind=fault omits the fault RA5020-1";
  if (faults.text.includes("RA5020-4")) return "status=all&kind=fault leaks the held_security RA5020-4";

  const tasks = await get("/features/issues?status=open&kind=task", "RA-5020-filters kind=task");
  const firstThree = ["RA5020-1", "RA5020-2", "RA5020-3"];
  const present = firstThree.filter((ref) => tasks.text.includes(ref));
  if (present.length !== 1 || present[0] !== "RA5020-3") {
    return `status=open&kind=task shows ${present.join(", ") || "none"} of RA5020-1..3 (expected only RA5020-3)`;
  }
  return null;
}

async function tabLeg(): Promise<string | null> {
  const res = await get("/features", "RA-5020-tab GET /features");
  if (res.status !== 200) return `status=${res.status} (expected 200)`;
  if (!res.text.includes('href="/features/issues"')) return "the /features page does not link to /features/issues";
  return null;
}

async function brandedLeg(): Promise<string | null> {
  const res = await getWithHost("/features/issues?status=all", FIXTURE_HOST);
  if (res.status !== 404) return `status=${res.status} (expected 404)`;
  const leaked = [...ROWS.flatMap((row) => [row.ref, row.title]), SECURITY_LINE]
    .filter((needle) => res.text.includes(needle));
  if (leaked.length > 0) return `the 404 body carries issue-log content: ${leaked.join(", ")}`;
  return null;
}

async function cleanupLeg(): Promise<string | null> {
  cleanup();
  const left =
    count(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${sqlLit(SOURCE)}`)
    + count(`SELECT COUNT(*) AS n FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`)
    + count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(TENANT_ID)}`);
  return left === 0 ? null : `${left} fixture row(s) are still present after DELETE`;
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-963] issue log against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  try {
    const seeded = await probe.leg("5020-seed", seedLeg);
    if (!SEED_ONLY && seeded) {
      await probe.leg("5020-page", pageLeg);
      await probe.leg("5020-filters", filtersLeg);
      await probe.leg("5020-tab", tabLeg);
      await probe.leg("5020-branded", brandedLeg);
    }
  } finally {
    await probe.leg("5020-cleanup", cleanupLeg);
    probe.finish();
  }
}

void main().catch((err: unknown) => {
  probe.fail("5020main", `probe aborted: ${errorText(err)}`);
  probe.finish();
});
