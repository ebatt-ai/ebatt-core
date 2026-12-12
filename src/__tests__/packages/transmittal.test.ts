/**
 * Unit tests for buildTransmittalRows — EBATT-254 Sprint 5 (§4.5, §8).
 * Covers: generated+manufacturer merge, origin tagging, stable order,
 * available vs unavailable manufacturer entries, pageCount default.
 */
import { describe, it, expect } from 'vitest';
import { buildTransmittalRows } from '@/lib/packages/transmittal';
import type { ManufacturerDocEntry } from '@/lib/packages/atlas-bundle';

const generated = [
  { docNumber: 'PRJ-FLOOR-001', title: 'Floor Plan', revisionLetter: 'B', status: 'S3', pageCount: 2 },
  { docNumber: 'PRJ-INSTALL-001', title: 'Installation Checklist', revisionLetter: 'B', status: 'S3' },
];

const availableCert: ManufacturerDocEntry = {
  kind: 'certificate',
  available: true,
  label: 'EN 50272-2 certificate',
  source: { kind: 'url', url: 'https://atlas.example/cert.pdf' },
  note: null,
};

const unavailableDatasheet: ManufacturerDocEntry = {
  kind: 'datasheet',
  available: false,
  label: 'Manufacturer datasheet',
  source: null,
  note: 'not available from manufacturer — platform-generated equivalent included',
};

describe('buildTransmittalRows', () => {
  it('merges generated then manufacturer rows in stable order', () => {
    const rows = buildTransmittalRows(generated, [availableCert, unavailableDatasheet]);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.docNumber)).toEqual([
      'PRJ-FLOOR-001',
      'PRJ-INSTALL-001',
      'MFR-CERT',
      'MFR-DATA',
    ]);
  });

  it('tags origin correctly', () => {
    const rows = buildTransmittalRows(generated, [availableCert]);
    expect(rows.filter((r) => r.origin === 'generated')).toHaveLength(2);
    expect(rows.filter((r) => r.origin === 'manufacturer')).toHaveLength(1);
  });

  it('represents available vs unavailable manufacturer entries distinctly', () => {
    const rows = buildTransmittalRows([], [availableCert, unavailableDatasheet]);
    const cert = rows.find((r) => r.docNumber === 'MFR-CERT')!;
    const data = rows.find((r) => r.docNumber === 'MFR-DATA')!;
    expect(cert.status).toBe('INCL');
    expect(data.status).toBe('N/A');
  });

  it('defaults pageCount to null when absent and preserves it when present', () => {
    const rows = buildTransmittalRows(generated, []);
    expect(rows[0].pageCount).toBe(2); // explicit
    expect(rows[1].pageCount).toBeNull(); // absent → null
  });

  it('carries generated revision/status through unchanged', () => {
    const rows = buildTransmittalRows(generated, []);
    expect(rows[0]).toMatchObject({ revisionLetter: 'B', status: 'S3', title: 'Floor Plan' });
  });

  it('returns an empty array for no inputs', () => {
    expect(buildTransmittalRows([], [])).toEqual([]);
  });
});
