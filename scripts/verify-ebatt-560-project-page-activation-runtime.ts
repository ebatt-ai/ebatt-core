/**
 * EBATT-560 §8.A Runtime Acceptance — opening an owned project page makes it the active project
 * (#1234): the header chip and every top-nav tool (Search, Design Studio, Assistant) bind to it.
 *
 * WHAT CI CAN AND CANNOT PROVE. The activation itself happens in client effects
 * (ActivateProjectOnView → ProjectContextProvider.activate), so only a browser can observe it, and
 * CI's RA runner has no Chromium. The browser-free legs prove the preconditions on workerd:
 *   RA-560a  GET /projects/{B} as the owner → 200 with B's <h1> text: the owned page, with the new
 *            client component in its tree, renders on the edge without a 5xx.
 *   RA-560b  GET /projects/{F} (another user's) and /projects/{U} (no row) → 404, decided by the
 *            segment layout's ownership gate before the page (and so the activator) renders. That
 *            is what makes "a 404 leaves the active project unchanged" true by construction.
 *   RA-560c  GET /api/v1/projects/{B} → 200 with result.project.id === B (the exact request
 *            activate() makes), and GET /api/v1/projects/{F} → 404 for the owner.
 *
 * The behaviour is proven by the opt-in Chromium legs RA-560B1–B4 (ACTIVATION_BROWSER=1;
 * scripts/lib/ebatt-560-activation-browser-leg.ts, part of this artefact). They are Tester-run and
 * MANDATORY for this spec (RA-553B1 precedent): a Tester report without B1–B4 is incomplete.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-560<x>` / `FAIL  RA-560<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. No `.github/ra-floor.json` edit.
 *
 * NEVER SELF-SKIPS. A failed seed prints every leg as FAIL and exits 1. A leg that throws (an
 * unreachable preview, Chromium unavailable) fails that leg only; the later legs still run.
 *
 * REDIRECTS ARE FAILURES. Every request uses `redirect: "manual"` and `retries: 0`, so an auth 307
 * to sign-in is reported as a FAIL, never followed to a 200.
 *
 * FIXTURE. Seeds three project_contexts rows in local D1 (fixed ids, delete-then-insert,
 * idempotent; not deleted afterwards): A and B owned by the runtime-acceptance fixture user, F
 * owned by its non-owner user. U is deleted and never inserted. The owners and the session come
 * from scripts/seed-runtime-acceptance-e2e.ts, which must run first (CI runs it before RA legs).
 *
 * Exit 0 = every leg run passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        npm run preview   # serves BASE_URL (default http://localhost:8788)
 *        npm run verify -- ebatt-560-project-page-activation-runtime
 *        ACTIVATION_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-560-project-page-activation-runtime
 */
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { probeFetch } from "./lib/probe-fetch";
import { activationBrowserLegs, type BrowserLeg } from "./lib/ebatt-560-activation-browser-leg";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BROWSER = process.env.ACTIVATION_BROWSER === "1";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CI_LEGS = ["RA-560a", "RA-560b", "RA-560c"] as const;
const BROWSER_LEGS: readonly BrowserLeg[] = ["RA-560B1", "RA-560B2", "RA-560B3", "RA-560B4"];
type Leg = (typeof CI_LEGS)[number] | BrowserLeg;
const LEGS: readonly Leg[] = BROWSER ? [...CI_LEGS, ...BROWSER_LEGS] : CI_LEGS;
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
/** Characters of a response body quoted in a failure. */
const DETAIL_CHARS = 300;

export const P = {
  a: { id: "560e0000-0000-4000-8000-00000000000a", name: "EBATT-560 Project A", code: "E2E-560A", owner: FIXTURE.userId },
  b: { id: "560e0000-0000-4000-8000-00000000000b", name: "EBATT-560 Project B", code: "E2E-560B", owner: FIXTURE.userId },
  f: { id: "560e0000-0000-4000-8000-00000000000f", name: "EBATT-560 Foreign Project", code: "E2E-560F", owner: FIXTURE.nonOwnerUserId },
} as const;
export const UNKNOWN_ID = "560e0000-0000-4000-8000-0000000000ff";

/** The 553 column subset; the rest take their defaults. */
function seedSql(): string {
  const rows = [P.a, P.b, P.f];
  const ids = [...rows.map((r) => r.id), UNKNOWN_ID].map(sqlText).join(", ");
  const values = rows
    .map((r) => `(${sqlText(r.id)}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(r.owner)}, ${sqlText(r.name)}, 'battery', ${sqlText(r.code)}, 1, '{}')`)
    .join(",\n  ");
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id IN (${ids});
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage, stage_statuses_json)
VALUES
  ${values};
SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${ids});`.trim();
}

/** One owner-cookie GET; never retried, never follows a redirect. */
async function ownerGet(path: string, leg: string): Promise<{ status: number; text: string; location: string | null }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "GET", redirect: "manual", headers: { cookie: COOKIE } },
    { retries: 0, label: `EBATT-560 ${leg} GET ${path}` },
  );
  return { status: res.status, text: res.text, location: res.headers.get("location") };
}

const showRes = (r: { status: number; text: string; location: string | null }): string =>
  `status ${r.status}${r.location ? ` location=${r.location}` : ""} ${r.text.slice(0, DETAIL_CHARS)}`;

/** RA-560a: the owned page renders 200 with B's name. */
async function ra560a(): Promise<string | null> {
  const r = await ownerGet(`/projects/${P.b.id}`, "RA-560a");
  if (r.status !== 200) return showRes(r);
  if (!r.text.includes(P.b.name)) return `200 but the HTML lacks "${P.b.name}": ${r.text.slice(0, DETAIL_CHARS)}`;
  return null;
}

/** RA-560b: a foreign and an unknown id are 404 before the page renders. */
async function ra560b(): Promise<string | null> {
  const problems: string[] = [];
  for (const [key, id] of [["F", P.f.id], ["U", UNKNOWN_ID]] as const) {
    const r = await ownerGet(`/projects/${id}`, "RA-560b");
    if (r.status !== 404) problems.push(`${key}: ${showRes(r)}`);
  }
  return problems.length ? problems.join(" | ") : null;
}

/** RA-560c: the GET activate() makes answers B and refuses F. */
async function ra560c(): Promise<string | null> {
  const b = await ownerGet(`/api/v1/projects/${P.b.id}`, "RA-560c");
  if (b.status !== 200) return `B: ${showRes(b)}`;
  let id: unknown;
  try {
    id = (JSON.parse(b.text) as { result?: { project?: { id?: unknown } } }).result?.project?.id;
  } catch (err) {
    return `B: 200 with a non-JSON body (${reasonOf(err)}): ${b.text.slice(0, DETAIL_CHARS)}`;
  }
  if (id !== P.b.id) return `B: result.project.id ${JSON.stringify(id)}, expected ${P.b.id}`;
  const f = await ownerGet(`/api/v1/projects/${P.f.id}`, "RA-560c");
  if (f.status !== 404) return `F: ${showRes(f)}`;
  return null;
}

function failAll(reason: string): never {
  for (const leg of LEGS) console.log(`FAIL  ${leg} — ${reason}`);
  process.exit(1);
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

/** Runs one leg; a throw or a mismatch prints FAIL. True when the leg passed. */
async function runLeg(leg: Leg, pass: () => string, run: () => Promise<string | null>): Promise<boolean> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  console.log(problem === null ? `PASS  ${leg}  ${pass()}` : `FAIL  ${leg} — ${problem}`);
  return problem === null;
}

async function main(): Promise<void> {
  try {
    const seeded = runSql(seedSql());
    if (Number(seeded[0]?.n) !== 3) failAll(`seed did not leave exactly three fixture rows (${JSON.stringify(seeded)})`);
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }
  const results = [
    await runLeg("RA-560a", () => `GET /projects/${P.b.id} as the owner → 200 with "${P.b.name}": the page with ActivateProjectOnView renders on workerd`, ra560a),
    await runLeg("RA-560b", () => `GET /projects/{foreign} and /projects/{unknown} → 404 before the page renders`, ra560b),
    await runLeg("RA-560c", () => `GET /api/v1/projects/{B} → 200 with result.project.id B; /api/v1/projects/{F} → 404`, ra560c),
  ];
  if (BROWSER) {
    const browser = activationBrowserLegs({
      baseUrl: BASE_URL,
      cookie: { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId },
      a: P.a,
      b: P.b,
      foreignId: P.f.id,
      unknownId: UNKNOWN_ID,
    });
    try {
      for (const leg of BROWSER_LEGS) {
        let detail = "";
        results.push(await runLeg(leg, () => detail, async () => {
          const [ok, d] = await browser.run(leg);
          detail = d;
          return ok ? null : d;
        }));
      }
    } finally {
      await browser.close();
    }
  }
  process.exit(results.every(Boolean) ? 0 : 1);
}

void main();
