/**
 * Tests for PDF encryption detection (BUG-FIX-26).
 * Covers: detectPdfEncryption(), isPdfMagicValid(), and integration with extraction-engine.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  detectPdfEncryption,
  isPdfMagicValid,
} from '@/lib/project-documents/text-extractors';

/** Helper: build a minimal PDF buffer with optional trailer content. */
function buildPdfBuffer(trailerContent: string = ''): ArrayBuffer {
  const header = '%PDF-1.4\n';
  const body = '%Some PDF body content\n';
  const trailer = trailerContent || 'trailer\n<<\n/Size 1\n/Root 1 0 R\n>>\nstartxref\n0\n%%EOF';
  const text = header + body + trailer;
  const encoder = new TextEncoder();
  return encoder.encode(text).buffer as ArrayBuffer;
}

/** Helper: build a buffer with encrypted PDF trailer. */
function buildEncryptedPdfBuffer(): ArrayBuffer {
  const header = '%PDF-1.4\n';
  const body = '%Some PDF body content\n';
  const trailer = [
    'trailer',
    '<<',
    '/Size 10',
    '/Root 1 0 R',
    '/Encrypt 5 0 R',
    '/Info 4 0 R',
    '>>',
    'startxref',
    '512',
    '%%EOF',
  ].join('\n');
  const encoder = new TextEncoder();
  return encoder.encode(header + body + trailer).buffer as ArrayBuffer;
}

describe('isPdfMagicValid', () => {
  it('should return true for valid %PDF- header', () => {
    const buffer = buildPdfBuffer();
    expect(isPdfMagicValid(buffer)).toBe(true);
  });

  it('should return false for non-PDF content', () => {
    const encoder = new TextEncoder();
    const buffer = encoder.encode('<html><body>Not a PDF</body></html>').buffer as ArrayBuffer;
    expect(isPdfMagicValid(buffer)).toBe(false);
  });

  it('should return false for empty buffer', () => {
    const buffer = new ArrayBuffer(0);
    expect(isPdfMagicValid(buffer)).toBe(false);
  });

  it('should return false for buffer shorter than 5 bytes', () => {
    const buffer = new TextEncoder().encode('%PD').buffer as ArrayBuffer;
    expect(isPdfMagicValid(buffer)).toBe(false);
  });
});

describe('detectPdfEncryption', () => {
  it('should return encrypted: false for a normal PDF', () => {
    const buffer = buildPdfBuffer();
    const result = detectPdfEncryption(buffer);
    expect(result.encrypted).toBe(false);
    expect(result.reason).toBeUndefined();
  });

  it('should return encrypted: true for a PDF with /Encrypt in trailer', () => {
    const buffer = buildEncryptedPdfBuffer();
    const result = detectPdfEncryption(buffer);
    expect(result.encrypted).toBe(true);
    expect(result.reason).toContain('/Encrypt');
  });

  it('should return encrypted: false for non-PDF file types (graceful no-op)', () => {
    const encoder = new TextEncoder();
    const buffer = encoder.encode('This is a plain text file with no PDF magic').buffer as ArrayBuffer;
    const result = detectPdfEncryption(buffer);
    expect(result.encrypted).toBe(false);
  });

  it('should return encrypted: false for DOCX buffer', () => {
    // DOCX files start with PK (ZIP signature), not %PDF-
    const buffer = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]).buffer as ArrayBuffer;
    const result = detectPdfEncryption(buffer);
    expect(result.encrypted).toBe(false);
  });
});

describe('extractProjectParameters encryption integration', () => {
  it('should return ExtractionError with phase content_prep for encrypted PDF', async () => {
    // Dynamic import to avoid issues with module-level mocking
    const { extractProjectParameters, isExtractionError } = await import(
      '@/lib/project-documents/extraction-engine'
    );

    const encryptedBuffer = buildEncryptedPdfBuffer();
    const result = await extractProjectParameters(
      'fake-api-key',
      encryptedBuffer,
      'pdf',
    );

    expect(isExtractionError(result)).toBe(true);
    if (isExtractionError(result)) {
      expect(result.phase).toBe('content_prep');
      expect(result.message).toContain('password-protected');
      expect(result.message).toContain('re-upload');
    }
  });

  it('should not block non-encrypted PDFs', async () => {
    // We mock generateObject to avoid actual API calls
    vi.mock('ai', () => ({
      generateObject: vi.fn().mockRejectedValue(new Error('Should not be called in this test')),
      tool: vi.fn(),
    }));

    const { extractProjectParameters, isExtractionError } = await import(
      '@/lib/project-documents/extraction-engine'
    );

    const normalBuffer = buildPdfBuffer();
    const result = await extractProjectParameters(
      'fake-api-key',
      normalBuffer,
      'pdf',
    );

    // Normal PDF proceeds past encryption check — fails at Claude API (mocked to throw)
    // The error should be from classification/extraction phase, NOT content_prep
    if (isExtractionError(result)) {
      expect(result.phase).not.toBe('content_prep');
    }
  });

  it('should skip encryption check for non-PDF file types', async () => {
    const { extractProjectParameters, isExtractionError } = await import(
      '@/lib/project-documents/extraction-engine'
    );

    const encoder = new TextEncoder();
    const pngBuffer = encoder.encode('fake png content').buffer as ArrayBuffer;

    // PNG file — encryption check should not run; will fail at classification
    const result = await extractProjectParameters(
      'fake-api-key',
      pngBuffer,
      'png',
    );

    // Should not fail with password-protected message
    if (isExtractionError(result)) {
      expect(result.message).not.toContain('password-protected');
    }
  });
});
