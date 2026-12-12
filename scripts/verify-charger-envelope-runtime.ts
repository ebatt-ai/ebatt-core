/**
 * EBATT-405 §8.A runtime acceptance — browser-free, in-dispatch-safe gate.
 *
 * The Playwright spec (`e2e/design-studio/charger-envelope.runtime.spec.ts`)
 * drives the real cabinet-mode generate in a browser, but it needs a full
 * `opennext build` + chromium and runs ONLY in the non-blocking
 * `e2e-runtime-browser` CI job (#333 false-halt class — never drive it from a
 * tester dispatch). `e2e-runtime-acceptance` is the OTHER job: the blocking,
 * browser-free gate, which since #690 runs THIS script as one of its steps.
 * This script is the deterministic verdict the Tester runs:
 * a same-origin GET plus the real modules executed under tsx, with NO vitest
 * mocks anywhere, which is the disproof of the live-Worker-500 class (#304) for
 * the /design-studio surface this spec touches.
 *
 * READ-ONLY. One anonymous GET, no writes to any D1, safe against a production
 * BASE_URL.
 *
 * Prereqs:
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npm run verify:runtime:charger-envelope
 *
 * Exit 0 = every assertion passed; exit 1 = a failure (prints the detail).
 */
import { probeFetch } from "./lib/probe-fetch";
// Relative (not "@/") imports at the entry point, mirroring the other probes.
import { resolveChargerEnvelope } from "../src/app/room-layout-3d/charger-envelope";
import {
  applyChargerEnvelope,
  applyChargerRole,
} from "../src/app/room-layout-3d/sector-wiring";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { generateBom } from "../src/lib/3d/bom-generator";
import type { CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import type { LayoutCandidate } from "../src/lib/spatial/types";
import type { RoomAnalysis } from "../generated/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const STUDIO_PATH = "/design-studio";

/** Minimal `DcSystemResultSnapshot` slice — the real persisted shape (§8.A#2). */
const FIXTURE_SNAPSHOT = {
  cheapest: {
    genericSystemId: "GEN-108V-750AH",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    system: {
      id: 12956,
      chargerEnclosureHeightMm: 2000,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Floor-standing - IP 42-44",
      vendorDescription: "Eaton",
    },
  },
  smallest: null,
};

/**
 * Deliberately WIDER than the fixture charger enclosure (1000 vs its 800 mm) so
 * the "rendered at true dims" check in case 3 can actually fail: with the two
 * equal, that assertion held whether or not `applyChargerEnvelope` did anything.
 * Widened rather than narrowed on purpose — a narrower cabinet would cut
 * per-cabinet battery capacity and could make the redistribution of slot 0's
 * batteries overflow, which would fail a different check for an unrelated reason.
 */
const cabinetTemplate: CabinetTemplate = {
  name: "Floor Standing Test",
  type: "floor_standing",
  width: 1000,
  height: 2000,
  depth: 600,
  wall_thickness: 2,
};
const battery = { width: 200, height: 200, depth: 200 };
const room = { length: 8, width: 6, height: 3 };
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33,
  totalArea: 48,
  usableArea: 40,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 200,
};
const candidate: LayoutCandidate = {
  id: "layout-1",
  arrangement: "LINEAR",
  positions: [0, 1, 2, 3].map((i) => ({
    x: 1.5 * (i + 1),
    y: 1.0,
    z: 0,
    rackId: `rack-${i}`,
    rackIndex: i,
    rowIndex: 0,
  })),
  rackCount: 4,
  requestedCount: 4,
  batteriesPerRow: 4,
  scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
  effectiveRackWidth: 0.8,
  effectiveRackDepth: 0.6,
  violations: [],
  isValid: true,
};

const failures: string[] = [];

function check(label: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    console.log(`  PASS  RA-${label}`);
    return;
  }
  console.error(`  FAIL  RA-${label}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  failures.push(label);
}

/** §8.A#1 — the user-observable surface answers, and never 500s. */
async function case1(): Promise<void> {
  console.log(`Case 1 — GET ${STUDIO_PATH} on ${BASE_URL}`);
  // A transport failure is a case-1 FAILURE, not an abort: the module cases
  // below still run and still report, so one output says exactly which legs of
  // §8.A hold and which do not.
  try {
    const res = await probeFetch(
      `${BASE_URL}${STUDIO_PATH}`,
      { method: "GET" },
      { label: "§8.A#1 charger-envelope GET /design-studio" },
    );
    check(`GET ${STUDIO_PATH} → 200 (got ${res.status})`, res.status === 200, res.text.slice(0, 200));
    check("response body is non-empty HTML", res.bytes > 0);
  } catch (err: unknown) {
    check(`GET ${STUDIO_PATH} reachable on ${BASE_URL} (is \`npm run preview\` up?)`, false,
      err instanceof Error ? err.message : String(err));
  }
}

/** §8.A#2 — the resolver, on the real snapshot shape and on a snapshot-less project. */
function case2(): void {
  console.log("Case 2 — resolveChargerEnvelope (real module, no mocks)");
  const env = resolveChargerEnvelope(FIXTURE_SNAPSHOT);
  check("resolves a non-null envelope", env !== null);
  if (!env) return;
  check("heightMm === 2000", env.heightMm === 2000, env.heightMm);
  check("widthMm === 800", env.widthMm === 800, env.widthMm);
  check("depthMm === 600", env.depthMm === 600, env.depthMm);
  check("systemId === 12956", env.systemId === 12956, env.systemId);
  // Provenance is surfaced verbatim, never upgraded (claim↔effect parity).
  check('reviewStatus === "unreviewed"', env.reviewStatus === "unreviewed", env.reviewStatus);
  check('dataVintage === "2019-2020"', env.dataVintage === "2019-2020", env.dataVintage);
  check("null for a snapshot-less project", resolveChargerEnvelope(null) === null);
  check("null for garbage input", resolveChargerEnvelope({ cheapest: "nope" }) === null);
}

/** §8.A#3 + Sprint 4 — envelope applied to a real bridged scene, and its BOM line. */
function case3(): void {
  console.log("Case 3 — applyChargerEnvelope + generateBom (real modules, no mocks)");
  const envelope = resolveChargerEnvelope(FIXTURE_SNAPSHOT);
  if (!envelope) {
    check("case 3 prerequisite: envelope resolved", false);
    return;
  }
  const clone = applyChargerRole(
    bridgeCandidateToScene(candidate, room, battery, 40, roomAnalysis, cabinetTemplate),
    true,
  );
  const before = clone.cabinets.reduce((s, c) => s + c.batteryCount, 0);
  const scene = applyChargerEnvelope(clone, envelope, { cabinetTemplate, battery });
  const after = scene.cabinets.reduce((s, c) => s + c.batteryCount, 0);

  check("cabinets[0].batteryCount === 0 (battery-empty enclosure)", scene.cabinets[0].batteryCount === 0);
  check("cabinets[0] rendered at true dims (0.8 × 0.6 × 2.0 m)",
    Math.abs(scene.cabinets[0].data.cabinet.width - 0.8) < 1e-9 &&
      Math.abs(scene.cabinets[0].data.cabinet.depth - 0.6) < 1e-9 &&
      Math.abs(scene.cabinets[0].data.cabinet.height - 2.0) < 1e-9,
    scene.cabinets[0].data.cabinet);
  // The spec's "sum over battery-role cabinets" phrasing is a tautology (it
  // excludes slot 0 from both sides); this asserts the strong invariant —
  // the TOTAL across ALL cabinets is unchanged. Plan §A2/T4.
  check(`total battery count preserved (${before} → ${after})`, before === after && after === 40);
  check("no silent drop: no batteryOverflow shortfall", scene.batteryOverflow === undefined);

  const bom = generateBom(scene);
  const charger = bom.lineItems.filter((i) => i.category === "dc-charger");
  check("exactly one dc-charger BOM line", charger.length === 1, bom.lineItems.map((i) => i.category));
  check("charger line carries the catalog dims", charger[0]?.dimensions === "800 × 600 × 2000 mm", charger[0]?.dimensions);
  check("battery BOM survives (dcSystem early-return NOT taken)", bom.totalBatteries === 40 &&
    bom.lineItems.some((i) => i.category === "cabinet"), bom.totalBatteries);

  const cloneBom = generateBom(clone);
  check("clone scene emits zero dc-charger lines",
    cloneBom.lineItems.every((i) => i.category !== "dc-charger"));
}

async function main(): Promise<void> {
  console.log(`EBATT-405 §8.A charger-envelope runtime probe — BASE_URL=${BASE_URL}`);
  await case1();
  case2();
  case3();
  if (failures.length > 0) {
    console.error(`\nFAILED — ${failures.length} assertion(s): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log("\nPASS — all §8.A assertions hold.");
}

main().catch((err: unknown) => {
  console.error("PROBE ERROR:", err);
  process.exit(1);
});
