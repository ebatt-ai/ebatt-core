/**
 * EBATT-783 §8.A Runtime Acceptance — "Request quote" from a calculator carries the project and the
 * sizing (walkthrough Q3).
 *
 * Why: useRequestQuote posted sourceType, sourceDataJson, title, projectId and standardSystemId only,
 * and createQuoteRequest stores chemistry, system_voltage and min_capacity_ah from top-level fields
 * only, so every calculator RFQ landed with the three columns null, and no IEEE 485 / H2 calculator
 * passed the project it held. The hook now builds its body with src/lib/quotes/calculator-quote-body.ts;
 * this probe posts bodies from the same builder to a real opennext/workerd preview and reads them back.
 *
 * Default legs (browser-free; each prints `PASS  RA-783x` / `FAIL  RA-783x`; exit 1 on any FAIL):
 *   RA-783a  POST /api/v1/projects { name: "RA-783 project" } → 201 with a UUID (project A).
 *   RA-783b  the body from a 125 V VRLA 137 Ah ieee485 source, project A → stored VRLA / 125 / 137 / A.
 *   RA-783c  chemistry "lead-carbon" → no chemistry key; 201; stored null / 125 / 137 / A.
 *   RA-783d  falsifier: RA-783c's body with chemistry "lead-carbon" sent → 400 validation_error; no
 *            row with that title in GET /api/v1/quotes?limit=100.
 *   RA-783e  voltage 120.5, no project → no systemVoltage or projectId key; stored VRLA / null / 137 / null.
 *   RA-783f  h2_venting NiCad → chemistry only (amendment 2); stored NiCd / null / null / A.
 *   RA-783g  dcsc_configurator → voltage only, never the design-aid capacity (ADR-017 (e.4)).
 *   RA-783h  hybrid_calculator, no project → bus voltage only; stored null / 48 / null / null.
 *   RA-783i  GET /projects/A → 200; quotes-card and RA-783b's title; not RA-783e's or RA-783h's title.
 *
 * What the default legs do not prove (amendment 5): that a calculator page calls the builder with its
 * project. Unit tests 10 and 14–21 and the browser legs RA-783B1–B3 (Q3_BROWSER=1, tester-run,
 * scripts/lib/ebatt-783-browser-legs.ts) prove that.
 *
 * Never self-skips: a missing E2E_SESSION_COOKIE fails every leg, and a leg whose prerequisite
 * (project A, or RA-783b's id) is missing fails and names it. Isolation: the probe creates its own
 * project and RFQs and never writes E2E_PROJECT_ID; titles carry a per-run token. Every request uses
 * probeFetch with retries: 0. No Origin header is sent. FAIL details carry status, error type and
 * field values only, never a response body.
 *
 * Usage (local D1 seeded with scripts/seed-runtime-acceptance-e2e.ts, `npm run preview -- --port 8788`):
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-783-calculator-rfq-sizing
 *   Q3_BROWSER=1 PW_CHANNEL=chrome BASE_URL=http://localhost:8788 npm run verify -- ebatt-783-calculator-rfq-sizing
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { DCSC_RFQ_SOURCE, IEEE485_RFQ_SOURCE } from "./lib/rfq-premises";
import { BROWSER_LEG_IDS, runBrowserLegs } from "./lib/ebatt-783-browser-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { buildCalculatorQuoteBody, type CalculatorQuoteBody } from "../src/lib/quotes/calculator-quote-body";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.Q3_BROWSER === "1";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const QUOTE_LIST_LIMIT = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUOTES_PATH = "/api/v1/quotes";
/** Per-run token: a rerun against the same D1 can never match an earlier run's rows. */
const RUN = Date.now().toString(36);

const IEEE125 = { ...IEEE485_RFQ_SOURCE, systemVoltage: 125, requiredCapacityAh: 137 };
const H2_SOURCE = {
  calculationType: "h2_venting",
  batteryType: "NiCad",
  numCells: 24,
  batteryCapacity: 200,
  chargingMethod: "Float",
  roomDimensions: { length: 6, width: 4, height: 3 },
  ventilationType: "natural",
  calculationResult: null,
};
const DCSC_SOURCE = { ...DCSC_RFQ_SOURCE, nominalBatteryVoltage: 125, optimumBatteryCapacityAh: 176 };
/** Hand-built: the probe cannot import the "use client" hook module's serializeHybridSourceData. */
const HYBRID_SOURCE = {
  calculationType: "hybrid_calculator",
  topologyId: 3,
  topologyName: "RA-783 topology",
  systemVoltage: 48,
  batteryCapacityKwh: 10,
  estimatedAnnualCycles: 300,
  averageDOD: 0.5,
  simulationId: "ra-783h",
  simulationSummary: {},
};

const DEFAULT_LEG_IDS = ["783a", "783b", "783c", "783d", "783e", "783f", "783g", "783h", "783i"];
const title = (leg: string): string => `RA-${leg} ${RUN}`;

const probe = createProbe("EBATT-783");

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
  text: string;
}

/** The four routing columns as GET /api/v1/quotes/<id> returns them; null = column null / key absent. */
interface Routing {
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  projectId: string | null;
}
const ROUTING_KEYS = ["chemistry", "systemVoltage", "minCapacityAh", "projectId"] as const;

/** One request as the fixture user; a non-JSON body (an HTML page) leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-783 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML page or an error page: legs assert on the status or the raw text instead.
    json = null;
  }
  return { status: res.status, json, text: res.text };
}

/** The body useRequestQuote posts for `source` (spec §8.A `sizing(source)`). */
function sizing(sourceType: string, source: object, leg: string, projectId?: string): CalculatorQuoteBody {
  return buildCalculatorQuoteBody({ sourceType, sourceDataJson: JSON.stringify(source), title: title(leg), projectId });
}

/** Checks the wire body: a key is present and equal when `want` holds a value, absent when null. */
function wireVerdict(body: CalculatorQuoteBody, want: Routing): LegVerdict {
  const wire = JSON.parse(JSON.stringify(body)) as Json;
  for (const key of ROUTING_KEYS) {
    if (want[key] === null) {
      if (key in wire) return `body carries ${key}=${String(wire[key])}, expected no key`;
    } else if (wire[key] !== want[key]) {
      return `body ${key}=${String(wire[key])}, expected ${String(want[key])}`;
    }
  }
  return null;
}

/** GET the stored row and compare its four routing fields. */
async function storedVerdict(id: string, want: Routing): Promise<LegVerdict> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(id)}`);
  const quote = r.json?.result?.quote;
  if (r.status !== HTTP_OK || !quote) return `GET quote ${id} → ${r.status}`;
  for (const key of ROUTING_KEYS) {
    const got = quote[key] ?? null;
    if (got !== want[key]) return `stored ${key}=${String(got)}, expected ${String(want[key])}`;
  }
  return null;
}

/**
 * One sizing leg: check the built body, POST it (201), read the row back. Returns the quote id when
 * the leg passed, so a later leg can depend on it.
 */
async function sizingLeg(leg: string, body: CalculatorQuoteBody, want: Routing): Promise<string> {
  let created = "";
  await probe.leg(leg, async (): Promise<LegVerdict> => {
    const wire = wireVerdict(body, want);
    if (wire) return wire;
    const r = await call("POST", QUOTES_PATH, body);
    const id = r.json?.result?.id;
    if (r.status !== HTTP_CREATED || typeof id !== "string") {
      return `POST quote → ${r.status} ${String(r.json?.error?.type ?? "")}`;
    }
    const stored = await storedVerdict(id, want);
    if (!stored) created = id;
    return stored;
  });
  return created;
}

/** RA-783d: the falsifier. The schema refuses the unmapped chemistry and stores nothing. */
async function falsifierLeg(a: string): Promise<void> {
  await probe.leg("783d", async (): Promise<LegVerdict> => {
    const body = { ...sizing("ieee485_calculator", { ...IEEE125, chemistry: "lead-carbon" }, "783d", a), chemistry: "lead-carbon" };
    const r = await call("POST", QUOTES_PATH, body);
    if (r.status !== HTTP_BAD_REQUEST) return `bad-chemistry POST → ${r.status}, expected 400`;
    const type = r.json?.error?.type;
    if (type !== "validation_error") return `error.type ${String(type)}, expected validation_error`;
    const list = await call("GET", `${QUOTES_PATH}?limit=${QUOTE_LIST_LIMIT}`);
    const quotes: Json[] | undefined = list.json?.result?.quotes;
    if (list.status !== HTTP_OK || !Array.isArray(quotes)) return `GET quotes list → ${list.status}`;
    const stored = quotes.filter((q) => q.title === title("783d")).length;
    return stored === 0 ? null : `${stored} row(s) titled "${title("783d")}" stored`;
  });
}

/** RA-783i: project A's page lists RA-783b's RFQ and not the two unlinked ones. */
async function projectPageLeg(a: string, linkedId: string): Promise<void> {
  await probe.leg("783i", async (): Promise<LegVerdict> => {
    if (!linkedId) return "prerequisite RA-783b (the linked RFQ) failed";
    const r = await call("GET", `/projects/${encodeURIComponent(a)}`);
    if (r.status !== HTTP_OK) return `GET /projects/A → ${r.status}`;
    if (!r.text.includes('data-testid="quotes-card"')) return "HTML has no quotes-card";
    if (!r.text.includes(title("783b"))) return `HTML does not hold "${title("783b")}"`;
    for (const leg of ["783e", "783h"]) {
      if (r.text.includes(title(leg))) return `HTML holds the unlinked "${title(leg)}"`;
    }
    return null;
  });
}

/** RA-783a–i. Returns project A and RA-783b's quote id ("" when the leg failed). */
async function defaultLegs(): Promise<{ a: string; linkedId: string }> {
  let a = "";
  await probe.leg("783a", async (): Promise<LegVerdict> => {
    const r = await call("POST", "/api/v1/projects", { name: "RA-783 project" });
    const id = r.json?.result?.project?.id;
    if (r.status !== HTTP_CREATED) return `POST project → ${r.status}`;
    if (typeof id !== "string" || !UUID_RE.test(id)) return `result.project.id is not a UUID: ${String(id)}`;
    a = id;
    return null;
  });

  const noA = "prerequisite RA-783a (project A) failed";
  let linkedId = "";
  if (a) {
    linkedId = await sizingLeg("783b", sizing("ieee485_calculator", IEEE125, "783b", a), {
      chemistry: "VRLA", systemVoltage: 125, minCapacityAh: 137, projectId: a,
    });
    await sizingLeg("783c", sizing("ieee485_calculator", { ...IEEE125, chemistry: "lead-carbon" }, "783c", a), {
      chemistry: null, systemVoltage: 125, minCapacityAh: 137, projectId: a,
    });
    await falsifierLeg(a);
  } else {
    for (const id of ["783b", "783c", "783d"]) probe.fail(id, noA);
  }

  await sizingLeg("783e", sizing("ieee485_calculator", { ...IEEE125, systemVoltage: 120.5 }, "783e"), {
    chemistry: "VRLA", systemVoltage: null, minCapacityAh: 137, projectId: null,
  });

  if (a) {
    await sizingLeg("783f", sizing("h2_venting_calculator", H2_SOURCE, "783f", a), {
      chemistry: "NiCd", systemVoltage: null, minCapacityAh: null, projectId: a,
    });
    await sizingLeg("783g", sizing("dcsc_configurator", DCSC_SOURCE, "783g", a), {
      chemistry: null, systemVoltage: 125, minCapacityAh: null, projectId: a,
    });
  } else {
    for (const id of ["783f", "783g"]) probe.fail(id, noA);
  }

  await sizingLeg("783h", sizing("hybrid_calculator", HYBRID_SOURCE, "783h"), {
    chemistry: null, systemVoltage: 48, minCapacityAh: null, projectId: null,
  });

  if (a) await projectPageLeg(a, linkedId);
  else probe.fail("783i", noA);
  return { a, linkedId };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-783 calculator RFQ sizing against ${BASE_URL}${BROWSER ? " (Q3_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of BROWSER ? [...DEFAULT_LEG_IDS, ...BROWSER_LEG_IDS] : DEFAULT_LEG_IDS) probe.fail(id, detail);
    return;
  }
  const { a, linkedId } = await defaultLegs();
  if (!BROWSER) {
    console.log("NOTE  RA-783B1..B3 skipped: set Q3_BROWSER=1 (Tester; needs Chromium) to run the browser legs");
    return;
  }
  await runBrowserLegs(probe, { baseUrl: BASE_URL, session: SESSION, projectId: a, draftId: linkedId });
}

main()
  .catch((err: unknown) => probe.fail("783-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
