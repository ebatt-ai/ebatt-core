// @vitest-environment node
/**
 * EBATT-427 Sprint 2 — the IEEE 485 accuracy notice on the exported single-line
 * diagram (SPEC §5.2, journey J3).
 *
 * WHY THESE ASSERT RENDERED BYTES, NOT AN ELEMENT TREE. SPEC §5.2 specified four
 * element-tree cases because SPEC §7 recorded that the repo had no PDF
 * text-extraction library. That premise expired before this sprint ran: `unpdf`
 * is a direct dependency (package.json) and `../reports/pdf-render-harness`
 * (EBATT-429) already renders documents through `renderToBuffer` and reads them
 * back. No dependency is added here — SPEC §7's actual CONSTRAINT is honoured —
 * and the harness is imported strictly read-only. The upgrade matters because an
 * element-tree check cannot see layout at all, and layout is where this change
 * turned out to be risky (see the page-count case).
 *
 * WHAT THE PAGE-COUNT CASE IS REALLY PINNING, stated plainly because SPEC §7 is
 * wrong about it. SPEC §7 calls `SingleLineDiagramPDF` "a fixed single A4 `Page`
 * (`:217`)" and SPEC §5.2 case 4 asks that "the rendered document is still a
 * single `Page`". Those are two different claims and only the first is true: the
 * component does contain exactly one `<Page>` ELEMENT, and @react-pdf paginates
 * that one element across as many PHYSICAL pages as the content needs. Measured
 * on the fixture below at `origin/main` (c78a077d), with no notice present at
 * all, this document already renders TWO physical pages. So the specified
 * assertion `pages === 1` was never satisfiable, and — worse — an element-tree
 * version of it would have PASSED unconditionally, since the tree holds one
 * `<Page>` node no matter how the renderer paginates. That is the vacuous shape
 * `pdf-render-harness.ts` warns about, and it is why these cases measure the
 * artefact instead.
 *
 * The honest bar this file therefore holds the change to is "the notice costs
 * the document ZERO extra pages", not "the document is one page". Getting there
 * needed the notice block shrunk (SPEC §7's own prescribed fix, padding/fontSize
 * — never relocating it below the capacity figures); the measurements are
 * recorded at the block in SingleLineDiagramPDF.tsx.
 *
 * WHAT IS NOT PROVEN HERE. No Workers preview and no browser runs in this
 * sprint; the download controls (`SingleLineDiagramDownload.tsx`,
 * `SLDSaveButton.tsx`) are not driven end to end — SPEC §8.A's A2 owns that and
 * lands in Sprint 3. Text-stream order is also not visual placement.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import SingleLineDiagramPDF from '@/components/tools/SingleLineDiagramPDF';
import type { SharedReportMetadata } from '@/lib/reports/types';
import { IEEE485_ACCURACY_NOTICE, LFP1_ACCURACY_NOTICE } from '@/lib/calculations/shared/constants-public';
import {
  renderText,
  renderPageTexts,
  RENDER_TIMEOUT_MS,
} from '../reports/pdf-render-harness';

/**
 * The measured physical page count of this document on this fixture WITHOUT the
 * notice, taken at origin/main c78a077d. It is the budget the notice must not
 * exceed. If a future change legitimately alters the document's length, re-measure
 * and move this constant deliberately — do not relax the assertion to `<=`.
 */
const BASELINE_PAGES_WITHOUT_NOTICE = 2;

const metadata = {
  title: 'Battery System Single-Line Diagram',
  reportType: 'single_line_diagram' as const,
  generatedAt: '2026-08-23T00:00:00Z',
  projectName: 'EBATT-427 Sprint 2 fixture',
  reportId: 'EBATT-427-S2',
} satisfies SharedReportMetadata;

/** 120 V DC on 2 V vented lead-acid cells — 60 cells in series is the real ratio. */
const ieee485Result = {
  cellsInSeries: 60,
  stringCapacity: 180.5,
  requiredCellCapacity: 180.5,
  peakCurrent: 312.4,
  avgCurrent: 150.2,
};

/** `pro` is left at its default `false`: the watermarked artefact an anonymous user downloads. */
function sld(): React.ReactElement {
  return React.createElement(SingleLineDiagramPDF, {
    metadata,
    systemVoltage: 120,
    batteryType: 'vented_lead_acid',
    ieee485Result,
  });
}

/** EBATT-BUGFIX-3047: the same numbers, but the engine sized them with LFP-1. */
const lithiumResult = {
  ...ieee485Result,
  lithiumSizing: { methodVersion: 'LFP-1' },
};

function sldLithium(): React.ReactElement {
  return React.createElement(SingleLineDiagramPDF, {
    metadata,
    systemVoltage: 120,
    batteryType: 'lithium',
    ieee485Result: lithiumResult,
  });
}

/**
 * @react-pdf hyphenates at line breaks, inserting characters that are absent from
 * the source string. `normalizePdfText` has already collapsed each wrap to a
 * single space, so dropping "hyphen + space" restores the split word without
 * joining anything the source did not join.
 */
const dehyphenate = (text: string): string => text.replace(/-\s/g, '');

describe('EBATT-427 — IEEE 485 accuracy notice on the exported single-line diagram', () => {
  it(
    'renders the notice into the PDF bytes, taking its copy from the shared constant',
    async () => {
      const text = await renderText(sld() as never);
      const flat = dehyphenate(text);

      // The heading is short enough to survive extraction whole. Compared against
      // the constant, never a string literal, so a copy edit cannot leave this
      // green while the artefact drifts from the calculator screen.
      expect(text).toContain(IEEE485_ACCURACY_NOTICE.heading);

      // The body wraps over several lines, so it is asserted by distinctive
      // phrases through `dehyphenate` rather than as one ~450-char string. Each
      // phrase is a substring of the shared constant — asserted here so a body
      // rewrite cannot silently empty this case.
      for (const phrase of [
        'VRLA',
        'NiCd',
        'capacity rating factor',
        'independently verified',
      ]) {
        expect(IEEE485_ACCURACY_NOTICE.body).toContain(phrase);
        expect(flat).toContain(phrase);
      }

      // The VRLA control never shows the LFP-1 caveat.
      expect(flat).not.toContain(LFP1_ACCURACY_NOTICE.heading);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'switches to the LFP-1 caveat when the result carries a lithiumSizing block',
    async () => {
      const text = dehyphenate(await renderText(sldLithium() as never));

      // Heading and the distinctive phrases of the LFP body; the body wraps, so
      // it is asserted through phrases like the IEEE case above.
      expect(text).toContain(LFP1_ACCURACY_NOTICE.heading);
      expect(text).toContain('Take usable capacity');
      expect(text).toContain('independently verified');

      // The LFP-1 result must not carry the IEEE 485 notice, whose body names
      // bases that do not apply to LFP-1.
      expect(text).not.toContain(IEEE485_ACCURACY_NOTICE.heading);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'places the notice ahead of every capacity figure it prints',
    async () => {
      const text = await renderText(sld() as never);

      const noticeAt = text.indexOf(IEEE485_ACCURACY_NOTICE.heading);
      const capacityAt = text.indexOf('Required Cell Capacity');

      // Both positive, so neither side can pass by being absent.
      expect(noticeAt).toBeGreaterThan(-1);
      expect(capacityAt).toBeGreaterThan(-1);
      expect(noticeAt).toBeLessThan(capacityAt);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'costs the document no extra page',
    async () => {
      const pages = await renderPageTexts(sld() as never);
      expect(pages).toHaveLength(BASELINE_PAGES_WITHOUT_NOTICE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'keeps the whole notice on page 1, above the diagram rather than displacing it',
    async () => {
      // This is the live detector for the regression that the page-count case
      // alone would under-report. Measured: at the notice's first-cut size
      // (padding 8, 10pt/8pt, marginBottom 12) the block fitted on page 1 but
      // pushed the ENTIRE diagram section onto page 2 and the document to 3
      // pages. Page count catches that here — but if the specs table later
      // shrinks, page count could return to 2 while the diagram stayed displaced.
      // Asserting both artefacts share page 1 pins the property directly.
      const [firstPage] = await renderPageTexts(sld() as never);
      const flat = dehyphenate(firstPage);

      expect(firstPage).toContain(IEEE485_ACCURACY_NOTICE.heading);
      // ...and the body's last sentence, so "whole notice" means whole, not just
      // the heading with the body spilled onto the next page.
      expect(flat).toContain('independently verified');

      // The diagram and its legend, still on page 1 alongside the notice.
      expect(firstPage).toContain('DC Bus Bar');
      expect(firstPage).toContain('Battery Charger');

      // The notice still leads, within page 1 itself.
      expect(firstPage.indexOf(IEEE485_ACCURACY_NOTICE.heading)).toBeLessThan(
        firstPage.indexOf('DC Bus Bar'),
      );
    },
    RENDER_TIMEOUT_MS,
  );
});
