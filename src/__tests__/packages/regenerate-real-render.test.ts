/**
 * EBATT-547 Sprint 6 (tester rejection RA-547B3) — Regenerate renders through the REAL
 * @react-pdf producer, no mocks. render-regenerated-pdf.test.ts mocks the producer, so it
 * could not see that the resolver's INSTALL sourceState ({ aiContext } only) crashed
 * InstallationChecklist with "reading 'preInstallationChecks'".
 */
import { describe, expect, it } from 'vitest';
import type { DocType } from '@/lib/doc-register/types';
import type { ProjectContext } from '@/lib/project-context/types';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';
import { producePDFForDocType, SUPPORTED_DOC_TYPES } from '@/lib/packages/producer-dispatch';
import { canRegenerateDocType } from '@/lib/packages/render-regenerated-pdf';
import { resolveSourceStateForDocType } from '@/lib/packages/source-state-resolver';

const PDF_MAGIC = '%PDF-';
const MIN_PDF_BYTES = 1000;
const RENDER_TIMEOUT_MS = 30_000;

// Partial cast: a sparse project (no calculator results, no selected battery) is the
// case that crashed; the full ProjectContext has dozens of unrelated stage columns.
const SPARSE_PROJECT = {
  id: 'p1',
  name: 'RA Project',
  projectCode: 'PRJ-1',
  chemistryPreference: 'VRLA',
  backupTimeMinutes: 120,
  systemVoltageV: 48,
  seismicZone: null,
  selectedBattery: null,
  ieee485Result: null,
  roomDimensions: { lengthM: null, widthM: null, heightM: null },
} as unknown as ProjectContext;

const SIZED_PROJECT = {
  ...SPARSE_PROJECT,
  chemistryPreference: 'LiFePO4',
  seismicZone: '4',
  ieee485Result: { cellsInSeries: 24, requiredCellCapacity: 200 },
  roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
} as unknown as ProjectContext;

async function renderPro(
  docType: DocType,
  project: ProjectContext,
  batteryReviewStatus?: BatteryReviewState | null,
): Promise<Uint8Array> {
  const draft = { docNumber: `PRJ-1-${docType}-001`, title: `${docType} document` };
  return producePDFForDocType({
    docType,
    sourceState: resolveSourceStateForDocType(docType, project, draft, batteryReviewStatus),
    pro: true,
    project: { name: project.name, code: 'PRJ-1', id: project.id },
    user: { name: '', email: '' },
  });
}

function header(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes.slice(0, PDF_MAGIC.length));
}

describe('Regenerate real render (EBATT-547 RA-547B3)', () => {
  for (const docType of ['INSTALL', 'MAINT'] as DocType[]) {
    it(`should render a real ${docType} PDF from a sparse project without throwing`, async () => {
      const bytes = await renderPro(docType, SPARSE_PROJECT);
      expect(header(bytes)).toBe(PDF_MAGIC);
      expect(bytes.byteLength).toBeGreaterThan(MIN_PDF_BYTES);
    }, RENDER_TIMEOUT_MS);

    it(`should render a real ${docType} PDF from a sized lithium project`, async () => {
      const bytes = await renderPro(docType, SIZED_PROJECT);
      expect(header(bytes)).toBe(PDF_MAGIC);
      expect(bytes.byteLength).toBeGreaterThan(MIN_PDF_BYTES);
    }, RENDER_TIMEOUT_MS);

    it(`should render a real ${docType} PDF with the battery review caveat present`, async () => {
      const bytes = await renderPro(docType, SIZED_PROJECT, 'unreviewed');
      expect(header(bytes)).toBe(PDF_MAGIC);
      expect(bytes.byteLength).toBeGreaterThan(MIN_PDF_BYTES);
    }, RENDER_TIMEOUT_MS);
  }

  it('should carry the battery review status into the resolved INSTALL props', () => {
    const state = resolveSourceStateForDocType(
      'INSTALL',
      SIZED_PROJECT,
      { docNumber: 'PRJ-1-INSTALL-001', title: 'Installation Checklist' },
      'unreviewed',
    ) as { projectSummary: { batteryReviewStatus?: string } };
    expect(state.projectSummary.batteryReviewStatus).toBe('unreviewed');
  });

  it('should build complete InstallationChecklist props from the project', () => {
    const state = resolveSourceStateForDocType('INSTALL', SIZED_PROJECT, {
      docNumber: 'PRJ-1-INSTALL-001',
      title: 'Installation Checklist',
    }) as {
      metadata: { title: string; reportType: string; reportId: string };
      projectSummary: { chemistry: string; quantity: number; systemVoltage: number; capacity: number };
      content: { preInstallationChecks: unknown[]; seismicRestraint: unknown[] | null };
    };
    expect(state.metadata).toMatchObject({
      title: 'Installation Checklist',
      reportType: 'installation_checklist',
      reportId: 'PRJ-1-INSTALL-001',
    });
    expect(state.projectSummary).toMatchObject({
      chemistry: 'LiFePO4 (Lithium Iron Phosphate)',
      quantity: 24,
      systemVoltage: 48,
      capacity: 200,
    });
    expect(state.content.preInstallationChecks.length).toBeGreaterThan(0);
    expect(state.content.seismicRestraint).not.toBeNull();
  });

  it('should offer Regenerate only for INSTALL and MAINT among producer doc types', () => {
    const regenerable = SUPPORTED_DOC_TYPES.filter(canRegenerateDocType).sort();
    expect(regenerable).toEqual(['INSTALL', 'MAINT']);
    expect(canRegenerateDocType('DCSC_REPORT')).toBe(false);
    expect(canRegenerateDocType('VENDOR_CALC_H2' as DocType)).toBe(false);
  });
});
