/**
 * EBATT-488 §8.A runtime acceptance — browser-free, deterministic gate (#769).
 *
 * `power` on POST /api/v1/calculate/ieee485 is KILOWATTS and the engine
 * multiplies it by 1000 (engine-ieee485.ts:274). A caller who sends watts used
 * to get a 200 carrying a battery ~1000x oversized. Sprint 3 added the guard in
 * src/lib/calculations/shared/schemas.ts:98-144; vitest can only prove it behind
 * a mock. These five legs prove it on a REAL Workers preview, behind safeParse,
 * withAnonHeaders and the anon-quota middleware (drawings-500, #304).
 *
 * The two rejecting legs assert HTTP **400**, never 422: the route calls
 * apiError("validation_error", …) with no explicit status and response.ts:73
 * maps that to 400. `details.issues[].path` is a DOTTED STRING, not an array —
 * route.ts:114 does `i.path.join(".")`.
 *
 * NO COOKIE OF ANY KIND, deliberately. ieee485 allows 3 free anonymous uses
 * (anon-calc-quota.ts:49-51) and the quota is spent BEFORE body parse
 * (route.ts:82-93), but this probe has 5 legs. Each leg arrives with no
 * `ebatt_anon_sid`, so auth-middleware.ts:218 mints a fresh anon id per request
 * and no leg ever sees a 429. Do NOT copy verify-ebatt-363's cookie-forwarding
 * `post()` helper here and do NOT capture `Set-Cookie` — either turns RA-4/RA-5
 * into 429s for a reason unrelated to #769. No `Origin` header either (Node
 * `fetch` sends none, which is what keeps auth-middleware.ts:98 satisfied), and
 * `localhost`, never `127.0.0.1`.
 *
 * Covers the REST route ONLY — no UI surface and not the AI-assistant tool path.
 * Do not word any handoff or as-built to imply otherwise.
 *
 * Run: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-488-power-unit-trap-runtime.ts
 * (CI preview binds 8788; a local `npm run preview` binds 8787 — set BASE_URL.)
 * Exit 0 = every leg passed; exit 1 = at least one failed, with the observation.
 */
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const SYSTEM_VOLTAGE = 48;
/** Substring the backstop message must carry — `${MAX_DERIVED_LOAD_CURRENT_A}`. */
const CEILING_NEEDLE = "20000";

/** One observed HTTP response, already buffered by probeFetch. */
export interface Observed {
  status: number;
  json: unknown;
}

export interface LegSpec {
  /** MUST start with `RA-<n>` — scripts/ra-floor-guard.sh counts `PASS  RA-`. */
  name: string;
  body: Record<string, unknown>;
  expectStatus: number;
  /** null = pass; a human-readable reason = fail. */
  check: (json: unknown) => string | null;
}

interface ErrorEnvelope {
  error?: { type?: unknown; details?: { issues?: unknown } };
}
interface SuccessEnvelope {
  success?: unknown;
  result?: { requiredCellCapacity?: unknown };
}
interface WireIssue {
  path?: unknown;
  message?: unknown;
}

/**
 * The §8.A base payload, field-for-field the shape verify-ebatt-363's VALID_BODY
 * already proves returns 200 on this route. It supplies NONE of the four voltage
 * window inputs on purpose: that is the condition under which a guard placed
 * after the `hasAnyVoltageWindowInput` early return (schemas.ts:157) would
 * silently never fire, so these bodies are themselves the placement regression.
 */
function bodyWithLoad(load: Record<string, unknown>): Record<string, unknown> {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 0.92,
        description: "EBATT-488 §8.A probe load",
        ...load,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: SYSTEM_VOLTAGE,
  };
}

function issuesOf(json: unknown): WireIssue[] {
  const raw = (json as ErrorEnvelope | null)?.error?.details?.issues;
  return Array.isArray(raw) ? (raw as WireIssue[]) : [];
}

/** A validation_error envelope carrying an issue at `path`, optionally quoting `needle`. */
function expectIssueAt(path: string, needle?: string): (json: unknown) => string | null {
  return (json) => {
    const type = (json as ErrorEnvelope | null)?.error?.type;
    if (type !== "validation_error") {
      return `error.type ${JSON.stringify(type)} !== "validation_error"`;
    }
    const all = issuesOf(json);
    const at = all.filter((i) => i.path === path);
    if (at.length === 0) {
      return `no issue at path "${path}" — observed paths ${JSON.stringify(all.map((i) => i.path))}`;
    }
    if (needle !== undefined && !at.some((i) => String(i.message).includes(needle))) {
      return `issue at "${path}" does not quote "${needle}" — ${JSON.stringify(at.map((i) => i.message))}`;
    }
    return null;
  };
}

/** A success envelope; `finiteCapacity` also demands a real number at result.requiredCellCapacity. */
function expectSuccess(finiteCapacity: boolean): (json: unknown) => string | null {
  return (json) => {
    const body = json as SuccessEnvelope | null;
    if (body?.success !== true) {
      return `success !== true — body ${JSON.stringify(body).slice(0, 300)}`;
    }
    if (finiteCapacity && !Number.isFinite(body?.result?.requiredCellCapacity)) {
      return `result.requiredCellCapacity is not a finite number — ${JSON.stringify(body?.result).slice(0, 200)}`;
    }
    return null;
  };
}

export const LEGS: readonly LegSpec[] = [
  {
    // 500 kW at 48 V derives 10416.67 A against a stated 10.42 A — a 1000x
    // disagreement, i.e. the caller meant 500 WATTS. Below the 20 kA ceiling, so
    // this is the cross-check leg, not the backstop leg.
    name: "RA-1 watts-magnitude `power` with a coherent `current` → 400 at loads.0.current",
    body: bodyWithLoad({ power: 500, current: 500 / SYSTEM_VOLTAGE }),
    expectStatus: 400,
    check: expectIssueAt("loads.0.current"),
  },
  {
    // 4800 kW at 48 V derives 100000 A, over the ceiling, so the backstop fires
    // at loads.0.power and the cross-check is skipped (schemas.ts:123).
    name: "RA-2 watts-magnitude `power` over the derived-current ceiling → 400 at loads.0.power",
    body: bodyWithLoad({ power: 4800, current: 100 }),
    expectStatus: 400,
    check: expectIssueAt("loads.0.power", CEILING_NEEDLE),
  },
  {
    name: "RA-3 correct kW `power` with a coherent `current` → 200 with a finite capacity",
    body: bodyWithLoad({ power: 4.8, current: 100 }),
    expectStatus: 200,
    check: expectSuccess(true),
  },
  {
    // `current` key genuinely ABSENT — the optionality the operator ruling names.
    name: "RA-4 correct kW `power` with `current` omitted entirely → 200",
    body: bodyWithLoad({ power: 4.8 }),
    expectStatus: 200,
    check: expectSuccess(false),
  },
  {
    name: "RA-5 correct kW `power` with `current: 0` → 200",
    body: bodyWithLoad({ power: 4.8, current: 0 }),
    expectStatus: 200,
    check: expectSuccess(false),
  },
];

/**
 * PURE. No fetch, no env, no exit — src/__tests__/scripts/ebatt-488-probe-assertions.test.ts
 * feeds it the pre-Sprint-3 observations to prove these legs can go red (§0.4).
 */
export function evaluateLeg(leg: LegSpec, observed: Observed): string | null {
  if (observed.status !== leg.expectStatus) {
    return `expected HTTP ${leg.expectStatus}, got ${observed.status}`;
  }
  return leg.check(observed.json);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-488 public API power unit trap against ${BASE_URL}`);
  const failures: string[] = [];

  for (const leg of LEGS) {
    // retries stay 0: this POST is metered and non-idempotent (probe-fetch §4.3).
    // Headers are content-type ONLY — see the no-cookie note in the docblock.
    const res = await probeFetch(
      `${BASE_URL}${URL_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(leg.body),
      },
      { label: leg.name, retries: 0 },
    );

    let json: unknown = null;
    let parseNote = "";
    try {
      json = JSON.parse(res.text);
    } catch {
      parseNote = `; body was not JSON: ${res.text.slice(0, 200)}`;
    }

    const reason = evaluateLeg(leg, { status: res.status, json });
    const ok = reason === null;
    console.log(`${ok ? "PASS" : "FAIL"}  ${leg.name}${ok ? "" : ` — ${reason}${parseNote}`}`);
    if (!ok) failures.push(leg.name.slice(0, 5).trim());
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`\n[§8.A] EBATT-488 power unit trap: all ${LEGS.length} legs passed.`);
}

// Run only when invoked directly (tsx), NOT when vitest imports LEGS/evaluateLeg.
// A module-scope `void main()` (the 487 shape) would fire five live POSTs and
// possibly process.exit(1) during `npm test`.
if (
  process.argv[1] &&
  /verify-ebatt-488-power-unit-trap-runtime(\.ts)?$/.test(process.argv[1])
) {
  void main().catch((err: unknown) => {
    console.error(
      `EBATT-488 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`,
    );
    process.exit(1);
  });
}
