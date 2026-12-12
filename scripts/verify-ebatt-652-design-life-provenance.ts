/**
 * EBATT-652 §8.A Runtime Acceptance — the design-life warning after a Design Studio save.
 *
 * Proven on a REAL Workers preview with local D1, not a vitest mock. This probe proves the DATA
 * each surface renders from on workerd: a stored 20-year requirement (spec provenance) round-trips
 * through GET /api/v1/projects/{id} into the exact shape the Studio hook reads; a 12-year catalogue
 * battery against it yields the warning text naming both values; a 25-year battery yields none; and
 * the layout PATCH stays 2xx (D2: the requirement never blocks a save). It does NOT prove the React
 * rendering of the status line or the A3 capture — T20/T21/T22 cover those under jsdom.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-652<x>` / `FAIL  RA-652<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the floor,
 * so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an absent requirement:
 * every leg is printed as FAIL and the probe exits 1.
 *
 * ISOLATION. The probe creates its OWN project and never writes to the shared `E2E_PROJECT_ID`.
 *
 * MUTATING. Every direct call uses `probeFetch` with `retries: 0`. `fetchBatteryDesignLife` is handed
 * an `authedFetch` wrapper over the global fetch (it takes a browser-style fetch, not a ProbeResponse).
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        npx tsx scripts/seed-ebatt-522-design-life-unranked-e2e.ts
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-652-design-life-provenance
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  designLifeSaveWarning,
  fetchBatteryDesignLife,
  storedDesignLife,
} from "../src/lib/project-context/design-life";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const SOURCE = "spec:ra-652-fixture";
const SHORT_BATTERY = "5220001"; // EBATT522-SHORT-12Y (12 years)
const LONG_BATTERY = "5220002"; // EBATT522-LONG-25Y (25 years)

type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-652a", "owner creates its own project"],
  ["RA-652b", "POST requirements stores a 20-year design life with spec provenance"],
  ["RA-652c", "GET returns the stored 20 and its source in the shape the Studio hook reads"],
  ["RA-652d", "the layout PATCH is 2xx with the requirement stored (D2: it never blocks)"],
  ["RA-652e", "the 12-year catalogue battery warns against the stored 20, naming both values"],
  ["RA-652f", "control: the 25-year battery yields no warning"],
  ["RA-652g", "a user-source re-write to 15 changes the warning value and label"],
  ["RA-652h", "an unauthenticated battery lookup is null and does not throw"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** A browser-style fetch over the preview: prefixes BASE_URL, optionally sends the session cookie,
 *  and drops the browser-only `cache`/`credentials` init keys before calling Node's fetch. */
function makeFetch(withCookie: boolean): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { cache: _cache, credentials: _credentials, ...rest } = init ?? {};
    const headers = new Headers(rest.headers);
    if (withCookie) headers.set("cookie", `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`);
    return fetch(`${BASE_URL}${String(input)}`, { ...rest, headers });
  }) as typeof fetch;
}

const authedFetch = makeFetch(true);
const anonFetch = makeFetch(false);

async function call(
  leg: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`,
  };
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-652 ${leg}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status/shape it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

/** Runs one leg; a thrown probeFetch timeout becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const reqPath = (id: string): string => `/api/v1/projects/${id}/requirements`;
const projPath = (id: string): string => `/api/v1/projects/${id}`;

async function getProject(id: string): Promise<Json | null> {
  const res = await call("RA-652", "GET", projPath(id));
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

async function runFull(): Promise<void> {
  let projectId = "";

  await leg("RA-652a", async () => {
    const res = await call("RA-652a", "POST", "/api/v1/projects", {
      name: `EBATT-652 RA ${new Date().toISOString()}`,
    });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    return [res.status === 201 && projectId !== "", `got ${res.status} — ${res.text}`];
  });
  const noProject: [boolean, string] = [false, "no project (RA-652a failed)"];

  await leg("RA-652b", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-652b", "POST", reqPath(projectId), {
      values: { designLifeYears: 20 }, source: SOURCE,
    });
    const saved: unknown = res.json?.result?.saved;
    const ok = res.status === 200 && Array.isArray(saved) && (saved as string[]).includes("designLifeYears");
    return [ok, `got ${res.status}, saved ${JSON.stringify(saved)} — ${res.text}`];
  });

  await leg("RA-652c", async () => {
    if (!projectId) return noProject;
    const project = await getProject(projectId);
    if (!project) return [false, "GET did not return 200 with a project"];
    const stored = storedDesignLife(project);
    const ok = project.sizingInputs?.designLifeYears === 20
      && isDeepStrictEqual(stored, { years: 20, source: SOURCE });
    return [ok, `sizingInputs ${JSON.stringify(project.sizingInputs)}, stored ${JSON.stringify(stored)}`];
  });

  await leg("RA-652d", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-652d", "PATCH", projPath(projectId), {
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    return [
      res.status >= 200 && res.status < 300 && res.json?.success === true,
      `got ${res.status} — ${res.text}`,
    ];
  });

  await leg("RA-652e", async () => {
    if (!projectId) return noProject;
    const project = await getProject(projectId);
    if (!project) return [false, "GET did not return 200 with a project"];
    const battery = await fetchBatteryDesignLife(SHORT_BATTERY, authedFetch);
    if (!battery) return [false, `battery ${SHORT_BATTERY} lookup returned null`];
    const warning = designLifeSaveWarning(storedDesignLife(project), battery);
    const ok = battery.designLifeYears === 12
      && battery.name.includes("EBATT522-SHORT-12Y")
      && warning !== null
      && warning.includes("design life 12 years")
      && warning.includes("20-year design-life requirement")
      && warning.includes("(from the spec)");
    return [ok, `battery ${JSON.stringify(battery)}, warning ${JSON.stringify(warning)}`];
  });

  await leg("RA-652f", async () => {
    if (!projectId) return noProject;
    const project = await getProject(projectId);
    if (!project) return [false, "GET did not return 200 with a project"];
    const battery = await fetchBatteryDesignLife(LONG_BATTERY, authedFetch);
    if (!battery) return [false, `battery ${LONG_BATTERY} lookup returned null`];
    const warning = designLifeSaveWarning(storedDesignLife(project), battery);
    const ok = battery.designLifeYears === 25 && warning === null;
    return [ok, `battery ${JSON.stringify(battery)}, warning ${JSON.stringify(warning)}`];
  });

  await leg("RA-652g", async () => {
    if (!projectId) return noProject;
    const write = await call("RA-652g", "POST", reqPath(projectId), {
      values: { designLifeYears: 15 }, source: "user",
    });
    if (write.status !== 200) return [false, `requirements POST got ${write.status} — ${write.text}`];
    const project = await getProject(projectId);
    if (!project) return [false, "GET did not return 200 with a project"];
    const battery = await fetchBatteryDesignLife(SHORT_BATTERY, authedFetch);
    if (!battery) return [false, `battery ${SHORT_BATTERY} lookup returned null`];
    const warning = designLifeSaveWarning(storedDesignLife(project), battery);
    const ok = warning !== null
      && warning.includes("15-year design-life requirement")
      && warning.includes("(set by you)");
    return [ok, `warning ${JSON.stringify(warning)}`];
  });

  await leg("RA-652h", async () => {
    const battery = await fetchBatteryDesignLife(SHORT_BATTERY, anonFetch);
    return [battery === null, `unauthenticated lookup returned ${JSON.stringify(battery)}`];
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-652 design-life provenance against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-652: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-652 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
