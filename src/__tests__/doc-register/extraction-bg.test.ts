/**
 * Unit tests for runExtractionInBackground (EBATT-290 Sprint 2). Ported from tag
 * ebatt-220-reference, re-keyed onto project_document_uploads(id): baseParams uses
 * `uploadId`; the updateUploadStatus dual-write is mocked + asserted on every
 * terminal path; T2/T3 use extractBatterySpecs' real {success,...} union (§4.3).
 * createDb() records only p.db.prepare, so each path stays at exactly 2 stmts.
 * EBATT-777: T4/T5/T5b pin the stored code and the project_extraction_failed log line.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';

vi.mock('@/lib/project-documents/extraction-engine', () => ({
  extractProjectParameters: vi.fn(),
  isDatasheetRouting: (r: unknown) =>
    typeof r === 'object' &&
    r !== null &&
    'routedTo' in r &&
    (r as { routedTo: string }).routedTo === 'battery_extraction',
  isExtractionError: (r: unknown) =>
    typeof r === 'object' && r !== null && 'phase' in r && 'message' in r,
}));
vi.mock('@/lib/ai/tools/datasheet-tools', () => ({
  extractBatterySpecs: vi.fn(),
}));
vi.mock('@/lib/project-documents/queries', () => ({
  updateUploadStatus: vi.fn(),
}));

import { runExtractionInBackground } from '@/lib/doc-register/extraction-bg';
import { extractProjectParameters } from '@/lib/project-documents/extraction-engine';
import { extractBatterySpecs } from '@/lib/ai/tools/datasheet-tools';
import { updateUploadStatus } from '@/lib/project-documents/queries';
import { extractionFailedMessage } from '@/lib/project-documents/extraction-failure';

const mockExtract = vi.mocked(extractProjectParameters);
const mockBattery = vi.mocked(extractBatterySpecs);
const mockUpdate = vi.mocked(updateUploadStatus);

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

function createDb() {
  const statements: RecordedStatement[] = [];
  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      run: vi.fn().mockImplementation(() => {
        statements.push({ sql, binds });
        return Promise.resolve({ meta: { changes: 1 } });
      }),
    }),
  }));
  return {
    db: { prepare, batch: vi.fn() } as unknown as Parameters<
      typeof runExtractionInBackground
    >[0]['db'],
    statements,
    prepare,
  };
}

const baseParams = {
  apiKey: 'sk-test',
  uploadId: 'upload-1',
  fileBuffer: new ArrayBuffer(8),
  fileType: 'pdf' as const,
  filename: 'spec.pdf',
};

let errorSpy: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.clearAllMocks();
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  errorSpy.mockRestore();
});

/** The project_extraction_failed lines the writer logged (EBATT-777). */
function failedLines(): Record<string, unknown>[] {
  return errorSpy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(String(line)) as Record<string, unknown>;
      } catch {
        return null; // not a JSON log line
      }
    })
    .filter((l): l is Record<string, unknown> => l?.event === 'project_extraction_failed');
}

describe('runExtractionInBackground', () => {
  it('T1 success: review with project_type/extracted_params/confidence + dual-write', async () => {
    mockExtract.mockResolvedValue({
      projectType: 'substation',
      confidence: 0.92,
      params: { systemVoltage: 125 },
      gaps: [],
      warnings: [],
    } as Awaited<ReturnType<typeof extractProjectParameters>>);

    const { db, statements } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toMatch(/INSERT INTO doc_extractions/i);
    expect(statements[0].binds).toContain('upload-1');

    const update = statements[1];
    expect(update.sql).toMatch(/UPDATE doc_extractions/i);
    expect(update.sql).toMatch(/status\s*=\s*'review'/i);
    expect(update.binds[0]).toBe('substation');
    expect(update.binds[1]).toBe(JSON.stringify({ systemVoltage: 125 }));
    expect(update.binds[2]).toBe(0.92);

    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), 'upload-1', {
      status: 'review',
      projectType: 'substation',
      extractedParams: JSON.stringify({ systemVoltage: 125 }),
      extractionConfidence: 0.92,
    });
  });

  it('T2 datasheet success ({success:true}): routed_to=battery, review + dual-write _routedTo', async () => {
    mockExtract.mockResolvedValue({
      routedTo: 'battery_extraction',
      reason: 'matches datasheet',
    } as Awaited<ReturnType<typeof extractProjectParameters>>);
    mockBattery.mockResolvedValue({
      success: true,
      data: { manufacturer: 'Panasonic', model: 'N-VRLA-100' },
    } as unknown as Awaited<ReturnType<typeof extractBatterySpecs>>);

    const { db, statements } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    expect(mockBattery).toHaveBeenCalledTimes(1);
    expect(statements).toHaveLength(2);
    const update = statements[1];
    expect(update.sql).toMatch(/status\s*=\s*'review'/i);
    expect(update.sql).toMatch(/routed_to\s*=\s*'battery'/i);
    expect(update.binds[0]).toBe(
      JSON.stringify({ manufacturer: 'Panasonic', model: 'N-VRLA-100' }),
    );

    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), 'upload-1', {
      status: 'review',
      extractedParams: JSON.stringify({
        manufacturer: 'Panasonic',
        model: 'N-VRLA-100',
        _routedTo: 'battery',
      }),
    });
  });

  it('T3 datasheet error ({success:false}): error, extracted_params={error}, routed_to=battery', async () => {
    mockExtract.mockResolvedValue({
      routedTo: 'battery_extraction',
      reason: 'matches datasheet',
    } as Awaited<ReturnType<typeof extractProjectParameters>>);
    mockBattery.mockResolvedValue({
      success: false,
      error: 'PDF unreadable',
    } as unknown as Awaited<ReturnType<typeof extractBatterySpecs>>);

    const { db, statements } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    expect(statements).toHaveLength(2);
    const update = statements[1];
    expect(update.sql).toMatch(/status\s*=\s*'error'/i);
    expect(update.sql).toMatch(/routed_to\s*=\s*'battery'/i);
    expect(update.binds[0]).toBe(JSON.stringify({ error: 'PDF unreadable' }));

    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), 'upload-1', {
      status: 'error',
      extractedParams: JSON.stringify({
        error: 'PDF unreadable',
        _routedTo: 'battery',
      }),
    });
  });

  it('T4 extraction error: status=error with error_message, stored code + one log line', async () => {
    const message = extractionFailedMessage('provider_auth');
    mockExtract.mockResolvedValue({
      phase: 'extraction',
      code: 'provider_auth',
      message,
    } as Awaited<ReturnType<typeof extractProjectParameters>>);

    const { db, statements } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    expect(statements).toHaveLength(2);
    const update = statements[1];
    expect(update.sql).toMatch(/status\s*=\s*'error'/i);
    expect(update.sql).toMatch(/error_message\s*=\s*\?/i);
    expect(update.binds[0]).toBe(message);

    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), 'upload-1', {
      status: 'error',
      extractedParams: JSON.stringify({ error: message, phase: 'extraction', code: 'provider_auth' }),
    });
    const lines = failedLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      event: 'project_extraction_failed',
      uploadId: 'upload-1',
      phase: 'extraction',
      code: 'provider_auth',
    });
    expect(lines[0]).not.toHaveProperty('detail');
  });

  it('T5 thrown error: catch stores the neutral message and code, thrown text only in the log', async () => {
    mockExtract.mockRejectedValue(new Error('invalid x-api-key'));
    const message = extractionFailedMessage('unknown');

    const { db, statements } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    expect(statements).toHaveLength(2);
    const update = statements[1];
    expect(update.sql).toMatch(/status\s*=\s*'error'/i);
    expect(update.binds[0]).toBe(message);

    expect(mockUpdate).toHaveBeenCalledWith(expect.anything(), 'upload-1', {
      status: 'error',
      extractedParams: JSON.stringify({ error: message, code: 'unknown' }),
    });
    expect(JSON.stringify(update.binds)).not.toMatch(/x-api-key/i);
    expect(JSON.stringify(mockUpdate.mock.calls)).not.toMatch(/x-api-key/i);
    const lines = failedLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ uploadId: 'upload-1', code: 'unknown', detail: 'invalid x-api-key' });
  });

  it('T5b thrown provider status: catch stores the code it maps to', async () => {
    mockExtract.mockRejectedValue({ statusCode: 429 });

    const { db } = createDb();
    await runExtractionInBackground({ db, ...baseParams });
    const stored = JSON.parse(String(mockUpdate.mock.calls[0][2].extractedParams)) as Record<string, unknown>;
    expect(stored).toEqual({
      error: extractionFailedMessage('provider_rate_limit'),
      code: 'provider_rate_limit',
    });
  });

  // T6 (INSERT-before-extract ordering) dropped to hold the <=200-line sprint cap
  // (SPEC EBATT-290 §5 Sprint 2 / plan fallback F1 — T6 is the sanctioned drop).
});
