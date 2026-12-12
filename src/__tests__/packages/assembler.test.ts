/**
 * Unit tests for package assembler (EBATT-029C Sprint 1).
 * 12 tests covering manifest builder, folder mapping, ZIP assembly,
 * single doc download, and download route validation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  buildManifest,
  assemblePackageZip,
  getDocFilesForPackage,
  getSingleDocFile,
} from '@/lib/packages/assembler';
import { DOC_TYPE_FOLDERS } from '@/lib/packages/types';
import type { DocType } from '@/lib/doc-register/types';
import type { DocFile, PackageManifest } from '@/lib/packages/types';
import {
  singleDocSchema,
  categoryBundleSchema,
  customSelectionSchema,
} from '@/lib/packages/schemas';

// --- D1 mock helper ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

// --- R2 mock helper ---

function createMockBucket() {
  const mockGet = vi.fn();
  const mockPut = vi.fn();
  const mockHead = vi.fn();
  const mockDelete = vi.fn();
  const mockList = vi.fn();

  return {
    bucket: { get: mockGet, put: mockPut, head: mockHead, delete: mockDelete, list: mockList },
    mockGet,
  };
}

// --- Test data ---

const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function makeDocFile(overrides: Partial<DocFile> = {}): DocFile {
  return {
    id: 'doc-001',
    projectId: PROJECT_ID,
    docNumber: 'DOC-001',
    title: 'IEEE 485 Sizing',
    docType: 'CALCULATION',
    currentRev: 1,
    currentStatus: 'S0',
    sha256: 'abc123def456',
    r2Key: 'objects/abc123def456',
    fileSizeBytes: 1024,
    filename: 'ieee485-sizing.pdf',
    fileType: 'application/pdf',
    revNumber: 1,
    ...overrides,
  };
}

// --- Tests ---

describe('DOC_TYPE_FOLDERS mapping', () => {
  it('should map all legacy + Sprint-2 DocType values to folder names', () => {
    // Legacy 13-item DocType set (Sprint 1 and earlier).
    const legacyDocTypes: DocType[] = [
      'CALCULATION', 'SPECIFICATION', 'RFQ', 'QUOTATION', 'EVALUATION',
      'TEST_CERTIFICATE', 'COMPLIANCE', 'DRAWING', 'DATASHEET',
      'INSTALLATION', 'MAINTENANCE', 'SHIPPING', 'OTHER',
    ];
    // Sprint 2 (EBATT-214) added 15 new doc-type enum values; EBATT-221
    // appends CHAT_TRANSCRIPT for AI chat exports.
    const sprint2DocTypes: DocType[] = [
      'IEEE485', 'H2VENT', 'HYBRID', 'FLOOR', 'SLD',
      'CERT485', 'CERT50272', 'INSTALL', 'MAINT', 'CONTAINER',
      'LOGISTICS', 'PO', 'SDS', 'SHIP', 'HAZMAT',
      'CHAT_TRANSCRIPT',
    ];
    // EBATT-224 Sprint 1 added 3 quote/clarification doc-type values.
    const ebatt224DocTypes: DocType[] = [
      'QUOTE_RFQ', 'QUOTE_RESPONSE', 'VENDOR_CLARIFICATION',
    ];
    // EBATT-225 appended EXPERT_ADVICE.
    const expertDocTypes: DocType[] = ['EXPERT_ADVICE'];
    // EBATT-226 Sprint 5 appended FLOOR3D + ELEVATION_2D for the 3D-snapshot
    // and side-elevation Pro producers.
    const sprint5DocTypes: DocType[] = ['FLOOR3D', 'ELEVATION_2D'];
    // EBATT-324 (P13) appended 5 UX-workflow deliverable doc-type values.
    const ebatt324DocTypes: DocType[] = [
      'DCSC_REPORT', 'TECH_SCHEDULE', 'VENDOR_CALC_IEEE485',
      'VENDOR_CALC_H2', 'LINKING_DIAGRAM',
    ];
    // EBATT-539 appended CUSTOMER_REQUIREMENTS (SPECIFICATION was promoted from
    // the legacy list above to DOC_TYPES_V2 and keeps its single key).
    const ebatt539DocTypes: DocType[] = ['CUSTOMER_REQUIREMENTS'];
    // EBATT-547 appended PROJECT_PACKAGE (the assembled project package).
    const ebatt547DocTypes: DocType[] = ['PROJECT_PACKAGE'];
    // EBATT-874 appended LETTER_OF_INTENT (the buyer-authorised letter).
    const ebatt874DocTypes: DocType[] = ['LETTER_OF_INTENT'];
    // Legacy (13) + Sprint-2 (15) + EBATT-221 CHAT_TRANSCRIPT (1, in sprint2DocTypes)
    // + EBATT-224 (3) + EBATT-225 (1) + EBATT-226 Sprint 5 (2) + EBATT-324 (5)
    // + EBATT-539 CUSTOMER_REQUIREMENTS (1) + EBATT-547 PROJECT_PACKAGE (1)
    // + EBATT-874 LETTER_OF_INTENT (1) = 40 + 1 + 1 + 1 = 43 total keys.
    expect(Object.keys(DOC_TYPE_FOLDERS)).toHaveLength(43);
    for (const dt of [
      ...legacyDocTypes,
      ...sprint2DocTypes,
      ...ebatt224DocTypes,
      ...expertDocTypes,
      ...sprint5DocTypes,
      ...ebatt324DocTypes,
      ...ebatt539DocTypes,
      ...ebatt547DocTypes,
      ...ebatt874DocTypes,
    ]) {
      expect(DOC_TYPE_FOLDERS[dt]).toBeDefined();
      expect(DOC_TYPE_FOLDERS[dt]).toMatch(/^\d{2}-/);
    }
  });
});

describe('buildManifest', () => {
  it('should produce correct documentCount, totalSizeBytes, and generatedAt', () => {
    const docs = [
      makeDocFile({ fileSizeBytes: 1000 }),
      makeDocFile({ id: 'doc-002', docNumber: 'DOC-002', fileSizeBytes: 2000 }),
    ];

    const manifest = buildManifest(PROJECT_ID, 'CATEGORY_BUNDLE', docs);

    expect(manifest.projectId).toBe(PROJECT_ID);
    expect(manifest.packageType).toBe('CATEGORY_BUNDLE');
    expect(manifest.documentCount).toBe(2);
    expect(manifest.totalSizeBytes).toBe(3000);
    expect(manifest.generatedAt).toBeTruthy();
    expect(new Date(manifest.generatedAt).getTime()).toBeGreaterThan(0);
  });

  it('should place files in correct folder paths', () => {
    const docs = [
      makeDocFile({ docType: 'CALCULATION', filename: 'calc.pdf' }),
      makeDocFile({ id: 'doc-002', docType: 'DRAWING', filename: 'plan.pdf' }),
    ];

    const manifest = buildManifest(PROJECT_ID, 'CUSTOM_SELECTION', docs);

    expect(manifest.files[0].zipPath).toBe('01-Calculations/calc.pdf');
    expect(manifest.files[1].zipPath).toBe('08-Drawings/plan.pdf');
  });

  it('should include register CSV entries when provided', () => {
    const docs = [makeDocFile()];
    const manifest = buildManifest(
      PROJECT_ID,
      'CATEGORY_BUNDLE',
      docs,
      ['transmittal-register.csv', 'rfi-register.csv'],
    );

    expect(manifest.registers).toHaveLength(2);
    expect(manifest.registers[0].zipPath).toBe('07-Communications/transmittal-register.csv');
    expect(manifest.registers[1].zipPath).toBe('07-Communications/rfi-register.csv');
  });

  it('should include eventChainValid and latestEventHash when chainParams provided', () => {
    const docs = [makeDocFile()];
    const manifest = buildManifest(
      PROJECT_ID,
      'FULL_PROJECT',
      docs,
      [],
      { eventChainValid: true, latestEventHash: 'abc123' },
    );

    expect(manifest.eventChainValid).toBe(true);
    expect(manifest.latestEventHash).toBe('abc123');
  });

  it('should omit chain fields when chainParams not provided', () => {
    const docs = [makeDocFile()];
    const manifest = buildManifest(PROJECT_ID, 'SINGLE_DOC', docs);

    expect(manifest.eventChainValid).toBeUndefined();
    expect(manifest.latestEventHash).toBeUndefined();
  });
});

describe('getDocFilesForPackage', () => {
  it('should return current version metadata via JOIN query', async () => {
    const { db, mockAll } = createMockDb();

    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'doc-001',
          project_id: PROJECT_ID,
          doc_number: 'DOC-001',
          title: 'Test Doc',
          doc_type: 'CALCULATION',
          originator: 'USER',
          current_rev: 2,
          current_status: 'S1',
          sha256: 'hashvalue',
          r2_key: 'objects/hashvalue',
          file_size_bytes: 5000,
          filename: 'test.pdf',
          file_type: 'application/pdf',
          rev_number: 2,
        },
      ],
    });

    const files = await getDocFilesForPackage(db as never, PROJECT_ID);

    expect(files).toHaveLength(1);
    expect(files[0].docNumber).toBe('DOC-001');
    expect(files[0].sha256).toBe('hashvalue');
    expect(files[0].fileSizeBytes).toBe(5000);
    expect(files[0].revNumber).toBe(2);
    expect(db.prepare).toHaveBeenCalledOnce();
    expect(db.prepare.mock.calls[0][0]).toContain('JOIN doc_versions');
  });

  it('should filter by docType when provided', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    await getDocFilesForPackage(db as never, PROJECT_ID, { docType: 'DRAWING' });

    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toContain('AND dr.doc_type = ?');
  });

  it('should filter by docIds when provided', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ results: [] });

    await getDocFilesForPackage(db as never, PROJECT_ID, {
      docIds: ['doc-001', 'doc-002'],
    });

    const sql = db.prepare.mock.calls[0][0];
    expect(sql).toContain('AND dr.id IN (?,?)');
  });
});

describe('assemblePackageZip', () => {
  it('should produce decompressible ZIP with manifest.json as first entry', async () => {
    const { bucket, mockGet } = createMockBucket();
    const pdfContent = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF

    mockGet.mockResolvedValueOnce({
      body: new ReadableStream(),
      arrayBuffer: async () => pdfContent.buffer,
    });

    const docs = [makeDocFile()];
    const manifest = buildManifest(PROJECT_ID, 'CATEGORY_BUNDLE', docs);
    const zip = await assemblePackageZip(bucket as never, manifest);

    // Decompress and verify
    const unzipped = unzipSync(zip);
    const entries = Object.keys(unzipped);
    expect(entries).toContain('manifest.json');

    // Parse manifest from ZIP
    const manifestJson = JSON.parse(strFromU8(unzipped['manifest.json']));
    expect(manifestJson.projectId).toBe(PROJECT_ID);
    expect(manifestJson.documentCount).toBe(1);
  });

  it('should place document files in correct category folders', async () => {
    const { bucket, mockGet } = createMockBucket();
    const pdfContent = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    mockGet.mockResolvedValue({
      body: new ReadableStream(),
      arrayBuffer: async () => pdfContent.buffer,
    });

    const docs = [
      makeDocFile({ docType: 'CALCULATION', filename: 'calc.pdf', sha256: 'hash1' }),
      makeDocFile({
        id: 'doc-002',
        docType: 'SPECIFICATION',
        filename: 'spec.pdf',
        sha256: 'hash2',
      }),
    ];
    const manifest = buildManifest(PROJECT_ID, 'CUSTOM_SELECTION', docs);
    const zip = await assemblePackageZip(bucket as never, manifest);

    const unzipped = unzipSync(zip);
    expect(Object.keys(unzipped)).toContain('01-Calculations/calc.pdf');
    expect(Object.keys(unzipped)).toContain('02-Specifications/spec.pdf');
  });

  it('should include register CSVs in 07-Communications folder', async () => {
    const { bucket, mockGet } = createMockBucket();
    const pdfContent = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    mockGet.mockResolvedValueOnce({
      body: new ReadableStream(),
      arrayBuffer: async () => pdfContent.buffer,
    });

    const docs = [makeDocFile()];
    const registerCsvs = new Map([
      ['transmittal-register.csv', 'header1,header2\nval1,val2'],
    ]);
    const manifest = buildManifest(
      PROJECT_ID,
      'CATEGORY_BUNDLE',
      docs,
      ['transmittal-register.csv'],
    );
    const zip = await assemblePackageZip(bucket as never, manifest, registerCsvs);

    const unzipped = unzipSync(zip);
    expect(Object.keys(unzipped)).toContain('07-Communications/transmittal-register.csv');
    const csvContent = strFromU8(unzipped['07-Communications/transmittal-register.csv']);
    expect(csvContent).toContain('header1,header2');
  });

  it('should throw when R2 object is missing', async () => {
    const { bucket, mockGet } = createMockBucket();
    mockGet.mockResolvedValueOnce(null);

    const docs = [makeDocFile()];
    const manifest = buildManifest(PROJECT_ID, 'CATEGORY_BUNDLE', docs);

    await expect(assemblePackageZip(bucket as never, manifest)).rejects.toThrow(
      /R2 object not found/,
    );
  });
});

describe('getSingleDocFile', () => {
  it('should return file body from R2 for valid document', async () => {
    const { db, mockAll } = createMockDb();
    const { bucket, mockGet } = createMockBucket();

    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'doc-001', project_id: PROJECT_ID, doc_number: 'DOC-001',
          title: 'Test', doc_type: 'CALCULATION', originator: 'USER',
          current_rev: 1, current_status: 'S0',
          sha256: 'hash1', r2_key: 'objects/hash1',
          file_size_bytes: 1024, filename: 'test.pdf',
          file_type: 'application/pdf', rev_number: 1,
        },
      ],
    });

    const mockBody = new ReadableStream();
    mockGet.mockResolvedValueOnce({ body: mockBody });

    const result = await getSingleDocFile(db as never, bucket as never, 'doc-001', PROJECT_ID);

    expect(result).not.toBeNull();
    expect(result!.filename).toBe('test.pdf');
    expect(result!.fileType).toBe('application/pdf');
    expect(result!.fileSizeBytes).toBe(1024);
  });

  it('should return null when document not found', async () => {
    const { db, mockAll } = createMockDb();
    const { bucket } = createMockBucket();
    mockAll.mockResolvedValueOnce({ results: [] });

    const result = await getSingleDocFile(db as never, bucket as never, 'missing', PROJECT_ID);
    expect(result).toBeNull();
  });
});

describe('download request schemas', () => {
  it('should reject invalid params — 400 equivalent', () => {
    // Missing projectId
    expect(singleDocSchema.safeParse({ docId: 'not-uuid' }).success).toBe(false);

    // Invalid category
    expect(categoryBundleSchema.safeParse({
      category: 'INVALID',
      projectId: PROJECT_ID,
    }).success).toBe(false);

    // Empty docIds
    expect(customSelectionSchema.safeParse({
      docIds: '',
      projectId: PROJECT_ID,
    }).success).toBe(false);
  });

  it('should accept valid params', () => {
    expect(singleDocSchema.safeParse({
      docId: PROJECT_ID,
      projectId: PROJECT_ID,
    }).success).toBe(true);

    // EBATT-332 Sprint 2 — categoryBundleSchema converged on DOC_TYPES_V2;
    // 'FLOOR' is a valid V2 value (legacy 'CALCULATION' is retired).
    expect(categoryBundleSchema.safeParse({
      category: 'FLOOR',
      projectId: PROJECT_ID,
    }).success).toBe(true);

    const result = customSelectionSchema.safeParse({
      docIds: `${PROJECT_ID},${PROJECT_ID}`,
      projectId: PROJECT_ID,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.docIds).toHaveLength(2);
    }
  });
});
