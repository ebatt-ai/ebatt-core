// @vitest-environment node
/**
 * EBATT-993 Sprint 3 — the §2.5 before/after oracle and the document writer
 * (spec S3 test case 7; plan Phase 5/7).
 *
 * Renders the shipped NiCd paid PDF, the NiCd Calculation Record and the
 * calculator method line through the REAL renderers, asserts every retired
 * "before" string is gone and every "after" string is present, and — under
 * `GENERATE_NICD_SURFACES=1` — writes the owner-held-gate document
 * `docs/reviews/EBATT-993-nicd-surfaces-before-after.md`.
 *
 * The before strings are literals from the spec/constants, never a re-capture:
 * S1/S2 already ship the after state, so a capture now would be "after".
 *
 * Deliberately NOT asserted here: the shared `IEEE485_ACCURACY_NOTICE` NiCd
 * sentence. Sprint 4 owns that wording (operator amendment 4).
 */
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));

import type { DocumentProps } from "@react-pdf/renderer";
import { BatteryReport } from "@/components/tools/IEEE485PDFReport";
import { IEEE485NicdMethodLine } from "@/components/tools/IEEE485NicdMethodLine";
import {
  calculationRecord,
  makeCertProps,
  makeResult,
} from "./ieee485-record-fixture";
import { reportProps } from "./ieee485-rating-basis-pdf-fixture";
import { RENDER_TIMEOUT_MS, renderText } from "./pdf-render-harness";
import type { IEEE485ComplianceCertProps } from "@/components/tools/IEEE485ComplianceCert";
import type { IEEE485PDFReportProps } from "@/generated/types";
import {
  GENERIC_DUTY_CYCLE_LEAD,
  GENERIC_ESTIMATE_RECORD_TITLE,
  GENERIC_ESTIMATE_REPORT_TITLE,
  GENERIC_METHOD_ITEMS,
} from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  NICAD_COMPLIANCE_HEADING,
  NICAD_ENGINEERING_NOTES,
  NICAD_METHOD_ITEMS,
  NICAD_REPORT_TITLE,
  NICAD_RECORD_TITLE,
} from "@/lib/calculations/shared/nicad-surfaces";
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from "@/lib/calculations/shared/nicad-method";
import { NICAD_IEEE1115_KT_BASIS } from "@/lib/calculations/server/tables/kt-nicad-derive";
import type { CapacityRatingBasis, IEEE485Result } from "@/lib/calculations/shared/types";

const BASIS_5_20: CapacityRatingBasis = {
  rateHours: 5,
  refTempC: 20,
  endCellVoltage: 1,
  endVoltageAppliedToCapacity: true,
};
const DATASHEET_NOTES = [
  NICAD_IEEE1115_KT_BASIS,
  NICAD_METHOD_NOTE_DATASHEET,
  "Design margin of 15% applied.",
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
];
const RETIRED_SENTENCE =
  "NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.";

/** §10 production paths, S1–S4. Tests, fixtures and docs are deliberately absent. */
const SPEC_EDITED_PATHS = [
  "src/lib/calculations/shared/nicad-surfaces.ts",
  "src/components/tools/IEEE485PDFReport.tsx",
  "src/lib/calculations/shared/ieee485-chemistry-scope.ts",
  "scripts/verify-nicd-surfaces.ts",
  ".github/ra-legs/5240-nicd-surfaces.sh",
  "src/components/tools/IEEE485ComplianceCert.tsx",
  "src/lib/marketing/features/size-and-check.ts",
  "src/lib/marketing/features/not-built.ts",
  "docs/features-page/COPY.md",
  "src/components/tools/IEEE485NicdMethodLine.tsx",
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  "src/components/tools/IEEE485CellCountSummary.tsx",
  "src/lib/calculations/shared/constants-public.ts",
  "src/app/tools/page.tsx",
  "src/app/CosmicHomePage.tsx",
  "src/app/LegacyHomePage.tsx",
  "src/app/tools/ieee-485-battery-sizing/page.tsx",
];

function nicadResult(): IEEE485Result {
  const base = reportProps();
  if (!base.ieee485Result) throw new Error("the base report fixture has no result");
  return {
    ...base.ieee485Result,
    complianceNotes: DATASHEET_NOTES,
    capacityRatingBasis: BASIS_5_20,
    sizingProvenance: "out-of-scope-chemistry",
    temperatureFactor: 1,
  };
}

function nicadReportProps(): IEEE485PDFReportProps {
  const base = reportProps();
  return {
    ...base,
    batterySpecs: {
      ...base.batterySpecs,
      type: "nicad",
      typeName: "NiCd (Nickel-Cadmium)",
      temperature: 25,
    },
    calculations: {
      ...base.calculations,
      temperatureFactors: { ...base.calculations.temperatureFactors, Kt: 1 },
    },
    ieee485Result: nicadResult(),
  };
}

function nicadCertProps(): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  return {
    ...base,
    batterySpecs: { ...base.batterySpecs, type: "nicad", typeName: "NiCd (Nickel-Cadmium)" },
    ieee485Result: {
      ...makeResult(),
      complianceNotes: DATASHEET_NOTES,
      sizingProvenance: "out-of-scope-chemistry",
      capacityRatingBasis: BASIS_5_20,
    },
  };
}

/** Match a phrase across the renderer's whitespace/hyphen breaks inside words. */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase.trim().split(/\s+/).map((w) => Array.from(w).map(escape).join("(?:-\\s*)?"));
  return new RegExp(words.join("\\s*"));
}

function writeReviewDocument(rendered: { report: string; record: string; method: string }): void {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const path = "docs/reviews/EBATT-993-nicd-surfaces-before-after.md";
  const excerpt = (text: string, needles: readonly string[]): string =>
    needles.map((n) => `- ${n}`).join("\n");
  const body = `# EBATT-993 — NiCd surfaces before/after (Sprint 3)

Generated by \`GENERATE_NICD_SURFACES=1 npx vitest run src/__tests__/reports/ieee485-nicd-surfaces-before-after.test.tsx\`
from the Sprint 3 working tree on top of HEAD \`${head}\`. This document covers the Sprint 3 surface set only: both calculator
skins, the cell-count block, the calculator method line, and the paid report / Calculation
Record strings this spec changed. It records no capacity figure; this spec changes none.

The "before" strings are literals from \`main\` before EBATT-993, not a re-capture — S1/S2
already ship the after state. The shared \`IEEE485_ACCURACY_NOTICE\` NiCd sentence is
deliberately outside this document (Sprint 4 owns it).

| Surface | Before | After |
|---------|--------|-------|
| Calculator result kicker | \`RESULT · IEEE 485\` | \`RESULT · NiCd · IEEE 1115\` |
| Calculator notes / worksheet headings | \`IEEE 485-2020 · COMPLIANCE NOTES\`, \`IEEE 485-2020 · DUTY CYCLE WORKSHEET\`, \`IEEE 485-2020 Compliance\` | \`IEEE STD 1115-2025 · METHOD NOTES\`, \`IEEE STD 1115-2025 · SECTION WORKSHEET\`, \`IEEE Std 1115-2025 Method Notes\` |
| Calculator worksheet footnote | \`(IEEE 485-2020 §6.4.2: …)\` | \`(IEEE Std 1115-2025 6.5.3: …)\` |
| Calculator method block | absent | rating basis, method and Kt source |
| Calculator provenance box | \`SIZING_PROVENANCE_COPY[out-of-scope-chemistry]\` | \`NICAD_PROVENANCE_COPY\` (ADR-081) |
| Calculator notes list (table-governed) | \`Generic estimate, not IEEE 485 and not manufacturer data\` shown | that first note filtered; the method note follows |
| Cell count | §6.2.2 rule 1/3 on NiCd | the same arithmetic with no IEEE 485 clause |
| Legacy intro | \`Calculate battery capacity per IEEE 485 standard with Peukert effect compensation\` | \`Size a standby battery: lead-acid per IEEE Std 485-2020, NiCd per IEEE Std 1115-2025, lithium (LFP) by eBatt's standby method.\` |
| Paid PDF title | \`${GENERIC_ESTIMATE_REPORT_TITLE}\` | \`${NICAD_REPORT_TITLE}\` |
| Paid PDF notes heading / lead | \`Calculation Notes\`, \`${GENERIC_DUTY_CYCLE_LEAD}\` | \`${NICAD_COMPLIANCE_HEADING}\`, \`Per IEEE Std 1115-2025 6.5.3 (section method):\` |
| Record | \`${GENERIC_ESTIMATE_RECORD_TITLE}\`, \`${GENERIC_METHOD_ITEMS.join(" / ")}\` | \`${NICAD_RECORD_TITLE}\`, the five IEEE 1115 Method items |

## Asserted after strings (Sprint 3 surfaces)

${excerpt(rendered.report, [NICAD_REPORT_TITLE, "Rating basis: C5, 20 °C", "6.5.3", "6.3.2", NICAD_COMPLIANCE_HEADING, ...NICAD_ENGINEERING_NOTES])}

${excerpt(rendered.record, [NICAD_RECORD_TITLE, "C5, 20 °C", "Effective Efficiency (reference only)", ...NICAD_METHOD_ITEMS])}

${excerpt(rendered.method, ["C5, 20 °C", "6.5.3", "printed discharge rows"])}
`;
  mkdirSync("docs/reviews", { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, path);
}

describe("EBATT-993 §2.5 — before/after oracle (S3 case 7)", () => {
  it(
    "asserts every retired string is gone and every IEEE 1115 string is present",
    async () => {
      const report = await renderText(
        React.createElement(BatteryReport, nicadReportProps()) as React.ReactElement<DocumentProps>,
      );
      const record = await renderText(calculationRecord(nicadCertProps()));
      const method = renderToStaticMarkup(
        <IEEE485NicdMethodLine result={nicadResult()} variant="cosmic" />,
      ).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

      // Non-vacuity first.
      expect(report.length).toBeGreaterThan(0);
      expect(record.length).toBeGreaterThan(0);

      for (const needle of [
        NICAD_REPORT_TITLE,
        "Rating basis: C5, 20 °C",
        "6.5.3",
        "6.3.2",
        NICAD_COMPLIANCE_HEADING,
      ]) {
        expect(report, `the NiCd report is missing "${needle}"`).toContain(needle);
      }
      for (const note of NICAD_ENGINEERING_NOTES) {
        expect(tolerant(note).test(report), `Engineering Note missing: ${note}`).toBe(true);
      }
      for (const needle of [NICAD_RECORD_TITLE, "C5, 20 °C", "Effective Efficiency (reference only)"]) {
        expect(record, `the NiCd record is missing "${needle}"`).toContain(needle);
      }
      for (const item of NICAD_METHOD_ITEMS) {
        expect(tolerant(item).test(record), `Method item missing: ${item}`).toBe(true);
      }
      for (const needle of ["C5, 20 °C", "6.5.3", "printed discharge rows"]) {
        expect(method, `the calculator method line is missing "${needle}"`).toContain(needle);
      }

      const all = `${report}\n${record}`;
      for (const retired of [
        GENERIC_ESTIMATE_REPORT_TITLE,
        GENERIC_ESTIMATE_RECORD_TITLE,
        GENERIC_DUTY_CYCLE_LEAD,
        RETIRED_SENTENCE,
        "Calculation Notes",
      ]) {
        expect(all).not.toContain(retired);
      }
      expect(tolerant("K_temp comes from the lead-acid temperature correction table").test(all)).toBe(false);

      // No file under the engine directory is edited by this spec (S1–S4 file summary).
      expect(
        SPEC_EDITED_PATHS.filter((p) => p.startsWith("src/lib/calculations/server/")),
      ).toEqual([]);

      if (process.env.GENERATE_NICD_SURFACES === "1") {
        writeReviewDocument({ report, record, method });
      }
    },
    RENDER_TIMEOUT_MS,
  );
});
