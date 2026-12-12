/**
 * EBATT-782 §8.A runtime acceptance (Sprint 2) — each vrla/vla Kt note names exactly the
 * tier(s) the governing section used (#714, ruling F; ADR-016 (j.ii)).
 *
 * POSTs five cookie-free sizings to a REAL Workers preview and asserts the shipped
 * `result.complianceNotes[1]`:
 *   - table-vrla / table-vla: one 480-min 0.5 kW load takes no bound, so the note names
 *     the generic per-chemistry table, and no sizing number moved (120 Ah);
 *   - envelope: a 30-min load is capped by the conservative class envelope;
 *   - datasheet: a 120-min 5 kW load with the seeded EBATT-455 battery 4550001 sizes on
 *     the product's own measured curve (0.85 < table 0.908). Without the `batteryId` the
 *     same request is envelope-governed, so the id is what this leg proves;
 *   - mixed: corpus `shape-D1` (a 1-min spike, then 479 min) is envelope-capped in one
 *     period and table-sized in the other, so the note names both, "each for some
 *     periods of the governing section". A note naming only the governing period's
 *     tier (the `sizingProvenance` shortcut) fails here;
 *   - no-legacy: no note in any response keeps "in-repo battery catalogue" or the
 *     retired "except where capped" qualifier.
 *
 * LIVENESS FIRST. Each case's `-live` leg (HTTP 200 and at least 3 notes) is recorded
 * before its assertion leg, which is conditioned on it: a dead endpoint fails them all.
 * `result` is TOP-LEVEL (`{ success, result, metadata }`), not `data`.
 *
 * WHAT IS IMPORTED. The method-clause prefix and the four tier phrases come from
 * `constants-public.ts` (zero imports, client-safe, loads under `tsx`). The note is
 * assembled here; `ktProvenanceNote` is never imported, because comparing the engine
 * with its own builder proves nothing. The chemistry names are retyped, because
 * `battery-specs.ts` is server-only.
 *
 * ANON QUOTA. No Cookie is sent and no Set-Cookie threaded, so each POST mints its own
 * anon id and spends 1 of its 3 uses; none can 429. Retries stay at 0.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local
 *   npx tsx scripts/seed-ebatt-455-datasheet-e2e.ts   # battery 4550001 (CI: leg 0600, every shard)
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- kt-source-notes
 *
 * Exit 0 = every leg passed; exit 1 = a leg failed or none was recorded (`finish()`).
 */

import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  IEEE485_KT_PROVENANCE_PREFIX,
  IEEE485_KT_SOURCE_DATASHEET,
  IEEE485_KT_SOURCE_ENVELOPE,
  IEEE485_KT_SOURCE_MIXED_SUFFIX,
  IEEE485_KT_SOURCE_TABLE,
} from "../src/lib/calculations/shared/constants-public";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;
const TEMPERATURE_C = 25;
const MIN_NOTES = 3;
const HTTP_OK = 200;
/** The production pin: 0.5 kW for 480 min on 48 V VRLA sizes to 120 Ah. */
const EXPECTED_TABLE_AH = 120;
/** The EBATT-455 measured fixture (scripts/seed-ebatt-455-datasheet-e2e.ts). */
const MEASURED_BATTERY_ID = 4550001;

const VRLA = "VRLA";
const VLA = "VLA (Flooded)";

/** The note for a tier list already in tier order (datasheet, envelope, table). */
function ktNote(phrases: readonly string[], chemistryName: string): string {
  const sources =
    phrases.length <= 1
      ? phrases.join("")
      : `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
  const scope = phrases.length > 1 ? IEEE485_KT_SOURCE_MIXED_SUFFIX : "";
  return `${IEEE485_KT_PROVENANCE_PREFIX}; values from ${sources}${scope} (${chemistryName}).`;
}

interface Load {
  power: number;
  startTime: number;
  endTime: number;
}

function makeBody(
  batteryType: "vrla" | "vla",
  loads: readonly Load[],
  batteryId?: number,
): Record<string, unknown> {
  return {
    loads: loads.map((l, i) => ({
      id: i + 1,
      type: "dc",
      power: l.power,
      current: (l.power * 1000) / SYSTEM_VOLTAGE,
      startTime: l.startTime,
      endTime: l.endTime,
      duration: l.endTime - l.startTime,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `${l.power} kW [${l.startTime},${l.endTime}]`,
    })),
    batteryType,
    temperature: TEMPERATURE_C,
    designMargin: DESIGN_MARGIN,
    systemVoltage: SYSTEM_VOLTAGE,
    ...(batteryId !== undefined ? { batteryId } : {}),
  };
}

interface Case {
  leg: string;
  body: Record<string, unknown>;
  expectedNote: string;
  extra: (
    result: Record<string, unknown>,
    notes: readonly string[],
  ) => [boolean, string];
}

const CASES: readonly Case[] = [
  {
    leg: "782-table-vrla",
    body: makeBody("vrla", [{ power: 0.5, startTime: 0, endTime: 480 }]),
    expectedNote: ktNote([IEEE485_KT_SOURCE_TABLE], VRLA),
    extra: (r) => [
      r.sizingProvenance === "catalogue-table" &&
        r.requiredCellCapacity === EXPECTED_TABLE_AH,
      `sizingProvenance=${JSON.stringify(r.sizingProvenance)} requiredCellCapacity=${JSON.stringify(r.requiredCellCapacity)}`,
    ],
  },
  {
    leg: "782-table-vla",
    body: makeBody("vla", [{ power: 0.5, startTime: 0, endTime: 480 }]),
    expectedNote: ktNote([IEEE485_KT_SOURCE_TABLE], VLA),
    extra: () => [true, ""],
  },
  {
    leg: "782-envelope",
    body: makeBody("vrla", [{ power: 0.5, startTime: 0, endTime: 30 }]),
    expectedNote: ktNote([IEEE485_KT_SOURCE_ENVELOPE], VRLA),
    extra: (r) => [
      r.sizingProvenance === "envelope-estimate" &&
        r.subHourFloorApplied === true,
      `sizingProvenance=${JSON.stringify(r.sizingProvenance)} subHourFloorApplied=${JSON.stringify(r.subHourFloorApplied)}`,
    ],
  },
  {
    leg: "782-datasheet",
    body: makeBody(
      "vrla",
      [{ power: 5, startTime: 0, endTime: 120 }],
      MEASURED_BATTERY_ID,
    ),
    expectedNote: ktNote([IEEE485_KT_SOURCE_DATASHEET], VRLA),
    extra: (r, notes) => [
      r.sizingProvenance === "datasheet-measured" &&
        notes.some((n) =>
          n.startsWith("Cell-specific datasheet factor applied:"),
        ),
      `sizingProvenance=${JSON.stringify(r.sizingProvenance)} (is battery ${MEASURED_BATTERY_ID} seeded?)`,
    ],
  },
  {
    leg: "782-mixed",
    body: makeBody("vrla", [
      { power: 4.8, startTime: 0, endTime: 1 },
      { power: 2.4, startTime: 1, endTime: 480 },
    ]),
    expectedNote: ktNote(
      [IEEE485_KT_SOURCE_ENVELOPE, IEEE485_KT_SOURCE_TABLE],
      VRLA,
    ),
    extra: (r) => [
      r.sizingProvenance === "catalogue-table",
      `sizingProvenance=${JSON.stringify(r.sizingProvenance)}`,
    ],
  },
];

const probe = createProbe("[§8.A] EBATT-782 Kt source notes");

interface Observed {
  status: number;
  result: Record<string, unknown>;
  notes: string[];
  notesIsArray: boolean;
}

/** One cookie-free POST; the payload is read from the top-level `result` key. */
async function size(c: Case): Promise<Observed> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(c.body),
    },
    { label: `§8.A EBATT-782 POST ${c.leg}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    parsed = null; // a non-JSON body fails the liveness leg below
  }
  const result = ((parsed as { result?: Record<string, unknown> } | null)
    ?.result ?? {}) as Record<string, unknown>;
  const raw = result.complianceNotes;
  const notesIsArray = Array.isArray(raw);
  const notes = notesIsArray ? (raw as unknown[]).map((n) => String(n)) : [];
  return { status: res.status, result, notes, notesIsArray };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-782 Kt source notes against ${BASE_URL}`);
  const legacy: string[] = [];
  let allLive = true;
  for (const c of CASES) {
    const o = await size(c);
    const live = probe.check(
      `${c.leg}-live`,
      o.status === HTTP_OK && o.notesIsArray && o.notes.length >= MIN_NOTES,
      `status=${o.status} notes=${o.notes.length}`,
    );
    allLive = allLive && live;
    const [extraOk, extraDetail] = c.extra(o.result, o.notes);
    probe.check(
      c.leg,
      live && o.notes[1] === c.expectedNote && extraOk,
      `expected notes[1]=${JSON.stringify(c.expectedNote)}; got ${JSON.stringify(o.notes[1])}; ${extraDetail}`,
    );
    legacy.push(
      ...o.notes.filter(
        (n) =>
          n.includes("in-repo battery catalogue") ||
          n.includes("except where capped"),
      ),
    );
  }
  probe.check(
    "782-no-legacy",
    allLive && legacy.length === 0,
    `allLive=${allLive} offending=${JSON.stringify(legacy).slice(0, 400)}`,
  );
  probe.finish();
}

// An unreachable preview makes probeFetch THROW. Catch it so the failure is a
// labelled line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] EBATT-782 FAILED: transport error before all legs ran — ${String(err)}`,
  );
  process.exit(1);
});
