/**
 * EBATT-BUGFIX-3044 §8.A Runtime Acceptance — the standard label on a real edge.
 *
 * WHAT THIS PROBE PROVES: that a lithium POST to the public calculation route
 * returns `metadata.standard = "LFP-2 (eBatt method, ADR-077)"` and carries the
 * engine's `lithiumSizing` block, while the same loads sent as VRLA return
 * `metadata.standard = "IEEE 485-2020"` and the unchanged `requiredCellCapacity`.
 *
 * WHAT IT DOES NOT PROVE — do not cite it otherwise: it observes the PUBLIC
 * CALCULATION ROUTE only. It never sees the AI result card, the calculator
 * result panel or the PDF; those are React surfaces discharged by the scoped
 * vitest files. The AI card and the calculator panel need their own render
 * tests, not this probe.
 *
 * Quota accounting: both POSTs are cookie-free and neither threads the other's
 * Set-Cookie, so each mints its OWN anon id and spends 1 of that id's own free
 * uses (`ieee485: 3`). `retries` stays at probeFetch's default 0: a retry would
 * burn a second free use of the same id and could turn a 200 into a 429 that
 * RA-3044a must never see.
 *
 * The VRLA case is the shipped 500 W / 480 min / 48 V production case pinned at
 * 120 Ah by src/__tests__/calculations/ieee485-characterization.test.ts:108-112.
 * That literal is frozen: a preview that disagrees is an engine regression, not
 * a probe to edit (EBATT-485 probe convention).
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ieee485-standard-label-runtime.ts
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** 8788 is the port the RA job starts the preview on (`-- --port 8788`). */
const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const URL_PATH = "/api/v1/calculate/ieee485";

/** `power` is KILOWATTS: (power * 1000) / systemVoltage (engine-ieee485.ts). */
const LOAD = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "EBATT-BUGFIX-3044 standard-label probe",
} as const;

const VRLA_BODY = {
  loads: [LOAD],
  batteryType: "vrla",
  temperature: 25,
  systemVoltage: 48,
} as const;

const LITHIUM_BODY = {
  ...VRLA_BODY,
  batteryType: "lithium",
  lithium: { cellsInSeries: 36 },
} as const;

const EXPECTED_VRLA_STANDARD = "IEEE 485-2020";
const EXPECTED_LITHIUM_STANDARD = "LFP-2 (eBatt method, ADR-077)";
const EXPECTED_VRLA_CAPACITY_AH = 120;

interface Envelope {
  success?: boolean;
  result?: {
    requiredCellCapacity?: number;
    lithiumSizing?: { methodVersion?: string };
  };
  metadata?: { standard?: string };
}

interface PostResult {
  status: number;
  text: string;
  body: Envelope | null;
}

async function post(body: unknown, label: string): Promise<PostResult> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { label },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    /* a non-JSON body reddens the legs that read it */
  }
  return { status: res.status, text: res.text, body: parsed };
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-BUGFIX-3044 §8.A standard label");
  try {
    const vrla = await post(VRLA_BODY, "§8.A EBATT-BUGFIX-3044 VRLA POST");
    const lithium = await post(LITHIUM_BODY, "§8.A EBATT-BUGFIX-3044 lithium POST");

    probe.check(
      "3044a",
      vrla.status === 200 && lithium.status === 200,
      `strict 200 for both POSTs; got vrla=${vrla.status} lithium=${lithium.status}` +
        (vrla.status !== 200 ? ` vrla body: ${vrla.text.slice(0, 200)}` : "") +
        (lithium.status !== 200 ? ` lithium body: ${lithium.text.slice(0, 200)}` : ""),
    );
    probe.check(
      "3044b",
      vrla.body?.metadata?.standard === EXPECTED_VRLA_STANDARD,
      `VRLA metadata.standard = ${JSON.stringify(vrla.body?.metadata?.standard)}; expected ${JSON.stringify(EXPECTED_VRLA_STANDARD)}`,
    );
    probe.check(
      "3044c",
      lithium.body?.metadata?.standard === EXPECTED_LITHIUM_STANDARD,
      `lithium metadata.standard = ${JSON.stringify(lithium.body?.metadata?.standard)}; expected ${JSON.stringify(EXPECTED_LITHIUM_STANDARD)}`,
    );
    probe.check(
      "3044d",
      vrla.body?.result?.requiredCellCapacity === EXPECTED_VRLA_CAPACITY_AH,
      `VRLA requiredCellCapacity = ${JSON.stringify(vrla.body?.result?.requiredCellCapacity)}; expected ${EXPECTED_VRLA_CAPACITY_AH}`,
    );
    probe.check(
      "3044e",
      lithium.body?.result?.lithiumSizing?.methodVersion === "LFP-2" &&
        !("lithiumSizing" in (vrla.body?.result ?? {})),
      `lithium lithiumSizing.methodVersion = ${JSON.stringify(lithium.body?.result?.lithiumSizing?.methodVersion)}; ` +
        `VRLA has lithiumSizing key = ${"lithiumSizing" in (vrla.body?.result ?? {})}`,
    );
  } catch (err) {
    // A transport failure is itself a failed run; record one leg so the probe
    // cannot exit 0 having asserted nothing.
    probe.fail("3044a", `probe threw: ${errorText(err)}`);
  }
  probe.finish();
}

void main();
