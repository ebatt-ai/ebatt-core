/**
 * EBATT-790 §8.A runtime acceptance (single-sprint spec, final) — RA-790a–e.
 * CI runs this through `.github/ra-legs/3600-kt-basis.sh`; locally:
 * `BASE_URL=http://localhost:8788 npm run verify -- kt-basis-runtime`.
 *
 * PROVES: for each in-scope tier the real preview's
 * `POST /api/v1/calculate/ieee485` result carries that `sizingProvenance`, the
 * capacity EBATT-456 pinned for the same three bodies (353 / 437 / 120 Ah) does
 * not move, and `ktBasisRowValue(result.sizingProvenance)` — the exact function
 * the certificate's "Kt Basis" row calls — returns that tier's exact user-facing
 * short form. `undefined` maps to "Not recorded" (RA-790d, the stored-record
 * path that predates EBATT-456). RA-790e is the revert detector: it fails if the
 * retired `IEEE485_KT_DATA_SOURCE_LABEL` / "In-repo battery catalogue" claim
 * returns to the component or the constants, or if the row stops calling the
 * mapping.
 *
 * DOES NOT PROVE: the rendered row itself. The Calculation Record is rendered
 * client-side, and no Workers preview endpoint renders the PDF; the row is
 * pinned by the react-pdf render case in
 * `src/__tests__/reports/ieee485-rating-basis-pdf.test.tsx` and the A7 capture.
 *
 * `result` IS TOP-LEVEL, not under `data`. Status is asserted before any field is
 * read, so an anon-quota 429 cannot surface as an `undefined`-field failure.
 *
 * SEEDS NOTHING: each of the three cookie-free POSTs writes one
 * `anon_calc_quota` row under a fresh anonymous id. RA-790a reads the fixture
 * battery that the shared seed leg `0600` plants earlier in sorted leg order
 * (every shard runs it); this probe never re-runs a shared seed script.
 * `retries: 0` — a POST is not idempotent. A red leg is NEVER re-baselined: a
 * mismatch is a real signal to escalate.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-ebatt-455-datasheet-e2e";
import {
  ktBasisRowValue,
  type KtBasisProvenance,
} from "../src/lib/calculations/shared/sizing-provenance";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const CALC_URL = `${BASE_URL}/api/v1/calculate/ieee485`;
const LABEL = "ebatt-790";
const SYSTEM_VOLTAGE = 48;
const DESIGN_MARGIN = 1.15;

/**
 * The spec's §4.1 contract, retyped here as the expectation: the probe must not
 * agree with a drifted mapping by importing it twice, so a copy drift fails a
 * leg. (The mapping itself is imported and called below — it is not
 * reimplemented.)
 */
const EXPECTED: Readonly<Record<KtBasisProvenance, string>> = {
  "catalogue-table": "Generic per-chemistry table (source not recorded)",
  "envelope-estimate":
    "Conservative class envelope over the catalogue's measured series",
  "datasheet-measured": "This product's own measured datasheet curve",
};
const NOT_RECORDED = "Not recorded";

const CERT_SOURCE = join(process.cwd(), "src/components/tools/IEEE485ComplianceCert.tsx");
const CONSTANTS_SOURCE = join(
  process.cwd(),
  "src/lib/calculations/shared/constants-public.ts",
);
const RETIRED_CONSTANT = "IEEE485_KT_DATA_SOURCE_LABEL";
const RETIRED_LITERAL = "In-repo battery catalogue";

const probe = createProbe("EBATT-790");

/** One continuous load; the body mirrors the EBATT-456 probe's established cases. */
function makeBody(
  durationMinutes: number,
  powerKw: number,
  batteryId?: number,
): unknown {
  const current = (powerKw * 1000) / SYSTEM_VOLTAGE;
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: powerKw,
        current,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${durationMinutes} min load`,
      },
    ],
    batteryType: "vrla",
    temperature: 25,
    designMargin: DESIGN_MARGIN,
    systemVoltage: SYSTEM_VOLTAGE,
    ...(batteryId !== undefined ? { batteryId } : {}),
  };
}

/** `result` is top-level. Narrowed from `unknown` — never `any`. */
function resultOf(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== "object") return {};
  const result = (body as { result?: unknown }).result;
  if (result === null || typeof result !== "object") return {};
  return result as Record<string, unknown>;
}

/** Non-JSON parses to `null`; the calling leg then reports the status instead. */
function parseBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // A non-JSON body is itself a FAIL detail below (status and scalars only).
    return null;
  }
}

/** The response field, narrowed without a cast; anything else is "not one of the tiers". */
function provenanceOf(result: Record<string, unknown>): KtBasisProvenance | undefined {
  const value = result.sizingProvenance;
  return value === "catalogue-table" ||
    value === "envelope-estimate" ||
    value === "datasheet-measured"
    ? value
    : undefined;
}

async function tierLeg(
  id: string,
  tier: KtBasisProvenance,
  durationMinutes: number,
  powerKw: number,
  expectedAh: number,
  batteryId?: number,
): Promise<void> {
  await probe.leg(id, async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      CALC_URL,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(makeBody(durationMinutes, powerKw, batteryId)),
      },
      { retries: 0, label: `${LABEL} ${id}` },
    );
    const body = parseBody(res.text);
    const result = resultOf(body);
    const success = (body as { success?: unknown } | null)?.success;
    if (res.status !== 200 || success !== true) {
      return `POST ${res.status}, success ${String(success)}`;
    }
    if (result.sizingProvenance !== tier) {
      return `sizingProvenance ${JSON.stringify(result.sizingProvenance)}`;
    }
    if (result.requiredCellCapacity !== expectedAh) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)}, expected ${expectedAh} Ah`;
    }
    const row = ktBasisRowValue(provenanceOf(result));
    return row === EXPECTED[tier] ? null : `row ${JSON.stringify(row)}`;
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-790 Kt Basis row maps each sizing tier, against ${BASE_URL}`);

  // RA-790a: datasheet-measured — the measured fixture curve (EBATT-455, id 4550001).
  await tierLeg("790a", "datasheet-measured", 120, 5, 353, FIXTURE.measured.id);

  // RA-790b: envelope-estimate — no batteryId, 120 min.
  await tierLeg("790b", "envelope-estimate", 120, 5, 437);

  // RA-790c: catalogue-table — the 480-minute anchor where the envelope ties the table.
  await tierLeg("790c", "catalogue-table", 480, 0.5, 120);

  // RA-790d: absent — the stored-record path that predates EBATT-456. No POST.
  probe.check(
    "790d",
    ktBasisRowValue(undefined) === NOT_RECORDED &&
      new Set([
        ...(Object.keys(EXPECTED) as KtBasisProvenance[]).map((tier) =>
          ktBasisRowValue(tier),
        ),
        ktBasisRowValue(undefined),
      ]).size === 4,
    `absent ${JSON.stringify(ktBasisRowValue(undefined))}`,
  );

  // RA-790e: fails on a revert of EBATT-790's row change.
  const component = readFileSync(CERT_SOURCE, "utf8");
  const constants = readFileSync(CONSTANTS_SOURCE, "utf8");
  const carriesRetired =
    component.includes(RETIRED_CONSTANT) ||
    component.includes(RETIRED_LITERAL) ||
    constants.includes(RETIRED_CONSTANT) ||
    constants.includes(RETIRED_LITERAL);
  const callsMapping = component.includes("ktBasisRowValue(");
  probe.check(
    "790e",
    callsMapping && !carriesRetired,
    carriesRetired
      ? "the retired Kt data-source claim returns to the component or constants"
      : callsMapping
        ? ""
        : "the Kt Basis row no longer calls ktBasisRowValue",
  );

  process.exit(probe.finish());
}

void main().catch((err: unknown) => {
  console.error(`\n[§8.A] EBATT-790 FAILED before all legs ran — ${errorText(err)}`);
  process.exit(1);
});
