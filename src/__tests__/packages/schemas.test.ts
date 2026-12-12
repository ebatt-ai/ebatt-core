/**
 * Unit tests for EBATT-215 package upgrade + regeneration Zod schemas.
 * 7 assertions per spec §5 Sprint 1 row 4.
 */
import { describe, it, expect } from 'vitest';
import {
  packageUpgradeRequestSchema,
  regenerationRequestSchema,
  PDF_BASE64_MAX_STRING,
  MAX_ITEMS_PER_PACKAGE,
} from '@/lib/packages/schemas';

// Helpers ------------------------------------------------------------------

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';

function makeItem(id: string = UUID_B, pdf: string = 'abc') {
  return { docRegisterId: id, pdfBase64: pdf };
}

function makeItems(n: number) {
  return Array.from({ length: n }, (_, i) => {
    // Build deterministic valid UUIDs (v4-style) for each item.
    const hex = (i + 1).toString(16).padStart(12, '0');
    return makeItem(`33333333-3333-4333-8333-${hex}`);
  });
}

// Tests --------------------------------------------------------------------

describe('packageUpgradeRequestSchema', () => {
  it('(a) rejects empty items[]', () => {
    const result = packageUpgradeRequestSchema.safeParse({
      projectId: UUID_A,
      items: [],
    });
    expect(result.success).toBe(false);
  });

  it('(b) rejects items.length > MAX_ITEMS_PER_PACKAGE (21)', () => {
    const result = packageUpgradeRequestSchema.safeParse({
      projectId: UUID_A,
      items: makeItems(MAX_ITEMS_PER_PACKAGE + 1),
    });
    expect(result.success).toBe(false);
  });

  it('(c) rejects oversize pdfBase64 (> PDF_BASE64_MAX_STRING)', () => {
    const oversizePdf = 'a'.repeat(PDF_BASE64_MAX_STRING + 1);
    const result = packageUpgradeRequestSchema.safeParse({
      projectId: UUID_A,
      items: [makeItem(UUID_B, oversizePdf)],
    });
    expect(result.success).toBe(false);
  });

  it('(d) rejects missing projectId', () => {
    const result = packageUpgradeRequestSchema.safeParse({
      items: [makeItem()],
    });
    expect(result.success).toBe(false);
  });

  it('(e) accepts minimal valid request (1 item)', () => {
    const result = packageUpgradeRequestSchema.safeParse({
      projectId: UUID_A,
      items: [makeItem()],
    });
    expect(result.success).toBe(true);
  });

  it('(f) accepts 15-item request', () => {
    const result = packageUpgradeRequestSchema.safeParse({
      projectId: UUID_A,
      items: makeItems(15),
    });
    expect(result.success).toBe(true);
  });
});

describe('regenerationRequestSchema', () => {
  it('(g) accepts valid minimal payload', () => {
    const result = regenerationRequestSchema.safeParse({
      docRegisterId: UUID_B,
      pdfBase64: 'abc',
    });
    expect(result.success).toBe(true);
  });
});
