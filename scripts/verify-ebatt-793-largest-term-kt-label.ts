/**
 * EBATT-793 §8.A Runtime Acceptance — the Calculation Record names its factor row for the largest
 * term (PRD K1 / owner ruling OD-3).
 *
 * The Sizing Results row used to print "Worst-Case Kt (h)". The figure is the Kt (h) of the period
 * whose signed section TERM is largest (`worstCaseKtHours`), which is not the numerically largest
 * Kt (h): a long period carrying a small load step can carry a larger Kt (h) than the governing
 * term. OD-3 renames the row to "Kt (h) of the largest term"; the figure, its five decimal places
 * and the `(period N)` suffix are unchanged.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/3910-ebatt-793-largest-term-kt-label.sh` runs this in
 * CI). One cookie-free POST /api/v1/calculate/ieee485 of the fact-8 profile (1.25 kW for 0–480 min,
 * 3.75 kW for 480–481 min, VRLA, 25 °C, 15 % margin, 125 V), then the REAL certificate rendered
 * from that live result:
 *   RA-793a  200, success, requiredCellCapacity 119, two periods, worstCaseKt 1 in period 1,
 *            periods[0].timeToEnd 481 (the shipped anchors leg 3450 also pins).
 *   RA-793b  the extracted text contains the contiguous
 *            "Kt (h) of the largest term 8.01667 (period 1)".
 *   RA-793c  falsifier: the same text does not contain "Worst-Case Kt"; a revert reddens 793b/c.
 *   RA-793d  liveness: the same text still contains the neighbouring Sizing Results rows
 *            "Energy Capacity" and "Peak-to-Average Current Ratio", so 793c cannot pass over a
 *            document whose table never rendered.
 *
 * FALLBACK 2 (plan §3): if `renderToBuffer` cannot run in this `tsx` process, 793b–d assert the
 * exact producer of the table — `buildSizingResultsRows(liveResult)` — and each leg's detail names
 * the fallback and the render error. The rendered-text half is then discharged by
 * `src/__tests__/reports/ieee485-pdf-kt-hours.test.tsx` (a real `renderToBuffer` + `unpdf` render).
 * The assertion is never replaced with a source-text grep.
 *
 * NEVER SELF-SKIPS. A leg whose prerequisite failed is recorded FAIL naming it. FAIL details carry
 * HTTP status and scalars only, never a response body (EBATT-720 lesson).
 *
 * WRITES. One anon_calc_quota row under a fresh anonymous id: probeFetch has no cookie jar, so the
 * POST mints its own id and spends one of its three free `ieee485` uses
 * (src/lib/quota/anon-calc-quota.ts). retries: 0, because a retry would spend a second use. Seeds
 * nothing.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-793-largest-term-kt-label
 */
import type { ReactElement } from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { worstCaseKtHours } from "../src/lib/calculations/shared/kt-hours";
import type { IEEE485ComplianceCertProps } from "../src/components/tools/IEEE485ComplianceCert";
import type { ReportTableRow } from "../src/lib/reports/types";
import type { IEEE485Result } from "../src/lib/calculations/shared/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const LABEL = "ebatt-793";
const SYSTEM_VOLTAGE = 125;
const WATTS_PER_KW = 1000;
const CALCULATE_PATH = "/api/v1/calculate/ieee485";

const EXPECTED_REQUIRED_AH = 119;
const EXPECTED_LABEL = "Kt (h) of the largest term";
const EXPECTED_PERIOD_CELL = "8.01667 (period 1)";
const EXPECTED_ROW = `${EXPECTED_LABEL} ${EXPECTED_PERIOD_CELL}`;
const RETIRED_LABEL = "Worst-Case Kt";

// Untyped wire JSON: legs read optional paths and report scalars.
type Json = Record<string, any>;

const probe = createProbe("EBATT-793");

/** One duty-cycle step in wire form (verify-ebatt-788-kt-hours.ts:80-90). */
function step(id: number, powerKw: number, startTime: number, endTime: number): Json {
  return {
    id, type: "dc", power: powerKw, current: (powerKw * WATTS_PER_KW) / SYSTEM_VOLTAGE,
    startTime, endTime, duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 1,
    description: `${powerKw} kW [${startTime},${endTime}]`,
  };
}

/** The certificate props, every figure from the live result (spec §5 key function). */
function certProps(result: IEEE485Result): IEEE485ComplianceCertProps {
  return {
    metadata: {
      title: "IEEE 485 Battery Sizing",
      reportType: "ieee485_compliance",
      generatedAt: new Date().toISOString(),
      reportId: "RA-793",
    },
    batterySpecs: {
      capacity: result.requiredCellCapacity,
      voltage: SYSTEM_VOLTAGE,
      type: "vrla",
      typeName: "VRLA (Valve Regulated Lead-Acid)",
      maxDOD: 0.7,
      temperature: 25,
      industry: "telecom",
      industryName: "Telecommunications",
      designMargin: 15,
    },
    calculations: {
      temperatureFactors: { Kt: result.temperatureFactor, adjustedPeukertN: 1.12, tempRateFactor: 0.98 },
      loadAnalysis: {
        totalDuration: result.totalDurationHours,
        avgCurrent: result.avgCurrent,
        peakCurrent: result.peakCurrent,
        peakToAverageRatio: result.peakToAverageRatio,
      },
      capacityFactors: {
        tempMarginAdjustment: result.tempMarginAdjustment,
        effectiveAgingFactor: result.agingFactor,
        effectiveEfficiency: result.effectiveEfficiency,
        totalMargin: result.designMargin * result.agingFactor,
      },
      finalCapacity: result.stringCapacity,
    },
    ieee485Result: result,
    pro: true,
  };
}

/** RA-793a: the live engine result of the fact-8 profile, or null (the leg records why). */
async function calculate(): Promise<IEEE485Result | null> {
  let out: IEEE485Result | null = null;
  await probe.leg("793a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      `${BASE_URL}${CALCULATE_PATH}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          loads: [step(1, 1.25, 0, 480), step(2, 3.75, 480, 481)],
          batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: SYSTEM_VOLTAGE,
        }),
      },
      { retries: 0, label: `${LABEL} 793a` },
    );
    let json: Json | null = null;
    try { json = JSON.parse(res.text) as Json; } catch { json = null; }
    const r = json?.result;
    if (res.status !== 200 || json?.success !== true || !r) {
      return `calculate → ${res.status}, success ${json?.success}, result ${typeof r}`;
    }
    const periods = Array.isArray(r.periods) ? (r.periods as Array<Json>) : [];
    const timeToEnd = periods[0]?.timeToEnd;
    const ok = r.requiredCellCapacity === EXPECTED_REQUIRED_AH && periods.length === 2 &&
      r.worstCaseKt === 1 && r.worstCaseKtPeriod === 1 && timeToEnd === 481;
    if (!ok) {
      return `required ${r.requiredCellCapacity}, periods ${periods.length}, worstCaseKt ${r.worstCaseKt} ` +
        `in P${r.worstCaseKtPeriod}, periods[0].timeToEnd ${timeToEnd} (spec amendment 3: do not edit the anchors)`;
    }
    const w = worstCaseKtHours(r as IEEE485Result);
    if (w.kind !== "hours" || w.period !== 1) {
      const seen = w.kind === "hours" ? `${w.kind} in period ${w.period} at ${w.hours.toFixed(5)} h` : w.kind;
      return `worstCaseKtHours ${seen}`;
    }
    out = r as IEEE485Result;
    return null;
  });
  return out;
}

/** Extract the certificate's text, or the exact error that stopped the render. */
async function renderCertificate(result: IEEE485Result): Promise<{ text: string | null; error: string | null }> {
  try {
    const [{ createElement }, { renderToBuffer }, certModule] = await Promise.all([
      import("react"),
      import("@react-pdf/renderer"),
      import("../src/components/tools/IEEE485ComplianceCert"),
    ]);
    const element = createElement(certModule.default, certProps(result)) as ReactElement<DocumentProps>;
    const buffer = await renderToBuffer(element);
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
    return { text: text.replace(/\s+/g, " ").trim(), error: null };
  } catch (err) {
    return { text: null, error: errorText(err) };
  }
}

/** Fallback 2: the exact producer of the Sizing Results rows, from the same live result. */
async function sizingRows(result: IEEE485Result): Promise<ReportTableRow[] | string> {
  try {
    const certModule = await import("../src/components/tools/IEEE485ComplianceCert");
    const rows = certModule.buildSizingResultsRows(certProps(result).batterySpecs, result);
    return rows.map((row) => ({ ...row }));
  } catch (err) {
    return errorText(err);
  }
}

/** RA-793b, RA-793c and RA-793d on the rendered text (or, on a render failure, the row producer). */
async function labelLegs(result: IEEE485Result): Promise<void> {
  const rendered = await renderCertificate(result);
  const fallbackRows = rendered.text === null ? await sizingRows(result) : null;
  const fallbackNote = rendered.text === null
    ? `fallback 2: renderToBuffer threw (${rendered.error})`
    : null;

  await probe.leg("793b", async (): Promise<LegVerdict> => {
    if (rendered.text !== null) {
      return rendered.text.includes(EXPECTED_ROW) ? null : `extracted text lacks "${EXPECTED_ROW}"`;
    }
    if (typeof fallbackRows === "string" || fallbackRows === null) return `${fallbackNote}; rows failed: ${fallbackRows}`;
    const row = fallbackRows[4];
    if (row?.parameter !== EXPECTED_LABEL || row?.value !== EXPECTED_PERIOD_CELL) {
      return `${fallbackNote}; rows[4] ${row?.parameter} = ${row?.value}`;
    }
    return fallbackNote;
  });

  await probe.leg("793c", async (): Promise<LegVerdict> => {
    if (rendered.text !== null) {
      return rendered.text.includes(RETIRED_LABEL) ? `extracted text still contains "${RETIRED_LABEL}"` : null;
    }
    if (typeof fallbackRows === "string" || fallbackRows === null) return `${fallbackNote}; rows failed: ${fallbackRows}`;
    const stale = fallbackRows.filter((row) => String(row.parameter).includes(RETIRED_LABEL));
    return stale.length === 0 ? fallbackNote : `${fallbackNote}; rows still carry ${RETIRED_LABEL}`;
  });

  await probe.leg("793d", async (): Promise<LegVerdict> => {
    if (rendered.text !== null) {
      const missing = ["Energy Capacity", "Peak-to-Average Current Ratio"].filter((s) => !rendered.text?.includes(s));
      return missing.length === 0 ? null : `extracted text lacks ${missing.join(", ")}`;
    }
    if (typeof fallbackRows === "string" || fallbackRows === null) return `${fallbackNote}; rows failed: ${fallbackRows}`;
    const names = fallbackRows.map((row) => String(row.parameter));
    const missing = ["Energy Capacity", "Peak-to-Average Current Ratio"].filter((s) => !names.includes(s));
    return missing.length === 0 ? fallbackNote : `${fallbackNote}; rows lack ${missing.join(", ")}`;
  });
}

function failAll(ids: string[], detail: string): void {
  for (const leg of ids) probe.fail(leg, detail);
}

async function main(): Promise<void> {
  console.log(`EBATT-793 §8.A largest-term Kt label against ${BASE_URL}`);
  const result = await calculate();
  if (result === null) failAll(["793b", "793c", "793d"], "no result (RA-793a failed)");
  else await labelLegs(result);
  process.exit(probe.finish());
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-793 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
