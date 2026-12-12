import { describe, it, expect } from 'vitest';
import type { DocTypeV2, DocOriginator } from '@/lib/doc-register/types';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import {
  PACKAGE_CHECKLIST,
  computePackageChecklist,
  type ChecklistRow,
} from '../package-checklist';

/**
 * Build a typed `DocumentsCardRow` fixture inline (no D1). Deterministic
 * `updatedAt` — never `Date.now()` — per the quality-gate.
 */
function makeDoc(
  overrides: Partial<DocumentsCardRow> & {
    docType: DocTypeV2;
    originator: DocOriginator;
  },
): DocumentsCardRow {
  return {
    id: 'doc-1',
    docNumber: 'PRJ-AA-DOC-001',
    title: 'Fixture Document',
    currentRev: 1,
    revisionLetter: 'A',
    currentStatus: 'S1',
    updatedAt: 1_700_000_000,
    latestVersionSha256: 'abc',
    latestVersionSealedExternally: 0,
    ...overrides,
  };
}

function rowByKey(rows: ChecklistRow[], key: string): ChecklistRow {
  const row = rows.find((r) => r.slot.key === key);
  if (!row) throw new Error(`no checklist row for key "${key}"`);
  return row;
}

describe('computePackageChecklist', () => {
  const NONE: ReadonlySet<string> = new Set();

  it('case 1: empty documents → generate/compile missing, vendor pending, placeholder na', () => {
    const rows = computePackageChecklist([], NONE);
    expect(rows).toHaveLength(PACKAGE_CHECKLIST.length);
    for (const row of rows) {
      if (row.slot.kind === 'placeholder') {
        expect(row.state).toBe('na');
      } else if (row.slot.kind === 'vendor') {
        expect(row.state).toBe('vendor-pending');
      } else {
        expect(row.state).toBe('missing');
      }
      expect(row.docs).toEqual([]);
    }
    expect(rowByKey(rows, 'linking_diagram').state).toBe('na');
  });

  it('case 2: a SYSTEM IEEE485 doc → ieee485 generated with 1 doc', () => {
    const doc = makeDoc({ docType: 'IEEE485', originator: 'SYSTEM' });
    const rows = computePackageChecklist([doc], NONE);
    const row = rowByKey(rows, 'ieee485');
    expect(row.state).toBe('generated');
    expect(row.docs).toHaveLength(1);
    expect(row.docs[0].docType).toBe('IEEE485');
  });

  it('case 3: a USER IEEE485 doc → ieee485 uploaded', () => {
    const doc = makeDoc({ docType: 'IEEE485', originator: 'USER' });
    const rows = computePackageChecklist([doc], NONE);
    expect(rowByKey(rows, 'ieee485').state).toBe('uploaded');
  });

  it('case 4: both SYSTEM + USER FLOOR docs → floor_elevation generated (SYSTEM wins)', () => {
    const docs = [
      makeDoc({ id: 'd-user', docType: 'FLOOR', originator: 'USER', updatedAt: 2 }),
      makeDoc({ id: 'd-sys', docType: 'FLOOR', originator: 'SYSTEM', updatedAt: 1 }),
    ];
    const rows = computePackageChecklist(docs, NONE);
    const row = rowByKey(rows, 'floor_elevation');
    expect(row.state).toBe('generated');
    expect(row.docs).toHaveLength(2);
    // newest first
    expect(row.docs[0].id).toBe('d-user');
  });

  it('case 5: a VENDOR_CALC_H2 doc → vendor_calc_h2 uploaded (not vendor-pending)', () => {
    const doc = makeDoc({ docType: 'VENDOR_CALC_H2', originator: 'SUPPLIER' });
    const rows = computePackageChecklist([doc], NONE);
    expect(rowByKey(rows, 'vendor_calc_h2').state).toBe('uploaded');
  });

  it('case 6: dismissed containing sds → sds na regardless of docs', () => {
    const doc = makeDoc({ docType: 'SDS', originator: 'SYSTEM' });
    const rows = computePackageChecklist([doc], new Set(['sds']));
    const row = rowByKey(rows, 'sds');
    expect(row.state).toBe('na');
    expect(row.docs).toEqual([]);
  });

  it('case 7: docTypes union — an ELEVATION_2D doc alone fills floor_elevation', () => {
    const doc = makeDoc({ docType: 'ELEVATION_2D', originator: 'USER' });
    const rows = computePackageChecklist([doc], NONE);
    const row = rowByKey(rows, 'floor_elevation');
    expect(row.state).toBe('uploaded');
    expect(row.docs).toHaveLength(1);
  });

  // EBATT-758 (DL-7, OD-2): FLOOR3D is not issued while no 3D snapshot is captured, so the slot is planned.
  it('case 9: the floor3d slot is a planned placeholder — na with no docs even when a SYSTEM FLOOR3D doc exists', () => {
    const slot = PACKAGE_CHECKLIST.find((s) => s.key === 'floor3d');
    expect(slot?.kind).toBe('placeholder');
    expect(slot?.action).toBeUndefined();
    expect(slot?.label).toBe('3D Floor Plan (planned)');

    const rows = computePackageChecklist([makeDoc({ docType: 'FLOOR3D', originator: 'SYSTEM' })], NONE);
    const row = rowByKey(rows, 'floor3d');
    expect(row.state).toBe('na');
    expect(row.docs).toEqual([]);

    // The 2D drawings slot is untouched: still a design-studio generate slot.
    const floorElevation = PACKAGE_CHECKLIST.find((s) => s.key === 'floor_elevation');
    expect(floorElevation?.kind).toBe('generate');
    expect(floorElevation?.action?.label).toBe('Open design studio');
    expect(floorElevation?.action?.href('p1')).toContain('/design-studio');
  });
});

describe('PACKAGE_CHECKLIST catalog invariant', () => {
  const V2 = new Set<string>(DOC_TYPES_V2);

  it('case 8a: every docTypes value is a member of DOC_TYPES_V2', () => {
    for (const slot of PACKAGE_CHECKLIST) {
      expect(slot.docTypes.length).toBeGreaterThan(0);
      for (const dt of slot.docTypes) {
        expect(V2.has(dt)).toBe(true);
      }
    }
  });

  it('case 8b: generate actions are well-formed; compile, vendor and placeholder slots have no action', () => {
    // Non-vacuity: the compile branch below is exercised by at least one slot.
    expect(PACKAGE_CHECKLIST.some((s) => s.kind === 'compile')).toBe(true);
    for (const slot of PACKAGE_CHECKLIST) {
      if (slot.kind === 'generate') {
        expect(slot.action).toBeDefined();
        const href = slot.action!.href('p');
        expect(href.startsWith('/')).toBe(true);
        expect(href).toContain('projectId=p');
        expect(slot.action!.label.length).toBeGreaterThan(0);
      } else {
        // compile rows lost their action in EBATT-551 (D4); vendor + placeholder
        // rows never had one (spec §4 / §5.1 case 8)
        expect(slot.action).toBeUndefined();
      }
    }
  });

  it('case 8d: no slot action targets the assistant (EBATT-551)', () => {
    for (const slot of PACKAGE_CHECKLIST) {
      if (slot.action) {
        expect(slot.action.href('p')).not.toContain('/ai-assistant');
      }
    }
  });

  it('case 8c: slot keys are unique', () => {
    const keys = PACKAGE_CHECKLIST.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
