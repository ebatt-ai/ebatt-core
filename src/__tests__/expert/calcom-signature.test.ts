/**
 * Unit tests for the cal.com signature + payload library (EBATT-283 Sprint 2).
 *
 * 6 cases (SPEC §5 Sprint 2):
 *  1. a body signed with the secret verifies true;
 *  2. a tampered body verifies false;
 *  3. a wrong secret verifies false;
 *  4. a missing/empty header verifies false;
 *  5. calcomWebhookSchema accepts a well-formed BOOKING_CREATED;
 *  6. it rejects an unknown triggerEvent and a missing uid.
 *
 * Plus edge coverage for the startTimeToUnixSeconds helper (the third
 * deliverable named in SPEC §5 Sprint 2), mirroring the Sprint-1 pattern of
 * spec cases + sensible edges.
 *
 * Signing helper mirrors src/__tests__/api/hmac-webhook.test.ts but over the
 * raw body only (cal.com signs the raw bytes, no timestamp prefix).
 */
import { describe, it, expect } from 'vitest';

import {
  verifyCalcomSignature,
  calcomWebhookSchema,
  startTimeToUnixSeconds,
} from '@/lib/expert/calcom';

const SECRET = 'test-calcom-secret-ebatt-283';
const BODY = JSON.stringify({
  triggerEvent: 'BOOKING_CREATED',
  payload: { uid: 'cal-booking-abc123', startTime: '2026-07-01T15:00:00.000Z' },
});

/** Lowercase-hex HMAC-SHA256 of `body` under `secret` (the cal.com scheme). */
async function sign(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('verifyCalcomSignature', () => {
  it('verifies true for a body signed with the secret', async () => {
    const sig = await sign(BODY, SECRET);
    expect(await verifyCalcomSignature(BODY, sig, SECRET)).toBe(true);
  });

  it('verifies false for a tampered body', async () => {
    const sig = await sign(BODY, SECRET);
    const tampered = BODY.replace('abc123', 'xyz999');
    expect(await verifyCalcomSignature(tampered, sig, SECRET)).toBe(false);
  });

  it('verifies false for a wrong secret', async () => {
    const sig = await sign(BODY, SECRET);
    expect(await verifyCalcomSignature(BODY, sig, 'a-different-secret')).toBe(false);
  });

  it('verifies false for a missing (null) or empty header', async () => {
    expect(await verifyCalcomSignature(BODY, null, SECRET)).toBe(false);
    expect(await verifyCalcomSignature(BODY, '', SECRET)).toBe(false);
  });

  it('verifies false for a wrong-length header without throwing', async () => {
    // Length-guard branch: a short header must short-circuit to false.
    expect(await verifyCalcomSignature(BODY, 'deadbeef', SECRET)).toBe(false);
  });
});

describe('calcomWebhookSchema', () => {
  it('accepts a well-formed BOOKING_CREATED with metadata', () => {
    const event = {
      triggerEvent: 'BOOKING_CREATED',
      payload: {
        uid: 'cal-booking-abc123',
        startTime: '2026-07-01T15:00:00.000Z',
        metadata: { expertRequestId: 'expreq-001' },
        // passthrough field preserved, not stripped
        attendees: [{ email: 'user@example.com' }],
      },
    };
    const parsed = calcomWebhookSchema.parse(event);
    expect(parsed.triggerEvent).toBe('BOOKING_CREATED');
    expect(parsed.payload.uid).toBe('cal-booking-abc123');
    expect(parsed.payload.metadata?.expertRequestId).toBe('expreq-001');
  });

  it('rejects an unknown triggerEvent', () => {
    const event = {
      triggerEvent: 'BOOKING_NONSENSE',
      payload: { uid: 'u1', startTime: '2026-07-01T15:00:00.000Z' },
    };
    expect(calcomWebhookSchema.safeParse(event).success).toBe(false);
  });

  it('rejects a payload with a missing uid', () => {
    const event = {
      triggerEvent: 'BOOKING_CREATED',
      payload: { startTime: '2026-07-01T15:00:00.000Z' },
    };
    expect(calcomWebhookSchema.safeParse(event).success).toBe(false);
  });
});

describe('startTimeToUnixSeconds', () => {
  it('converts an ISO-8601 startTime to unix seconds', () => {
    // 2026-07-01T15:00:00.000Z === 1782918000 unix seconds (verified round-trip)
    expect(startTimeToUnixSeconds('2026-07-01T15:00:00.000Z')).toBe(1782918000);
  });

  it('returns null for an unparseable timestamp', () => {
    expect(startTimeToUnixSeconds('not-a-date')).toBeNull();
  });
});
