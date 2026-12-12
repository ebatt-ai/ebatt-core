/**
 * EBATT-777 (A1): the failure vocabulary. Each code maps to one eBatt sentence, a stored row's code is
 * read by value (never a prototype key), and the provider's status never maps to document_unreadable.
 * Imports the real module; no mocks.
 */
import { describe, it, expect } from 'vitest';
import {
  FAILURE_SENTENCES,
  extractionFailed,
  extractionFailedMessage,
  extractionFailureCode,
  failureSentence,
  storedFailureCode,
  type ExtractionFailureCode,
} from '@/lib/project-documents/extraction-failure';

const CODES: ExtractionFailureCode[] = [
  'provider_auth',
  'provider_rate_limit',
  'provider_unavailable',
  'provider_rejected',
  'document_unreadable',
  'unknown',
];

/** RA-544's PROVIDER_TEXT (scripts/lib/ebatt-544-extraction-legs.ts). */
const PROVIDER_TEXT = /x-api-key|authentication_error|invalid api key|anthropic/i;

describe('FAILURE_SENTENCES', () => {
  it('should hold one distinct sentence for each of the six codes', () => {
    expect(Object.keys(FAILURE_SENTENCES).sort()).toEqual([...CODES].sort());
    expect(new Set(Object.values(FAILURE_SENTENCES)).size).toBe(CODES.length);
  });

  it('should contain no provider text in any sentence', () => {
    for (const sentence of Object.values(FAILURE_SENTENCES)) {
      expect(sentence).not.toMatch(PROVIDER_TEXT);
    }
  });

  it('should say misconfigured for provider_auth and use the amended unknown and provider_rejected wording', () => {
    expect(failureSentence('provider_auth')).toContain('misconfigured');
    expect(failureSentence('unknown')).toBe(
      'eBatt could not complete this request and could not tell why. Try again in a few minutes.',
    );
    expect(failureSentence('provider_rejected')).toBe(
      "eBatt's AI service did not accept this request. A very large document or a long conversation is one cause, so try a smaller file or a new conversation; if that also fails, the fault is on eBatt's side.",
    );
  });
});

describe('storedFailureCode', () => {
  it('should return the code a stored row carries', () => {
    expect(storedFailureCode({ code: 'provider_rate_limit' })).toBe('provider_rate_limit');
  });

  it.each([
    [null],
    ['x'],
    [{}],
    [{ code: 'invalid x-api-key' }],
    [{ code: 401 }],
    [{ code: 'toString' }],
  ])('should return null for %o', (stored) => {
    expect(storedFailureCode(stored)).toBeNull();
  });
});

describe('extractionFailed', () => {
  it('should build the engine error from the code alone', () => {
    expect(extractionFailed('provider_auth')).toEqual({
      phase: 'extraction',
      code: 'provider_auth',
      message: extractionFailedMessage('provider_auth'),
    });
  });
});

describe('extractionFailureCode', () => {
  it.each([
    [{ statusCode: 400 }, 'provider_rejected'],
    [{ statusCode: 401 }, 'provider_auth'],
    [{ statusCode: 403 }, 'provider_auth'],
    [{ statusCode: 429 }, 'provider_rate_limit'],
    [{ statusCode: 500 }, 'provider_unavailable'],
    [{ statusCode: 529 }, 'provider_unavailable'],
    [new Error('x'), 'unknown'],
  ])('should map %o to %s and never to document_unreadable', (err, code) => {
    const mapped = extractionFailureCode(err);
    expect(mapped).toBe(code);
    expect(mapped).not.toBe('document_unreadable');
  });
});
