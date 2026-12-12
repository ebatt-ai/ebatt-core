/**
 * Unit tests for the project package assembly service (EBATT-547 Sprint 3).
 * D1-backed collaborators are mocked at the module boundary; the composer is real,
 * fed one-page PDFs built in memory with pdf-lib.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocFile } from '@/lib/packages/types';

const mockGetDocFiles = vi.fn();
vi.mock('@/lib/packages/assembler', () => ({
  getDocFilesForPackage: (...a: unknown[]) => mockGetDocFiles(...a),
}));
const mockDeduct = vi.fn();
vi.mock('@/lib/packages/queries', () => ({
  atomicDeductForDocumentSet: (...a: unknown[]) => mockDeduct(...a),
}));
const mockSave = vi.fn();
vi.mock('@/lib/doc-register/save', () => ({
  saveGeneratedDocument: (...a: unknown[]) => mockSave(...a),
}));
const mockGetCreditBalance = vi.fn();
vi.mock('@/lib/credits/manager', () => ({
  getCreditBalance: (...a: unknown[]) => mockGetCreditBalance(...a),
}));

import { assembleProjectPackage, MAX_PACKAGE_INPUT_BYTES } from '@/lib/packages/project-package';

const PROJECT = 'proj 1';
const TENANT = 'tenant-1';
const NOW = new Date('2026-09-30T12:00:00Z');
let pdfBytes: Uint8Array;
let r2Objects: Map<string, Uint8Array>;
let r2: { get: ReturnType<typeof vi.fn> };
let run: ReturnType<typeof vi.fn>;
let bind: ReturnType<typeof vi.fn>;
let db: { prepare: ReturnType<typeof vi.fn> };

function doc(docNumber: string, docType: string, overrides: Partial<DocFile> = {}): DocFile {
  return {
    id: `id-${docNumber}`, projectId: PROJECT, docNumber, title: `${docType} doc`,
    docType: docType as DocFile['docType'], currentRev: 1, currentStatus: 'S0', sha256: 'x',
    r2Key: `objects/${docNumber}`, fileSizeBytes: 1000, filename: `${docNumber}.pdf`,
    fileType: 'application/pdf', revNumber: 1, ...overrides,
  };
}

function withObjects(...docs: DocFile[]): DocFile[] {
  for (const d of docs) r2Objects.set(d.r2Key, pdfBytes);
  return docs;
}

function assemble(): ReturnType<typeof assembleProjectPackage> {
  return assembleProjectPackage({
    db: db as unknown as D1Database, r2: r2 as unknown as R2Bucket, tenantId: TENANT,
    userId: 'user-1', project: { id: PROJECT, name: 'Substation 7', projectCode: 'ZR-108' },
    missing: [], notApplicable: [], now: NOW,
  });
}

beforeAll(async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdfBytes = await pdf.save();
});

beforeEach(() => {
  vi.clearAllMocks();
  r2Objects = new Map();
  r2 = {
    get: vi.fn(async (k: string) => {
      const b = r2Objects.get(k);
      return b ? { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : null;
    }),
  };
  run = vi.fn(async () => ({ success: true }));
  bind = vi.fn(() => ({ run }));
  db = { prepare: vi.fn(() => ({ bind })) };
  mockGetDocFiles.mockResolvedValue([]);
  mockGetCreditBalance.mockResolvedValue({ total_credits: 10 });
  mockSave.mockResolvedValue({
    docRegisterId: 'doc-pkg-1', docVersionId: 'v1', revisionLetter: 'A',
    docNumber: 'ZR-108-PROJECT_PACKAGE-001', sha256: 'abc', createdAt: NOW.toISOString(),
  });
  mockDeduct.mockResolvedValue({ purchaseId: 42, creditsDeducted: 3 });
});

describe('assembleProjectPackage — assembled', () => {
  it('should file a cover-only package and charge after filing when no documents are filed', async () => {
    const out = await assemble();
    expect(out.kind).toBe('assembled');
    if (out.kind !== 'assembled') return;
    expect(out.result.pageCount).toBe(1);
    expect(out.result.merged).toEqual([]);
    expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
      docType: 'PROJECT_PACKAGE', status: 'S0', title: 'Project package',
    }));
    expect(mockDeduct).toHaveBeenCalledWith(expect.objectContaining({ creditsToDeduct: 3 }));
    expect(mockDeduct.mock.invocationCallOrder[0]).toBeGreaterThan(mockSave.mock.invocationCallOrder[0]);
    expect(out.result.downloadUrl).toBe(
      `/api/v1/doc-register/doc-pkg-1/download?projectId=${encodeURIComponent(PROJECT)}`);
  });

  it('should merge PDFs in stage order and list non-PDF and missing files when filtering', async () => {
    const [floor, ieee] = withObjects(doc('D-FLOOR', 'FLOOR'), doc('D-IEEE', 'IEEE485'));
    const pkg = doc('D-PKG', 'PROJECT_PACKAGE');
    const withdrawn = doc('D-OLD', 'IEEE485', { currentStatus: 'S5' });
    withObjects(pkg, withdrawn);
    const docx = doc('D-SPEC', 'SPECIFICATION', {
      fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const h2 = doc('D-H2', 'H2VENT');
    mockGetDocFiles.mockResolvedValue([floor, ieee, pkg, withdrawn, docx, h2]);
    const out = await assemble();
    if (out.kind !== 'assembled') throw new Error(`unexpected ${out.kind}`);
    expect(out.result.merged).toEqual(['D-IEEE', 'D-FLOOR']);
    expect(out.result.skipped).toEqual([
      { docNumber: 'D-SPEC', title: docx.title, reason: 'not a PDF' },
      { docNumber: 'D-H2', title: h2.title, reason: 'file missing from storage' },
    ]);
    expect(r2.get).not.toHaveBeenCalledWith(pkg.r2Key);
    expect(r2.get).not.toHaveBeenCalledWith(withdrawn.r2Key);
  });
});

describe('assembleProjectPackage — nothing charged', () => {
  it('should refuse before any read when the PDFs exceed the input limit', async () => {
    mockGetDocFiles.mockResolvedValue([
      doc('D-1', 'IEEE485', { fileSizeBytes: MAX_PACKAGE_INPUT_BYTES }),
      doc('D-2', 'FLOOR', { fileSizeBytes: 1 }),
    ]);
    expect(await assemble()).toEqual({ kind: 'too_large', totalBytes: MAX_PACKAGE_INPUT_BYTES + 1 });
    for (const fn of [r2.get, mockGetCreditBalance, mockSave, mockDeduct]) expect(fn).not.toHaveBeenCalled();
  });

  it('should report the available balance and not file when the balance is short or unreadable', async () => {
    mockGetCreditBalance.mockResolvedValueOnce({ total_credits: 2 });
    expect(await assemble()).toEqual({ kind: 'insufficient_credits', available: 2 });
    mockGetCreditBalance.mockResolvedValueOnce(null);
    expect(await assemble()).toEqual({ kind: 'insufficient_credits', available: 0 });
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockDeduct).not.toHaveBeenCalled();
  });

  it('should not charge when filing the package fails', async () => {
    mockSave.mockRejectedValue(new Error('D1 down'));
    expect(await assemble()).toEqual({ kind: 'failed_before_charge', error: 'D1 down' });
    expect(mockDeduct).not.toHaveBeenCalled();
  });
});

describe('assembleProjectPackage — charge errors', () => {
  it('should withdraw the filed package to S5 when the charge is refused', async () => {
    mockDeduct.mockRejectedValueOnce(new Error('Insufficient credits for document set'));
    expect(await assemble()).toEqual({ kind: 'charge_refused', raced: false });
    expect(db.prepare).toHaveBeenCalledTimes(1);
    expect(db.prepare.mock.calls[0][0]).toContain("current_status = 'S5'");
    expect(bind).toHaveBeenCalledWith('doc-pkg-1', TENANT);
    mockDeduct.mockRejectedValueOnce(
      new Error('Credit deduction raced — balance depleted by concurrent request'));
    expect(await assemble()).toEqual({ kind: 'charge_refused', raced: true });
  });

  it('should rethrow and keep the package when the charge error is unknown', async () => {
    mockDeduct.mockRejectedValue(new Error('D1 exploded'));
    await expect(assemble()).rejects.toThrow('D1 exploded');
    expect(db.prepare).not.toHaveBeenCalled();
  });
});
