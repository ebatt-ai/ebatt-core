/**
 * EBATT-633 (DISTSWEDIT) §8.A Runtime Acceptance: the distribution editors and the SLD preview ship unmounted, so the
 * only user-observable surface is that nothing changed on /design-studio, plus the catalogue GET a picker sends.
 * Browser-free and anonymous; no vitest, no mocks. In-process first, so a no-server run checks the pure modules:
 *   RA-633c  the editing operations rebuild TWO_STRING_TWO_BUS from STARTER_TOPOLOGY (deep-equal, and the schema
 *            parse is byte-equal) without mutating the starter; a guarded removal returns the same object;
 *            referencesTo, tag assignment after a removal, and a blank bus-tie's single issue path.
 *   RA-633d  the preview model of the fixture: one test id per bus, string and device, all unique; its label text
 *            equals the layout's (no text added); its viewBox is the layout extents y-flipped; null for a topology
 *            that fails the schema.
 *   RA-633e  Claim ↔ Effect: no preview label, device field label or picker/hand-entry note names a coordination,
 *            compliance or fault check, or prints a kA figure.
 * Then on the Worker (anonymous):
 *   RA-633a  GET /design-studio 200; the sidebar rail reads exactly Design | Safety | Distribution; no
 *            `data-testid="dist-` in the SSR HTML (DISTSWUI, EBATT-631, mounts the editors and preview only client-side,
 *            behind the Distribution tab).
 *   RA-633b  for each of the 6 CATALOGUE_TYPES, GET catalogueUrl(type) is 2xx success with result.components an
 *            array of rows of that type, none carrying a rating column whose value is null (omit, never null).
 * Writes: none. No session, no seed, no floor edit. A fetch error FAILs its leg; no leg ever SKIPs.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-633-distswedit
 *        (read-only and anonymous, so it may run unchanged with BASE_URL=https://ebatt.ai after deploy)
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import {
  CATALOGUE_LOAD_ERROR, CATALOGUE_TYPES, DEVICE_FIELD_LABELS, HAND_ENTRY_NOTE, NOT_A_NUMBER, NO_CATALOGUE_ROWS,
  STARTER_TOPOLOGY, addBus, addBusTie, addChangeover, addFeeder, addLvd, addString, catalogueUrl, referencesTo,
  removeBus, removeFeeder, topologyIssues, updateIn, updateLink,
} from "../src/lib/distribution/topology-edit";
import { SLD_TEST_ID, sldPreviewModel } from "../src/lib/distribution/sld-preview-model";
import { layoutTopologySld } from "../src/lib/distribution/sld-topology-layout";
import { topologyDevices } from "../src/lib/distribution/topology-bom";
import { distributionTopologySchema, type DistributionTopology } from "../src/lib/distribution/topology-schema";
import { TWO_STRING_TWO_BUS } from "../src/lib/distribution/fixtures/two-string-two-bus";
import { COMPONENT_RATING_COLUMNS } from "../src/lib/components/types";

export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
/** Copied from scripts/verify-ebatt-627-distswmodel.ts:51 (file-local there). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
/** No `g` flag: `.test` keeps no lastIndex state between strings. */
const KA_FIGURE = /\d\s*kA\b/;
/** TAB_BASE literal, src/app/room-layout-3d/StudioSidebar.tsx:21. Attributes after `class` are tolerated (F6-D);
 *  the label capture and the exact Design | Safety | Distribution assertion are not widened. */
const RAIL_BUTTON = /<button class="flex-1 rounded-lg px-3 py-1\.5 text-sm font-medium transition-colors [^"]*"[^>]*>([^<]*)<\/button>/g;
const RAIL_LABELS = ["Design", "Safety", "Distribution"];
const CATALOGUE_TYPE_COUNT = 6;
/** 2 buses, 2 strings and 10 devices carry an element label; feeder load labels come on top. */
const MIN_PREVIEW_LABELS = 14;
const COPY_LABEL_CHARS = 40;
const BODY_SLICE = 300;

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-633x — …` / `FAIL  RA-633x — …` line per leg (scripts/ra-floor-guard.sh counts them). Copied
 *  from verify-ebatt-628-unified.ts:78. An exception is a failed check; a leg with zero checks FAILs. */
async function leg(name: string, title: string, run: () => Check[] | Promise<Check[]>): Promise<void> {
  const checks = await Promise.resolve().then(run).catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** `op` applied `n` times. */
function times(n: number, op: (t: DistributionTopology) => DistributionTopology, t: DistributionTopology): DistributionTopology {
  let out = t;
  for (let i = 0; i < n; i += 1) out = op(out);
  return out;
}

/** The S1 test sequence (src/lib/distribution/__tests__/topology-edit.test.ts:58–64): starter → the fixture. */
function rebuild(): DistributionTopology {
  const { busTie, lvd, changeovers, strings, feeders } = TWO_STRING_TWO_BUS;
  if (!busTie || !lvd) throw new Error("TWO_STRING_TWO_BUS lacks its bus-tie or LVD");
  let t = updateIn(addString(addBus(STARTER_TOPOLOGY)), "strings", "S2", { bus: "B2" });
  for (const { id, isolator, protection } of strings) t = updateIn(t, "strings", id, { isolator, protection });
  t = updateLink(addBusTie(t), "busTie", { device: busTie.device });
  t = updateLink(addLvd(t), "lvd", { device: lvd.device });
  t = updateIn(addChangeover(t), "changeovers", "C1", { device: changeovers[0].device });
  t = times(3, addFeeder, t);
  for (const { id, ...rest } of feeders) t = updateIn(t, "feeders", id, rest);
  return t;
}

/** A check that passes when `actual` deep-equals `expected`, carrying both as JSON when it fails. */
function same(label: string, actual: unknown, expected: unknown): Check {
  const ok = isDeepStrictEqual(actual, expected);
  return [label, ok, ok ? undefined : `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`];
}

function legC(): Check[] {
  const before = JSON.stringify(STARTER_TOPOLOGY);
  const built = rebuild();
  const parsed = JSON.stringify(distributionTopologySchema.parse(built));
  return [
    same("rebuilt topology deep-equals TWO_STRING_TWO_BUS", built, TWO_STRING_TWO_BUS),
    ["schema parse of the rebuild is byte-equal to the fixture", parsed === JSON.stringify(TWO_STRING_TWO_BUS),
      parsed === JSON.stringify(TWO_STRING_TWO_BUS) ? undefined : parsed.slice(0, BODY_SLICE)],
    same("STARTER_TOPOLOGY unchanged", JSON.stringify(STARTER_TOPOLOGY), before),
    ["removeBus(built, B1) returns the same object (B1 is in use)", removeBus(built, "B1") === built],
    same("referencesTo(built, B1)", referencesTo(built, "B1"), ["S1", "T1", "K1", "C1", "F1"]),
    same("the feeder added after removing F1 is F4", addFeeder(removeFeeder(built, "F1")).feeders.at(-1)?.id, "F4"),
    same("a blank bus-tie's only issue path", Object.keys(topologyIssues(addBusTie(addBus(STARTER_TOPOLOGY)))), ["busTie.device.model"]),
  ];
}

function legD(): Check[] {
  const t = TWO_STRING_TWO_BUS;
  const m = sldPreviewModel(t);
  if (m === null) return [["sldPreviewModel(TWO_STRING_TWO_BUS) is not null", false]];
  const layout = layoutTopologySld(t);
  const e = layout.extentsMm;
  const ids = m.labels.flatMap((l) => (l.testId ? [l.testId] : []));
  const count = (prefix: string): number => ids.filter((id) => id.startsWith(prefix)).length;
  return [
    ["sldPreviewModel(TWO_STRING_TWO_BUS) is not null", true],
    same("bus test ids", count(SLD_TEST_ID.bus), t.buses.length),
    same("string test ids", count(SLD_TEST_ID.string), t.strings.length),
    same("device test ids", count(SLD_TEST_ID.device), topologyDevices(t).length),
    ["test ids are unique", new Set(ids).size === ids.length, new Set(ids).size === ids.length ? undefined : JSON.stringify(ids)],
    same("label text equals the layout's (no text added)", m.labels.map((l) => l.text), layout.labels.map((l) => l.text)),
    same("viewBox is the layout extents, y-flipped", m.viewBox, `${e.x} ${-(e.y + e.h)} ${e.w} ${e.h}`),
    ["a string on bus B9 has no preview", sldPreviewModel({ ...STARTER_TOPOLOGY, strings: [{ id: "S1", bus: "B9" }] }) === null],
  ];
}

function legE(): Check[] {
  const m = sldPreviewModel(TWO_STRING_TWO_BUS);
  const labels = m?.labels.map((l) => l.text) ?? [];
  const notes = [HAND_ENTRY_NOTE, NOT_A_NUMBER, NO_CATALOGUE_ROWS, CATALOGUE_LOAD_ERROR];
  const copy = [...labels, ...Object.values(DEVICE_FIELD_LABELS), ...notes];
  const fieldCount = Object.keys(DEVICE_FIELD_LABELS).length;
  return [
    [`at least ${MIN_PREVIEW_LABELS} preview labels`, labels.length >= MIN_PREVIEW_LABELS, `${labels.length}`],
    same("copy list is the labels, field labels and notes", copy.length, labels.length + fieldCount + notes.length),
    ...copy.map((s): Check => [`no claim or kA figure: "${s.slice(0, COPY_LABEL_CHARS)}"`, !(CLAIM_WORDS.test(s) || KA_FIGURE.test(s))]),
  ];
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, {}, { label: "RA-633a" });
  const buttons = [...r.text.matchAll(RAIL_BUTTON)].map((x) => x[1]);
  const at = r.text.indexOf("flex-1 rounded-lg px-3 py-1.5");
  const context = at < 0 ? "no TAB_BASE class in the body" : r.text.slice(Math.max(0, at - 20), at + BODY_SLICE);
  const distAt = r.text.indexOf('data-testid="dist-');
  return [
    ["GET /design-studio is 200", r.status === 200, `status ${r.status}`],
    ["the rail reads Design | Safety | Distribution", isDeepStrictEqual(buttons, RAIL_LABELS),
      isDeepStrictEqual(buttons, RAIL_LABELS) ? undefined : `${JSON.stringify(buttons)}; ${context}`],
    ['no data-testid="dist- in the SSR HTML', distAt < 0, distAt < 0 ? undefined : r.text.slice(distAt, distAt + BODY_SLICE)],
  ];
}

/** The checks for one catalogue type's GET. */
async function catalogueChecks(type: string, url: string): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}${url}`, {}, { label: `RA-633b ${type}` });
  let json: { success?: unknown; result?: { components?: unknown } };
  try {
    json = JSON.parse(r.text) as typeof json;
  } catch (e) {
    return [[`${type}: body is JSON`, false, `${e instanceof Error ? e.message : String(e)}; ${r.text.slice(0, BODY_SLICE)}`]];
  }
  const list = json.result?.components;
  const rows = Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
  console.log(`info  RA-633b  ${type}: ${rows.length} rows`);
  const nullKeyed = rows.filter((row) => COMPONENT_RATING_COLUMNS.some((k) => k in row && row[k] === null));
  return [
    [`${type}: status 2xx`, r.status >= 200 && r.status < 300, `status ${r.status}`],
    [`${type}: success true`, json.success === true],
    [`${type}: result.components is an array`, Array.isArray(list)],
    [`${type}: every row is of that type`, rows.every((row) => row.component_type === type),
      JSON.stringify(rows.filter((row) => row.component_type !== type).map((row) => row.id))],
    [`${type}: no rating column is null`, nullKeyed.length === 0, JSON.stringify(nullKeyed.map((row) => row.id))],
  ];
}

async function legB(): Promise<Check[]> {
  const checks: Check[] = [same("CATALOGUE_TYPES count", CATALOGUE_TYPES.length, CATALOGUE_TYPE_COUNT)];
  for (const type of CATALOGUE_TYPES) checks.push(...(await catalogueChecks(type, catalogueUrl(type))));
  return checks;
}

async function main(): Promise<void> {
  await leg("RA-633c", "editing operations rebuild the two-string fixture (in-process)", legC);
  await leg("RA-633d", "preview model ids and text match the layout (in-process)", legD);
  await leg("RA-633e", "no copy claims a check or prints a kA figure (in-process)", legE);
  await leg("RA-633a", "/design-studio rail reads Design | Safety | Distribution, no dist- test id (Worker, anonymous)", legA);
  await leg("RA-633b", "the catalogue GET each picker sends returns typed rows, no null rating (Worker, anonymous)", legB);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error(`FAIL  EBATT-633 probe crashed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  process.exit(1);
});
