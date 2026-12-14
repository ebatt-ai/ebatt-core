/**
 * EBATT-763 Sprint 2 (#924) — the paid IEEE 485 PDF prints no IEEE 485 method
 * or clause attribution for lithium and NiCd, outside the stated disclaimers,
 * and keeps every lead-acid attribution for vrla.
 *
 * A real `renderToBuffer` + `unpdf` read-back (spec §5 Sprint 2 cases 1–3). The
 * oracle strips the allowlisted disclaimers whitespace-tolerantly (PDF line
 * wrapping can split one), then asserts the remainder names neither
 * `IEEE (Std) 485` nor a `§<digit>` clause. Non-vacuity comes first in every
 * case: an absence check over a document that failed to render passes on "".
 *
 * Case "metadata title" covers spec site 1, which `unpdf` cannot see: the
 * `<Document title>` prop is PDF metadata, not page text.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { DocumentProps } from '@react-pdf/renderer';
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';
import type { IEEE485PDFReportProps } from '@/generated/types';
import {
  IEEE485_ACCURACY_NOTICE,
  IEEE485_METHOD_NOTE,
} from '@/lib/calculations/shared/constants-public';
import { SIZING_PROVENANCE_COPY } from '@/lib/calculations/shared/sizing-provenance';
import {
  GENERIC_BELOW_TABLE_NOTE,
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_REPORT_TITLE,
  GENERIC_TEMPERATURE_BASIS,
  outOfScopeChemistryNotes,
} from '@/lib/calculations/shared/ieee485-chemistry-scope';
import {
  NICAD_COMPLIANCE_HEADING,
  NICAD_METHOD_HEADING,
  NICAD_PROVENANCE_COPY,
  NICAD_REPORT_TITLE,
} from '@/lib/calculations/shared/nicad-surfaces';
import { NICAD_METHOD_NOTE_TABLE } from '@/lib/calculations/shared/nicad-method';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';
import { makeIEEE485Props } from './ieee485-pdf-report-fixture';

type OutOfScope = 'lithium' | 'nicad';

const TYPE_NAMES: Record<OutOfScope, string> = {
  lithium: 'Lithium-Ion',
  nicad: 'NiCd (Nickel-Cadmium)',
};

const ATTRIBUTION = /IEEE\s*(Std\s*)?485/;
const CLAUSE = /§\s*\d/;

/** The disclaimers that may name IEEE 485 or a clause (spec §5 Sprint 2 case 1). */
const ALLOWLIST: readonly string[] = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_PROVENANCE_COPY,
  GENERIC_TEMPERATURE_BASIS,
  IEEE485_ACCURACY_NOTICE.heading,
  IEEE485_ACCURACY_NOTICE.body,
  SIZING_PROVENANCE_COPY['out-of-scope-chemistry'],
];

/**
 * A regex matching `phrase` with any whitespace (or none) between its words,
 * and an optional renderer hyphen-break (`spe- cific`) inside each word:
 * @react-pdf hyphenates long lines, which an exact `replace` cannot match.
 * It still matches only the allowlisted phrase, never a bare "IEEE 485".
 */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).map(escape).join('(?:-\\s*)?'));
  return new RegExp(words.join('\\s*'), 'g');
}

/** Collapse whitespace, then remove every allowlisted disclaimer. */
function stripDisclaimers(text: string): string {
  let rest = text.replace(/\s+/g, ' ');
  for (const phrase of ALLOWLIST) rest = rest.replace(tolerant(phrase), ' ');
  return rest;
}

/** The 160 characters around the first match, for a failure message. */
function around(text: string, pattern: RegExp): string {
  const at = text.search(pattern);
  return at < 0 ? '' : `found outside the disclaimers: …${text.slice(Math.max(0, at - 80), at + 80)}…`;
}

/**
 * The engine's notes for an out-of-scope chemistry at 30 °C. EBATT-993: NiCd
 * carries the EBATT-964 method note so the 1115 surface actually renders; the
 * uncited margin and temperature notes follow (`engine-ieee485.ts`,
 * clauseCite(false, …)).
 */
function sprint1Notes(chemistry: OutOfScope): string[] {
  return [
    ...outOfScopeChemistryNotes(chemistry),
    ...(chemistry === 'nicad' ? [NICAD_METHOD_NOTE_TABLE] : []),
    'Design margin of 10% applied.',
    'Temperature correction factor 1.000 applied.',
  ];
}

function outOfScopeProps(
  chemistry: OutOfScope,
  temperature: number,
): IEEE485PDFReportProps {
  const base = makeIEEE485Props({ loadCount: 2, periodCount: 3 });
  if (!base.ieee485Result) throw new Error('fixture must carry an ieee485Result');
  return {
    ...base,
    batterySpecs: {
      ...base.batterySpecs,
      type: chemistry,
      typeName: TYPE_NAMES[chemistry],
      temperature,
    },
    ieee485Result: {
      ...base.ieee485Result,
      complianceNotes: sprint1Notes(chemistry),
      sizingProvenance: 'out-of-scope-chemistry',
    },
  };
}

function render(props: IEEE485PDFReportProps): Promise<string> {
  return renderText(
    React.createElement(BatteryReport, props) as React.ReactElement<DocumentProps>,
  );
}

describe('EBATT-763 paid PDF — out-of-scope chemistries carry no IEEE 485 attribution', () => {
  it.each<OutOfScope>(['lithium', 'nicad'])(
    'should print no IEEE 485 or clause cite outside the disclaimers for %s at 30 °C',
    async (chemistry) => {
      const text = await render(outOfScopeProps(chemistry, 30));

      if (chemistry === 'nicad') {
        // EBATT-993: the NiCd PDF states the 1115 method and no generic label
        // in its Engineering Notes. Non-vacuity first.
        for (const needle of [
          'Engineering Notes',
          'Duty Cycle Worksheet',
        ]) {
          expect(text, `the NiCd PDF did not render "${needle}"`).toContain(needle);
        }
        expect(tolerant(NICAD_REPORT_TITLE).test(text)).toBe(true);
        expect(tolerant(NICAD_METHOD_HEADING).test(text)).toBe(true);
        expect(tolerant(NICAD_COMPLIANCE_HEADING).test(text)).toBe(true);
        expect(tolerant(NICAD_PROVENANCE_COPY).test(text)).toBe(true);
        expect(text).not.toContain(GENERIC_ESTIMATE_REPORT_TITLE);
        expect(text).not.toContain('Calculation Notes');
      } else {
        for (const needle of [
          GENERIC_ESTIMATE_REPORT_TITLE,
          'Engineering Notes',
          'Duty Cycle Worksheet',
          'Calculation Notes',
        ]) {
          expect(text, `the ${chemistry} PDF did not render "${needle}"`).toContain(needle);
        }
        expect(tolerant(GENERIC_ESTIMATE_LABEL).test(text)).toBe(true);
      }

      const rest = stripDisclaimers(text);
      expect(ATTRIBUTION.test(rest), around(rest, ATTRIBUTION)).toBe(false);
      expect(CLAUSE.test(rest), around(rest, CLAUSE)).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should keep every lead-acid attribution for vrla (control)',
    async () => {
      const text = await render(makeIEEE485Props({ loadCount: 2, periodCount: 3 }));
      expect(text).toContain('IEEE 485 Battery Sizing Report');
      expect(text).toContain('Per IEEE Std 485-2020');
      expect(tolerant(IEEE485_METHOD_NOTE).test(text)).toBe(true);
      expect(text).toContain('IEEE 485-2020 Compliance');
      expect(text).not.toContain(GENERIC_ESTIMATE_REPORT_TITLE);
      expect(text).not.toContain('Calculation Notes');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the generic below-table note, not the IEEE 485 one, for lithium at 0 °C',
    async () => {
      const text = await render(outOfScopeProps('lithium', 0));
      expect(tolerant(GENERIC_BELOW_TABLE_NOTE).test(text)).toBe(true);
      expect(text).not.toMatch(/not\s*an\s*IEEE\s*485\s*value/);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('EBATT-763 paid PDF — document metadata title (site 1)', () => {
  // `BatteryReport` calls no hooks, so it can be called as a plain function and
  // the returned `<Document>` element's props read directly.
  const titleOf = (props: IEEE485PDFReportProps): unknown =>
    (BatteryReport(props) as React.ReactElement<DocumentProps>).props.title;

  it('should title the lithium document as a generic estimate', () => {
    expect(titleOf(outOfScopeProps('lithium', 30))).toBe(GENERIC_ESTIMATE_REPORT_TITLE);
  });

  it('should title the draft lithium document as a generic estimate draft', () => {
    expect(titleOf({ ...outOfScopeProps('lithium', 30), tier: 'draft' })).toBe(
      `${GENERIC_ESTIMATE_REPORT_TITLE} - Draft Evaluation`,
    );
  });

  it('should title the NiCd document with the IEEE 1115 method', () => {
    expect(titleOf(outOfScopeProps('nicad', 30))).toBe(NICAD_REPORT_TITLE);
  });

  it('should title the draft NiCd document with the draft suffix', () => {
    expect(titleOf({ ...outOfScopeProps('nicad', 30), tier: 'draft' })).toBe(
      `${NICAD_REPORT_TITLE} - Draft Evaluation`,
    );
  });

  it('should keep the IEEE 485 metadata title for vrla', () => {
    expect(titleOf(makeIEEE485Props({ loadCount: 2, periodCount: 3 }))).toBe(
      'IEEE 485 Battery Sizing Report',
    );
  });
});
