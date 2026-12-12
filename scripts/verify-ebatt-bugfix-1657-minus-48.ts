/**
 * EBATT-BUGFIX-1657 §8.A Runtime Acceptance (ebatt#1657): after migration 0085, no global catalogue
 * component name says "negative 48"; the five Eltek distribution rows read "-48 VDC".
 *
 * Legs:
 *   RA-1657a  (browser-free, anonymous, no writes) GET /api/v1/components → 200, success: true, a
 *             non-empty components list (an empty catalogue FAILs, so the leg cannot pass vacuously),
 *             no name matching /negative 48/i, at least one name containing "-48 VDC", and each of the
 *             five 0080 ids listed with a "-48 VDC" name.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1657-minus-48
 *
 * Runs against the opennextjs-cloudflare preview and the local D1 migrated by
 * e2e-runtime-acceptance.yml (0079–0085); vitest cannot prove D1 applied 0085.
 * Writes: none.
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
/** Per-request timeout for every probeFetch call (PROBE_TIMEOUT_MS overrides). */
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const OLD_TEXT = /negative 48/i;
const NEW_TEXT = "-48 VDC";
/** Literal copies of the five migrations/0080_power-components-seed.sql ids 0085 renames (probes never import from src/). */
const AFFECTED_IDS = [
  "eltek-dist-1u-19in-12way-mcb-dual",
  "eltek-dist-1u-19in-12way-mcb-dual-lvld",
  "eltek-dist-1u-19in-12way-mcb-single",
  "eltek-dist-1u-19in-12way-mcb-single-lvld",
  "eltek-dist-1u-19in-22way-mcb",
];
/** Offending names quoted in a failure detail. */
const MAX_LISTED = 5;

type Check = [label: string, ok: boolean, detail?: string];

interface ComponentEntry {
  id?: unknown;
  name?: unknown;
}

let failures = 0;

/** One `PASS  RA-1657x — …` / `FAIL  RA-1657x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]];
  }
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

/** The first `MAX_LISTED` entries, JSON-quoted, plus a remainder count. */
function listed(values: string[]): string {
  const head = values.slice(0, MAX_LISTED).map((v) => JSON.stringify(v)).join(", ");
  return values.length > MAX_LISTED ? `${head}, … ${values.length - MAX_LISTED} more` : head;
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/api/v1/components`, undefined, { label: "ebatt-bugfix-1657 GET components", timeoutMs: TIMEOUT_MS });
  if (r.status !== 200) return [["GET /api/v1/components → 200", false, `got ${r.status}: ${r.text.slice(0, 200)}`]];
  const body = JSON.parse(r.text) as { success?: unknown; result?: { components?: unknown } };
  const components = Array.isArray(body.result?.components) ? (body.result.components as ComponentEntry[]) : [];
  const names = components.map((c) => String(c.name ?? ""));
  const stale = names.filter((n) => OLD_TEXT.test(n));
  const renamed = new Map(components.map((c) => [String(c.id ?? ""), String(c.name ?? "")]));
  const missing = AFFECTED_IDS.filter((id) => !renamed.get(id)?.includes(NEW_TEXT));
  return [
    ["GET /api/v1/components → 200, success: true", body.success === true],
    ["components list is non-empty", components.length > 0, `${components.length} components`],
    ["no name contains \"negative 48\"", stale.length === 0, stale.length ? listed(stale) : undefined],
    [`at least one name contains "${NEW_TEXT}"`, names.some((n) => n.includes(NEW_TEXT))],
    [`the five 0080 Eltek distribution rows are listed with "${NEW_TEXT}"`, missing.length === 0, missing.length ? `missing or unrenamed: ${listed(missing)}` : undefined],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1657 §8.A minus-48 probe against ${BASE_URL}`);
  await leg("RA-1657a", `GET /api/v1/components: no global name says "negative 48"; the Eltek rows say "${NEW_TEXT}"`, legA);
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1657 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
