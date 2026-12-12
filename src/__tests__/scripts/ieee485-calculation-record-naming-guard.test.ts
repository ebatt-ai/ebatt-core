/**
 * EBATT-424 Sprint 2 guard: the IEEE 485 artifact is named a Calculation
 * Record on every surface that names it — and ONLY on those surfaces.
 *
 * Why this file exists (spec §8.1): removals are self-evidencing, additions and
 * renames are not. Before this guard, NOTHING in the suite asserted the
 * doc-register label (`doc-register/types.ts`), the three design-package
 * literals, or the report-type badge value. A rename that missed any of them
 * produced an identical exit code to one that did not — §8.1 calls that
 * "no guard", blocking rather than a note.
 *
 * Static-source only: `readFileSync` + regex, no module evaluation. Several of
 * the scanned files import `@react-pdf/renderer` at module scope, and several
 * are client components; importing them would turn a `scripts/` guard into a
 * component test. This matches the family convention
 * (`ieee485-methodology-claims-guard.test.ts:14-18`,
 * `ieee485-accuracy-notice-guard.test.ts`). Every assertion matches on CONTENT,
 * never on a line number.
 *
 * TWO LEGS — BOTH ARE LOAD-BEARING. Do not delete Leg 2 to make a sweep pass.
 *   Leg 1 pins the surfaces that MUST have moved.
 *   Leg 2 pins the §4.1 surfaces that MUST NOT have moved. §10 names "a rename
 *     sweep breaching §4.1" as this spec's secondary risk; Leg 2 is the control
 *     for it, converting the exclusion table from prose into a failing test.
 *     Every Leg-2 entry carries the reason it is excluded, because the spec's
 *     own §4.1 does — a verdict without a reason is what gets swept next time.
 *
 * KEYS ARE NOT NAMES. `ieee485_compliance`, `compliance_cert`, `CERT485` and
 * `ieee485-cert-` are identifiers in persisted D1 rows and API payloads (§4.2).
 * This guard deliberately asserts nothing about them; only the human-readable
 * VALUES moved.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CALCULATION_RECORD_TITLE,
  CALCULATION_RECORD_LABEL,
  CALCULATION_RECORD_FILENAME_SLUG,
} from "@/lib/reports/calculation-record-naming";

function read(relPath: string): string {
  const abs = join(process.cwd(), relPath);
  // Fail loudly rather than passing silently on a renamed or deleted file.
  expect(existsSync(abs), `${relPath} is missing — this guard is scanning nothing`).toBe(
    true,
  );
  return readFileSync(abs, "utf-8");
}

/** The old genre, in both its prose and its slug form. */
const OLD_PROSE = /compliance\s+certificate/i;
const OLD_SLUG = /compliance-certificate/i;

/* ─── §9: the naming decision itself ─── */

describe("EBATT-424 §9 — the artifact's name is recorded in one place", () => {
  it("pins the three registers so the choice is changeable in one pass", () => {
    // §9 rules the wording an open naming decision and requires the choice be
    // changeable in one pass. If a future owner ruling picks different wording,
    // THIS is the assertion to update — then the whole sweep follows.
    expect(CALCULATION_RECORD_TITLE).toBe(
      "IEEE 485-2020 Battery Sizing Calculation Record",
    );
    expect(CALCULATION_RECORD_LABEL).toBe("IEEE 485 Calculation Record");
    expect(CALCULATION_RECORD_FILENAME_SLUG).toBe("ieee485-calculation-record");
  });

  it("keeps the naming module free of React, PDF and Node-builtin imports (R4)", () => {
    // It is imported by server-side surfaces (doc-register/types.ts,
    // package-tools.ts) as well as by the PDF component. A stray import here
    // drags a renderer or a Node builtin onto a Worker surface.
    const src = read("src/lib/reports/calculation-record-naming.ts");
    expect(src).not.toMatch(/^\s*import\s/m);
  });
});

/* ─── Leg 1 — surfaces that MUST carry the new genre ─── */

interface RenamedSurface {
  readonly path: string;
  /** Substring that must now be present. */
  readonly requires: string;
  /** Why this surface names the artifact — kept so the next author can judge. */
  readonly why: string;
  /**
   * Exact substrings whose LINE is exempt from the old-genre absence scan below,
   * because that line names a DIFFERENT artifact that §4.1 excludes.
   *
   * This is deliberately narrow: an exemption is a whole line matched by an
   * exact string, not a regex and not a whole file. Widening one to silence a
   * fresh miss re-opens the half-rename hole (§2.2). Each entry must name the
   * §4.1 clause that justifies it, and each is ALSO pinned positively in Leg 2.
   */
  readonly exemptLinesContaining?: readonly string[];
}

const RENAMED_SURFACES: readonly RenamedSurface[] = [
  {
    path: "src/components/tools/IEEE485ComplianceCertDownload.tsx",
    requires: "CALCULATION_RECORD_FILENAME_SLUG",
    why: "the saved filename and button copy — the thing that circulates (§2.2)",
  },
  {
    path: "src/lib/doc-register/types.ts",
    requires: "CERT485: CALCULATION_RECORD_LABEL",
    why: "the doc-register label; no other test covered it (§8.1 cycle B)",
    // `CERT50272` sits on the next line of the SAME object and is excluded by
    // §4.1 (the hydrogen-venting product, no owner ruling). Leg 2 pins it
    // positively, so exempting its line here cannot hide its removal.
    exemptLinesContaining: ["CERT50272: 'EN 50272-2 Compliance Certificate'"],
  },
  {
    path: "src/lib/reports/components.tsx",
    requires: "ieee485_compliance: CALCULATION_RECORD_LABEL",
    why: "the badge printed in the document's own header (§4.2)",
  },
  {
    path: "src/app/design-packages/[packageId]/DesignPackageDetailClient.tsx",
    requires: "compliance_cert: CALCULATION_RECORD_LABEL",
    why: "the design-package detail list row (§2.2)",
  },
  {
    path: "src/lib/ai/tools/package-tools.ts",
    requires: "label: CALCULATION_RECORD_LABEL",
    why: "the AI tool's deliverable listing — a fifth copy the spec did not name",
  },
  {
    path: "src/lib/design-package/compiler-filing.tsx",
    requires: "compliance_cert: CALCULATION_RECORD_LABEL",
    why: "the title POSTed into D1 doc_register.title for NEW filings",
  },
  {
    path: "src/lib/design-package/compiler.tsx",
    requires: "CALCULATION_RECORD_FILENAME_SLUG",
    why: "the second, parallel compiler's zip entry name — an independent literal",
  },
  {
    path: "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
    requires: 'data-testid="ieee485-calculation-record-mount"',
    why: "the mount id the deliverables tests address (§2.2)",
  },
  {
    path: "src/lib/ai/system-prompts.ts",
    requires: '"Download ${CALCULATION_RECORD_LABEL}"',
    why:
      "the assistant's own action chip after `calculateIEEE485`, and the " +
      "design-package item list — the artifact is NAMED to the user in chat " +
      "before they ever reach the tool page (§3.8). Nothing scanned this file " +
      "before, so the miss survived a whole sweep and a review",
    // The NEXT line of the same mapping is the `calculateH2Zones` chip, whose
    // download IS the EN 50272-2 compliance certificate — excluded by §4.1 (the
    // hydrogen-venting product, no owner ruling). Leg 2 pins it positively, so
    // exempting its line here cannot hide its removal.
    exemptLinesContaining: [
      '"Download compliance certificate" (href: /tools/hydrogen-venting-calculator)',
    ],
  },
];

describe("EBATT-424 Leg 1 — every naming surface carries the Calculation Record genre", () => {
  for (const surface of RENAMED_SURFACES) {
    it(`${surface.path} names the artifact a Calculation Record`, () => {
      const src = read(surface.path);
      expect(
        src,
        `${surface.path} no longer contains \`${surface.requires}\`. This is ` +
          `${surface.why}. EBATT-424 §3.8: the genre changes everywhere the ` +
          "artifact is NAMED, not only where the document is rendered. Restore " +
          "it, or — if the name itself was re-ruled — update the §9 pin above " +
          "and every entry in this table together",
      ).toContain(surface.requires);
    });
  }
});

describe("EBATT-424 Leg 1 — the old genre is gone from those same surfaces", () => {
  for (const surface of RENAMED_SURFACES) {
    it(`${surface.path} no longer says "compliance certificate"`, () => {
      const exempt = surface.exemptLinesContaining ?? [];
      // Drop only the lines naming a §4.1-excluded artifact, then scan the rest.
      const src = read(surface.path)
        .split("\n")
        .filter((line) => !exempt.some((e) => line.includes(e)))
        .join("\n");
      // Absence alone would be satisfied by deleting the surface; the presence
      // case above is its partner. Both must hold.
      expect(
        OLD_PROSE.test(src),
        `${surface.path} still contains the prose "Compliance Certificate". ` +
          "A half-renamed artifact is exactly the incoherent state §2.2 " +
          "objects to — renaming the heading and not the thing that " +
          "circulates changes the screen, not the document",
      ).toBe(false);
      expect(
        OLD_SLUG.test(src),
        `${surface.path} still contains the slug "compliance-certificate" ` +
          "(a filename or zip entry). §7 A6: the saved filename must no longer " +
          "say compliance certificate",
      ).toBe(false);
    });
  }
});

/* ─── Leg 2 — the §4.1 exclusions that MUST NOT have moved ─── */

interface ExcludedSurface {
  readonly path: string;
  /** Substring that must STILL be present, untouched by the sweep. */
  readonly preserves: string;
  /** The §4.1 reason. Read it before deciding this entry is stale. */
  readonly why: string;
}

const EXCLUDED_SURFACES: readonly ExcludedSurface[] = [
  {
    path: "src/components/manufacturer/VendorDocumentAttachments.tsx",
    preserves: '{ value: "CERT485", label: "IEEE 485 certificate" }',
    why:
      "§4.1: a VENDOR-SUPPLIED certificate. It genuinely IS a certificate — the " +
      "vendor issued it and stands behind it (PRD §2 step 3). `CERT485` is not " +
      "excludable as a token: it denotes both this vendor upload category and " +
      "our own produced document (§4.2), so the two must be told apart by site",
  },
  {
    path: "src/lib/doc-register/types.ts",
    preserves: "CERT50272: 'EN 50272-2 Compliance Certificate'",
    why:
      "§4.1: the hydrogen-venting product. The owner ruled on the IEEE 485 " +
      "document only; sweeping EN 50272 in is a decision that has not been made",
  },
  {
    path: "src/lib/reports/components.tsx",
    preserves: "en50272_compliance: 'EN 50272-2 Compliance'",
    why:
      "§4.2: the sibling key in the SAME object. A 'rename the compliance " +
      "labels' edit breaches §4.1 in a single line and looks reasonable to " +
      "anyone who has not read it",
  },
  {
    path: "src/app/methodology/page.tsx",
    preserves: 'component: "Compliance certificates"',
    why:
      "§2.2 lists this row, but §4.1 excludes it and §4.1 carries reasons while " +
      "§2.2 carries only a list. The row scores a VENDOR-HELD certificate " +
      "(its own inputs field reads 'standards held, currency (expired = 0), " +
      "cert verifiability'), and the table carries a cross-repo invariant to " +
      "atlas/confidence/engine.py::WEIGHTS (ATLAS-009). Renaming it " +
      "desynchronises eBatt from Atlas. ESCALATED for owner confirmation in the " +
      "EBATT-424 Sprint 2 builder handoff — if the owner rules it IS in scope, " +
      "the Atlas side must move in the same decision, not unilaterally here",
  },
  {
    path: "src/lib/ai/system-prompts.ts",
    preserves:
      '"Download compliance certificate" (href: /tools/hydrogen-venting-calculator)',
    why:
      "§4.1: the `calculateH2Zones` chip offers the EN 50272-2 document, whose " +
      "genre the owner has NOT ruled on. It sits one line below the IEEE 485 " +
      "chip and carried byte-identical copy, so the two are one careless " +
      "find-and-replace apart. This entry is the positive cross-pin for the " +
      "Leg-1 exemption on the same file — the exemption cannot hide a deletion",
  },
  {
    path: "src/components/quotes/PurchaseOrderDownload.tsx",
    preserves: "Pattern: follows IEEE485ComplianceCertDownload.tsx",
    why:
      "§4.1 names this doc comment explicitly and warns 'a rename sweep touches " +
      "them'. It is a pointer to a FILE that still has that name — the file was " +
      "not renamed, only the genre it produces. Rewriting it to say " +
      "'CalculationRecordDownload' would point at nothing",
  },
  {
    path: "src/lib/atlas/recommendation-types.ts",
    preserves: "certificateCount: number",
    why:
      "§4.1: third-party certifications a VENDOR HOLDS, evidence in the " +
      "recommendation engine. Unrelated to our produced document, and the field " +
      "is a persisted-payload identifier besides (§4.2)",
  },
  {
    path: "src/components/tools/EN50272ComplianceCertDownload.tsx",
    preserves: "DOWNLOAD_BUTTON_LABEL",
    why:
      "§4.1: the EN 50272-2 download button carries byte-identical copy to the " +
      "IEEE 485 one. A find-and-replace across the repo takes it silently. " +
      "Claim-accuracy OD-1 re-ruled its wording in EBATT-825; the button now " +
      "reads the copy module's DOWNLOAD_BUTTON_LABEL, so this entry pins the " +
      "wiring rather than the old literal",
  },
  {
    path: "src/lib/calculations/shared/h2-venting-copy.ts",
    preserves: 'DOWNLOAD_BUTTON_LABEL = "Download Calculation Certificate"',
    why:
      "§4.1: the single source of the EN 50272-2 button copy. Claim-accuracy " +
      "OD-1 moved the literal here in EBATT-825; pinning the whole one-line " +
      "assignment keeps the value and its import name together",
  },
];

describe("EBATT-424 Leg 2 — the §4.1 exclusions survived the rename sweep", () => {
  for (const surface of EXCLUDED_SURFACES) {
    it(`${surface.path} keeps its excluded compliance-certificate wording`, () => {
      const src = read(surface.path);
      expect(
        src,
        `${surface.path} no longer contains \`${surface.preserves}\`. ` +
          `REASON IT IS EXCLUDED: ${surface.why}. If you are here because a ` +
          "rename sweep went red, the sweep is wrong, not this assertion — " +
          "EBATT-424 §10 names exactly this breach as the spec's secondary risk",
      ).toContain(surface.preserves);
    });
  }

  it("the package-checklist slot covering BOTH doc types names both genres", () => {
    // package-checklist.ts's `certs` slot is the one surface where a §4.1
    // exclusion and a renamed artifact share a single user-visible heading
    // (docTypes: ['CERT485','CERT50272']). It belongs to neither leg: the
    // absence leg cannot hold for a line that must keep saying "Compliance
    // Certificates" for the EN 50272 half, and Leg 2 alone would let the
    // calculation record stay filed under a compliance-certificate heading.
    // So it is pinned here, in both directions at once.
    const src = read("src/lib/project-workspace/package-checklist.ts");
    expect(
      src,
      "the `certs` checklist slot no longer names the Calculation Record. It " +
        "aggregates CERT485 (renamed by EBATT-424) with CERT50272 (§4.1, " +
        "unchanged), so its heading must name both genres — filing the " +
        "calculation record under a compliance-certificate heading is the " +
        "half-rename §2.2 objects to",
    ).toContain("label: 'Calculation Record & Compliance Certificates'");
    expect(
      src,
      "the `certs` slot's docTypes changed. The label wording is in scope; the " +
        "persisted CERT485/CERT50272 identifiers are NOT (§4.2)",
    ).toContain("docTypes: ['CERT485', 'CERT50272']");
  });

  it("the EN 50272-2 certificate component still exists and is still a certificate", () => {
    const src = read("src/components/tools/EN50272ComplianceCert.tsx");
    expect(
      OLD_PROSE.test(src) || /certificate/i.test(src),
      "EN50272ComplianceCert.tsx no longer reads as a certificate. §4.1: the " +
        "hydrogen-venting product's genre is a SEPARATE owner decision that has " +
        "not been made. Sweeping it in is the 'more precisely wrong' move this " +
        "spec exists to avoid",
    ).toBe(true);
  });
});
