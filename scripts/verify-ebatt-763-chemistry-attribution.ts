/**
 * EBATT-763 §8.A runtime acceptance (Sprint 1) — lithium and NiCd results carry no
 * IEEE 485 attribution (#924, ADR-016 (j.ii), adr/ADR-016-capacity-rating-factor-kt.md:748).
 *
 * POSTs one cookie-free sizing per chemistry (`lithium`, `nicad`, `vrla`, `vla`) to a
 * REAL Workers preview and asserts the shipped `result.complianceNotes`:
 *   - `nicad`: the generic rating-factor label leads, then the shipped IEEE 1115
 *     `NICAD_METHOD_NOTE_TABLE` (EBATT-964 wired the method; EBATT-993 retired the
 *     old "not implemented" sentence); no note cites "IEEE Std 485" or a `§`
 *     clause, and `sizingProvenance === "out-of-scope-chemistry"`;
 *   - `lithium`: no compliance notes at all (`[]`) and the `lithiumSizing` block
 *     present (LFP-1, EBATT-912 Sprint 3), with the same provenance;
 *   - `vrla` / `vla`: the method note, the Kt provenance note and the §6.3.3 margin
 *     note are still there (the scope branch did not leak into the lead-acid arm).
 *
 * LIVENESS FIRST. Every absence leg passes on a dead endpoint (a 500, a 429, or a
 * payload read from the wrong key all yield "no forbidden string found"), so each
 * chemistry's `763-<chem>-live` leg is recorded before its other legs, and every
 * other leg for that chemistry is conditioned on it: a dead endpoint fails them all.
 * `result` is TOP-LEVEL (`{ success, result, metadata }`), not `data` — the false
 * green `verify-ebatt-424-provenance-runtime.ts` documents.
 *
 * ASSERTED TEXT IS IMPORTED, NEVER RETYPED: the label and the NiCd method note
 * from the shared client-safe modules, the method note and the Kt prefix from
 * `constants-public.ts`. All are client-safe and load under `tsx`.
 *
 * ANON QUOTA. No Cookie is sent and no Set-Cookie threaded, so each POST mints its
 * own anon id and spends 1 of its 3 uses; none can 429. Retries stay at 0 because a
 * retry would spend a second use of the same id.
 *
 * WHAT THIS DOES NOT PROVE. The paid PDF and the Calculation Record are rendered in
 * the browser, not by the Worker; their text is not observable through this API.
 * Sprint 2's render tests own them. No `seed()`: this probe writes no D1 rows.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local   # the route reads anon quota from D1
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-763-chemistry-attribution
 *
 * Exit 0 = every leg passed; exit 1 = a leg failed or none was recorded (`finish()`).
 */

import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  IEEE485_METHOD_NOTE,
  IEEE485_KT_PROVENANCE_PREFIX,
} from "../src/lib/calculations/shared/constants-public";
import { GENERIC_ESTIMATE_LABEL } from "../src/lib/calculations/shared/ieee485-chemistry-scope";
import { NICAD_METHOD_NOTE_TABLE } from "../src/lib/calculations/shared/nicad-method";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/v1/calculate/ieee485";
const SYSTEM_VOLTAGE = 48;
const DURATION_MINUTES = 480;
const TEMPERATURE_C = 30;
const POWER_KW = 5;
const DESIGN_MARGIN = 1.15;
const MIN_NOTES = 3;
const HTTP_OK = 200;

const CLAUSE_CITE = /§\s*\d/;
const SCOPED_MARGIN_NOTE = /^Design margin of \d+% applied per §6\.3\.3\.$/;

type Chemistry = "lithium" | "nicad" | "vrla" | "vla";
const OUT_OF_SCOPE: readonly Chemistry[] = ["lithium", "nicad"];
/** The EBATT-964 table-governed NiCd method note; EBATT-993 retired the old sentence. */
const NICAD_METHOD_NOTES: readonly string[] = [NICAD_METHOD_NOTE_TABLE];
const ORDER: readonly Chemistry[] = ["lithium", "nicad", "vrla", "vla"];

const probe = createProbe("[§8.A] EBATT-763 chemistry attribution");

/** One continuous DC load in wire form; `power` is kilowatts (as the 424 probe). */
function makeBody(batteryType: Chemistry): Record<string, unknown> {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: POWER_KW,
        current: (POWER_KW * 1000) / SYSTEM_VOLTAGE,
        startTime: 0,
        endTime: DURATION_MINUTES,
        duration: DURATION_MINUTES,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${DURATION_MINUTES} min load`,
      },
    ],
    batteryType,
    temperature: TEMPERATURE_C,
    designMargin: DESIGN_MARGIN,
    systemVoltage: SYSTEM_VOLTAGE,
  };
}

interface Observed {
  status: number;
  result: Record<string, unknown>;
  notes: string[];
  notesIsArray: boolean;
}

/** One cookie-free POST; the payload is read from the top-level `result` key. */
async function size(chemistry: Chemistry): Promise<Observed> {
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(makeBody(chemistry)),
    },
    { label: `§8.A EBATT-763 POST ${chemistry}` },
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

/** Status and note count only: a FAIL line never echoes a response body. */
function brief(o: Observed): string {
  return `status=${o.status} notes=${o.notes.length}`;
}

function attributedNotes(notes: readonly string[]): string[] {
  return notes.filter(
    (n) =>
      n.includes("IEEE Std 485") ||
      CLAUSE_CITE.test(n) ||
      n === IEEE485_METHOD_NOTE ||
      n.includes(IEEE485_KT_PROVENANCE_PREFIX),
  );
}

function checkOutOfScope(chemistry: Chemistry, o: Observed, live: boolean): void {
  // EBATT-912 Sprint 3: lithium is sized by LFP-1 and emits no compliance notes
  // at all; its label leg asserts the empty array and the block instead. Nicad
  // keeps its generic label and IEEE 1115 note.
  if (chemistry === "lithium") {
    probe.check(
      "763-lithium-label",
      live && o.notes.length === 0 && "lithiumSizing" in o.result,
      `${brief(o)} hasBlock=${"lithiumSizing" in o.result}`,
    );
  } else {
    const labelled =
      o.notes[0] === GENERIC_ESTIMATE_LABEL &&
      (chemistry !== "nicad" || NICAD_METHOD_NOTES.includes(o.notes[1]));
    probe.check(
      `763-${chemistry}-label`,
      live && labelled,
      `${brief(o)} notes[0]=${JSON.stringify(o.notes[0])} notes[1]=${JSON.stringify(o.notes[1])}`,
    );
  }
  const offending = attributedNotes(o.notes);
  probe.check(
    `763-${chemistry}-no-attribution`,
    live && offending.length === 0,
    `${brief(o)} offending=${JSON.stringify(offending)}`,
  );
  probe.check(
    `763-${chemistry}-provenance`,
    live && o.result.sizingProvenance === "out-of-scope-chemistry",
    `${brief(o)} sizingProvenance=${JSON.stringify(o.result.sizingProvenance)}`,
  );
}

function checkScoped(chemistry: Chemistry, o: Observed, live: boolean): void {
  const attributed =
    o.notes[0] === IEEE485_METHOD_NOTE &&
    (o.notes[1] ?? "").startsWith(IEEE485_KT_PROVENANCE_PREFIX) &&
    o.notes.some((n) => SCOPED_MARGIN_NOTE.test(n));
  probe.check(
    `763-${chemistry}-method`,
    live && attributed,
    `${brief(o)} notes=${JSON.stringify(o.notes)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-763 chemistry attribution against ${BASE_URL}`);
  for (const chemistry of ORDER) {
    const o = await size(chemistry);
    // Liveness: strictly 200 (a 429 means the arithmetic never ran) and a real
    // notes array. Recorded before any absence leg for this chemistry. Lithium
    // (LFP-1) is allowed an empty array; nicad must still carry its notes.
    const notesFloor = chemistry === "lithium" ? 0 : MIN_NOTES;
    const live = probe.check(
      `763-${chemistry}-live`,
      o.status === HTTP_OK && o.notesIsArray && o.notes.length >= notesFloor,
      brief(o),
    );
    if (OUT_OF_SCOPE.includes(chemistry)) {
      checkOutOfScope(chemistry, o, live);
    } else {
      checkScoped(chemistry, o, live);
    }
  }
  probe.finish();
}

// An unreachable preview makes probeFetch THROW. Catch it so the failure is a
// labelled line and a deterministic exit 1, not an unhandled rejection.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] EBATT-763 FAILED: transport error before all legs ran — ${String(err)}`,
  );
  process.exit(1);
});
