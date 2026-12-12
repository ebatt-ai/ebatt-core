/**
 * Tests for Quick Design analytics — EBATT-109 Sprint 5 Phase 2
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { trackQuickDesignEvent } from '@/lib/hybrid-calculator/auto-sizer/analytics';
import type { QuickDesignEventType } from '@/lib/hybrid-calculator/auto-sizer/analytics';

describe('trackQuickDesignEvent', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalSessionStorage: Storage;

  beforeEach(() => {
    fetchSpy = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchSpy);

    // Mock window so getSessionId doesn't return 'ssr'
    vi.stubGlobal('window', {});

    // Mock sessionStorage
    const store: Record<string, string> = {};
    originalSessionStorage = globalThis.sessionStorage;
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value; },
      removeItem: (key: string) => { delete store[key]; },
      clear: () => { Object.keys(store).forEach((k) => delete store[k]); },
      length: 0,
      key: () => null,
    });

    // Mock crypto.randomUUID
    vi.stubGlobal('crypto', {
      ...crypto,
      randomUUID: () => 'test-uuid-1234',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('sessionStorage', originalSessionStorage);
  });

  it('sends POST to /api/v1/quick-design/events with correct payload', () => {
    trackQuickDesignEvent({ eventType: 'step_enter', step: 1 });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/quick-design/events',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.sessionId).toBe('test-uuid-1234');
    expect(body.eventType).toBe('step_enter');
    expect(body.step).toBe(1);
  });

  it('reuses session ID across calls', () => {
    trackQuickDesignEvent({ eventType: 'step_enter', step: 1 });
    trackQuickDesignEvent({ eventType: 'step_complete', step: 1 });

    const body1 = JSON.parse(fetchSpy.mock.calls[0][1].body);
    const body2 = JSON.parse(fetchSpy.mock.calls[1][1].body);
    expect(body1.sessionId).toBe(body2.sessionId);
  });

  it('includes applicationId when provided', () => {
    trackQuickDesignEvent({ eventType: 'step_complete', step: 1, applicationId: 'telecom' });

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.applicationId).toBe('telecom');
  });

  it('stringifies metadata when provided', () => {
    trackQuickDesignEvent({ eventType: 'flow_complete', metadata: { scenarioCount: 3 } });

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.metadata).toBe(JSON.stringify({ scenarioCount: 3 }));
  });

  it('does not throw on fetch failure', () => {
    fetchSpy.mockRejectedValue(new Error('Network error'));
    expect(() => trackQuickDesignEvent({ eventType: 'step_enter', step: 1 })).not.toThrow();
  });

  it('accepts all valid event types', () => {
    const types: QuickDesignEventType[] = [
      'step_enter', 'step_complete', 'flow_complete',
      'flow_abandon', 'lead_capture_open', 'lead_capture_submit',
    ];
    for (const eventType of types) {
      trackQuickDesignEvent({ eventType });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(types.length);
  });
});
