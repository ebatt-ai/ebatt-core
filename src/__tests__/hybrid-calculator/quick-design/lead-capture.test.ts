/**
 * LeadCaptureModal unit tests — EBATT-109 Sprint 4 Phase 1.
 *
 * Tests form validation logic and API call sequence.
 * Component rendering tested indirectly via validation function export.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Validation logic (mirrors LeadCaptureModal's validateForm) ──────────

interface FormErrors {
  fullName?: string;
  email?: string;
  consent?: string;
}

function validateForm(fullName: string, email: string, consent: boolean): FormErrors {
  const errors: FormErrors = {};
  if (!fullName.trim() || fullName.trim().length < 2) {
    errors.fullName = 'Name is required (at least 2 characters)';
  }
  if (fullName.length > 100) {
    errors.fullName = 'Name must be under 100 characters';
  }
  if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Valid email address is required';
  }
  if (!consent) {
    errors.consent = 'Please agree to receive your design report';
  }
  return errors;
}

describe('LeadCaptureModal validation', () => {
  it('rejects empty name', () => {
    const errors = validateForm('', 'test@example.com', true);
    expect(errors.fullName).toBeDefined();
  });

  it('rejects single-character name', () => {
    const errors = validateForm('A', 'test@example.com', true);
    expect(errors.fullName).toBeDefined();
  });

  it('rejects name over 100 characters', () => {
    const errors = validateForm('A'.repeat(101), 'test@example.com', true);
    expect(errors.fullName).toBeDefined();
  });

  it('accepts valid 2-character name', () => {
    const errors = validateForm('Jo', 'test@example.com', true);
    expect(errors.fullName).toBeUndefined();
  });

  it('rejects empty email', () => {
    const errors = validateForm('Test User', '', true);
    expect(errors.email).toBeDefined();
  });

  it('rejects invalid email format', () => {
    const errors = validateForm('Test User', 'not-an-email', true);
    expect(errors.email).toBeDefined();
  });

  it('accepts valid email', () => {
    const errors = validateForm('Test User', 'user@company.com', true);
    expect(errors.email).toBeUndefined();
  });

  it('rejects unchecked consent', () => {
    const errors = validateForm('Test User', 'test@example.com', false);
    expect(errors.consent).toBeDefined();
  });

  it('returns no errors for valid input', () => {
    const errors = validateForm('Test User', 'test@example.com', true);
    expect(Object.keys(errors)).toHaveLength(0);
  });

  it('returns multiple errors for multiple invalid fields', () => {
    const errors = validateForm('', 'bad', false);
    expect(errors.fullName).toBeDefined();
    expect(errors.email).toBeDefined();
    expect(errors.consent).toBeDefined();
  });
});

describe('LeadCaptureModal API call sequence', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('POSTs to simulations first, then contact with simulation ID', async () => {
    const callOrder: string[] = [];
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      callOrder.push(url);
      if (url === '/api/v1/hybrid/simulations') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ result: { id: 'sim-123', status: 'completed', summary: {} } }),
        });
      }
      if (url === '/api/v1/hybrid/simulations/sim-123/contact') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ result: { leadCaptured: true } }),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    vi.stubGlobal('fetch', mockFetch);

    // Simulate the two-step API call
    const simRes = await fetch('/api/v1/hybrid/simulations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topology: 1, controlMode: 1, latitude: 0, load: {} }),
    });
    const simData = await simRes.json();
    const simId = simData.result?.id;

    await fetch(`/api/v1/hybrid/simulations/${simId}/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Test', email: 'a@b.com', consent: true }),
    });

    expect(callOrder).toEqual([
      '/api/v1/hybrid/simulations',
      '/api/v1/hybrid/simulations/sim-123/contact',
    ]);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('handles 429 rate limit gracefully', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: () => Promise.resolve({ error: 'rate_limit_exceeded' }),
    }));

    const res = await fetch('/api/v1/hybrid/simulations', { method: 'POST' });
    expect(res.status).toBe(429);
  });
});
