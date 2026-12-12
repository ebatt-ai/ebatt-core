/**
 * Route-level tests for EBATT-863: the hybrid quick-design contact route captures leads
 * report-only (never a marketing opt-in) and keeps the MQL classification.
 *
 * Module-level mocks; no network, no D1.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockGetSimulation = vi.fn();
const mockUpdateSimulationContact = vi.fn();
const mockSendHybridResultEmail = vi.fn();
const mockSendHybridAdminEmail = vi.fn();
const mockCaptureLeadAsync = vi.fn();

vi.mock('@/lib/hybrid-calculator/queries', () => ({
  getSimulation: (...args: unknown[]) => mockGetSimulation(...args),
  updateSimulationContact: (...args: unknown[]) => mockUpdateSimulationContact(...args),
}));

vi.mock('@/lib/hybrid-calculator/emails', () => ({
  sendHybridResultEmail: (...args: unknown[]) => mockSendHybridResultEmail(...args),
  sendHybridAdminEmail: (...args: unknown[]) => mockSendHybridAdminEmail(...args),
}));

vi.mock('@/lib/lead-pipeline/capture', () => ({
  captureLeadAsync: (...args: unknown[]) => mockCaptureLeadAsync(...args),
}));

import { POST } from '@/app/api/v1/hybrid/simulations/[id]/contact/route';

const CLOUDFLARE_CONTEXT = Symbol.for('__cloudflare-context__');

const VALID_CONTACT = {
  email: 'test@example.com',
  fullName: 'Test User',
  company: 'TestCorp',
  consent: true,
};

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/hybrid/simulations/sim-1/contact', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

function context(): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: 'sim-1' }) };
}

describe('POST /api/v1/hybrid/simulations/[id]/contact', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as Record<string | symbol, unknown>)[CLOUDFLARE_CONTEXT] = {
      env: { DB: {} },
    };
    mockGetSimulation.mockResolvedValue({ summary: null, topology: 1 });
    mockUpdateSimulationContact.mockResolvedValue(true);
    mockCaptureLeadAsync.mockResolvedValue({
      erpnext: { success: true },
      listmonk: { success: true },
      webhook: { success: true },
    });
    mockSendHybridResultEmail.mockResolvedValue(false);
    mockSendHybridAdminEmail.mockResolvedValue(false);
  });

  afterEach(() => {
    delete (globalThis as Record<string | number | symbol, unknown>)[CLOUDFLARE_CONTEXT];
  });

  it('captures a consenting submission report-only, never as a marketing opt-in', async () => {
    const response = await POST(makeRequest(VALID_CONTACT), context());

    expect(response.status).toBe(200);
    expect(mockCaptureLeadAsync).toHaveBeenCalledTimes(1);

    const [input, options] = mockCaptureLeadAsync.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(input).toEqual(
      expect.objectContaining({
        email: 'test@example.com',
        calculatorType: 'hybrid-calc',
        sourceType: 'calculator_export',
      }),
    );
    expect(input.consent).toBe(false);
    expect(input.consent).not.toBe(true);
    expect(options).toEqual({ reportOnly: true });
  });

  it('keeps the MQL classification while still capturing report-only', async () => {
    const response = await POST(
      makeRequest({ ...VALID_CONTACT, requestQuote: true }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(mockCaptureLeadAsync).toHaveBeenCalledTimes(1);

    const [input, options] = mockCaptureLeadAsync.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(input.leadStage).toBe('MQL');
    expect(input.consent).toBe(false);
    expect(options).toEqual({ reportOnly: true });
  });

  it('rejects consent false with the report message before storage or capture', async () => {
    const response = await POST(
      makeRequest({ ...VALID_CONTACT, consent: false }),
      context(),
    );
    const body = (await response.json()) as {
      error: { details: { issues: Array<{ path: unknown[]; message: string }> } };
    };

    expect(response.status).toBe(400);
    expect(body.error.details.issues).toHaveLength(1);
    expect(body.error.details.issues[0].path).toEqual(['consent']);
    expect(body.error.details.issues[0].message).toBe(
      'Please agree to receive your design report',
    );
    expect(mockUpdateSimulationContact).not.toHaveBeenCalled();
    expect(mockCaptureLeadAsync).not.toHaveBeenCalled();
  });
});
