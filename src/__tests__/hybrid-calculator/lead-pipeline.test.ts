/**
 * Unit tests for EBATT-104 Sprint 1:
 * - contact-schemas.ts (Zod validation)
 * - queries.ts updateSimulationContact()
 * - emails.ts (Resend email templates)
 * - platformConfig.ts (hybrid-calc calculator type)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { hybridContactSchema } from '@/lib/hybrid-calculator/contact-schemas';
import { updateSimulationContact } from '@/lib/hybrid-calculator/queries';
import { PLATFORM_CONFIG } from '@/lib/lead-pipeline/platformConfig';
import type { HybridContactInput } from '@/lib/hybrid-calculator/contact-schemas';

// ── D1 mock ───────────────────────────────────────────────────────────────

function createMockDb(): {
  db: ReturnType<typeof createDb>;
  mockRun: ReturnType<typeof vi.fn>;
  mockBind: ReturnType<typeof vi.fn>;
} {
  const mockRun = vi.fn().mockResolvedValue({ meta: { changes: 1 } });
  const mockBind = vi.fn();

  const statement = { bind: mockBind, first: vi.fn(), all: vi.fn(), run: mockRun };
  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockRun, mockBind };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createDb(): any { return createMockDb().db; }

// ── Valid contact data ───────────────────────────────────────────────────

const VALID_CONTACT: HybridContactInput = {
  email: 'test@example.com',
  fullName: 'Test User',
  company: 'TestCorp',
  phone: '+1-555-1234',
  requestDiscussion: false,
  requestQuote: true,
  consent: true,
};

// ── Schema validation tests ──────────────────────────────────────────────

describe('hybridContactSchema', () => {
  it('should accept valid contact data', () => {
    const result = hybridContactSchema.safeParse(VALID_CONTACT);
    expect(result.success).toBe(true);
  });

  it('should reject missing consent', () => {
    const result = hybridContactSchema.safeParse({
      ...VALID_CONTACT,
      consent: false,
    });
    expect(result.success).toBe(false);
  });

  it('should reject invalid email', () => {
    const result = hybridContactSchema.safeParse({
      ...VALID_CONTACT,
      email: 'not-an-email',
    });
    expect(result.success).toBe(false);
  });

  it('should reject empty fullName', () => {
    const result = hybridContactSchema.safeParse({
      ...VALID_CONTACT,
      fullName: '',
    });
    expect(result.success).toBe(false);
  });

  it('should accept contact without optional fields', () => {
    const result = hybridContactSchema.safeParse({
      email: 'test@example.com',
      fullName: 'Test',
      consent: true,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.requestDiscussion).toBe(false);
      expect(result.data.requestQuote).toBe(false);
    }
  });

  it('should refuse consent false with exactly one consent issue carrying the report message', () => {
    const result = hybridContactSchema.safeParse({ ...VALID_CONTACT, consent: false });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0].path).toEqual(['consent']);
    expect(result.error.issues[0].message).toBe('Please agree to receive your design report');
    expect(result.error.issues[0].message).not.toContain('Marketing');
  });

  it('should refuse a missing consent with the same single report issue', () => {
    const { consent: _consent, ...withoutConsent } = VALID_CONTACT;
    const result = hybridContactSchema.safeParse(withoutConsent);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0].path).toEqual(['consent']);
    expect(result.error.issues[0].message).toBe('Please agree to receive your design report');
  });

  it("should refuse a string 'true' for consent and accept boolean true as true", () => {
    const refused = hybridContactSchema.safeParse({ ...VALID_CONTACT, consent: 'true' });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.issues).toHaveLength(1);
      expect(refused.error.issues[0].path).toEqual(['consent']);
      expect(refused.error.issues[0].message).toBe('Please agree to receive your design report');
    }

    const accepted = hybridContactSchema.safeParse({ ...VALID_CONTACT, consent: true });
    expect(accepted.success).toBe(true);
    if (accepted.success) expect(accepted.data.consent).toBe(true);
  });
});

// ── D1 query tests ───────────────────────────────────────────────────────

describe('updateSimulationContact', () => {
  it('should bind all contact fields and return true on success', async () => {
    const { db, mockBind, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ meta: { changes: 1 } });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await updateSimulationContact(db as any, 'sim-001', VALID_CONTACT);
    expect(result).toBe(true);

    // Verify bind args: email, fullName, company, phone, discussion, quote, id
    expect(mockBind).toHaveBeenCalledWith(
      'test@example.com',
      'Test User',
      'TestCorp',
      '+1-555-1234',
      0, // requestDiscussion = false → 0
      1, // requestQuote = true → 1
      'sim-001',
    );
  });

  it('should return false when simulation not found', async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValue({ meta: { changes: 0 } });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await updateSimulationContact(db as any, 'nonexistent', VALID_CONTACT);
    expect(result).toBe(false);
  });
});

// ── Platform config tests ────────────────────────────────────────────────

describe('platformConfig hybrid-calc', () => {
  it('should include hybrid-calc in calculatorTypes', () => {
    expect(PLATFORM_CONFIG.calculatorTypes).toContain('hybrid-calc');
  });

  it('should map hybrid-calc to HybridCalc in erpnextToolMap', () => {
    expect(PLATFORM_CONFIG.erpnextToolMap['hybrid-calc']).toBe('HybridCalc');
  });
});

// ── Email tests ──────────────────────────────────────────────────────────

describe('hybrid emails', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('should send user result email when RESEND_API_KEY configured', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });

    const { sendHybridResultEmail } = await import('@/lib/hybrid-calculator/emails');
    const result = await sendHybridResultEmail({
      email: 'user@example.com',
      fullName: 'Jane Doe',
      simulationId: 'sim-001',
      topology: 3,
      summary: {
        totalEnergyDemand: 50000,
        energyUnsupplied: 500,
        unsuppliedPercent: 1.0,
        batterySupplied: 20000,
        pvOutput: { totalGHI: 100000, totalIncident: 80000, totalPV: 40000, usefulPV: 38000, excessPV: 2000 },
      },
    });

    expect(result).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    const [url, opts] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(opts.headers['Authorization']).toBe('Bearer test-key');
    const body = JSON.parse(opts.body);
    expect(body.to).toEqual(['user@example.com']);
    expect(body.subject).toContain('PV + Battery');
  });

  it('should return false when RESEND_API_KEY is not configured', async () => {
    delete process.env.RESEND_API_KEY;

    const { sendHybridResultEmail } = await import('@/lib/hybrid-calculator/emails');
    const result = await sendHybridResultEmail({
      email: 'user@example.com',
      fullName: 'Jane Doe',
      simulationId: 'sim-001',
      topology: 1,
      summary: { totalEnergyDemand: 50000, energyUnsupplied: 500, unsuppliedPercent: 1.0 },
    });

    expect(result).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('should not throw when email send fails', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    (globalThis.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Network error'));

    const { sendHybridResultEmail } = await import('@/lib/hybrid-calculator/emails');
    const result = await sendHybridResultEmail({
      email: 'user@example.com',
      fullName: 'Jane Doe',
      simulationId: 'sim-001',
      topology: 1,
      summary: { totalEnergyDemand: 50000, energyUnsupplied: 500, unsuppliedPercent: 1.0 },
    });

    expect(result).toBe(false);
  });
});
