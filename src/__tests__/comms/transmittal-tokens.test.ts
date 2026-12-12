/**
 * Unit tests for transmittal-tokens.ts (EBATT-217 Sprint 3).
 *
 * Covers: format shape, round-trip, 3 malformed cases, bad_signature,
 * expired (strict boundary), and a bonus exactly-at-exp boundary test.
 */
import { describe, it, expect } from 'vitest';
import {
  generateTransmittalToken,
  resolveTransmittalToken,
} from '@/lib/comms/transmittal-tokens';

const SECRET = 'test-secret-do-not-use-in-production-32-bytes-hex-or-longer';
const OTHER_SECRET = 'different-secret-for-negative-tests';
const TRANSMITTAL_ID = 'tx-00000000-0000-0000-0000-000000000001';

function isBase64UrlNoPad(s: string): boolean {
  return s.length > 0 && /^[A-Za-z0-9_-]+$/.test(s);
}

describe('transmittal-tokens', () => {
  it('case 1 — generateTransmittalToken produces one-dot base64url.base64url', async () => {
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET);
    const parts = token.split('.');
    expect(parts).toHaveLength(2);
    expect(isBase64UrlNoPad(parts[0])).toBe(true);
    expect(isBase64UrlNoPad(parts[1])).toBe(true);
  });

  it('case 2 — round-trip resolves to valid=true with matching transmittalId', async () => {
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET);
    const result = await resolveTransmittalToken(token, SECRET);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.payload.transmittalId).toBe(TRANSMITTAL_ID);
      expect(typeof result.payload.iat).toBe('number');
      expect(typeof result.payload.exp).toBe('number');
      expect(result.payload.exp).toBeGreaterThan(result.payload.iat);
    }
  });

  it('case 3 — malformed: missing dot separator', async () => {
    const result = await resolveTransmittalToken('nodothere', SECRET);
    expect(result).toEqual({ valid: false, reason: 'malformed' });
  });

  it('case 4 — malformed: invalid base64url in payload half', async () => {
    // '!!!' is outside the base64url alphabet.
    const result = await resolveTransmittalToken('!!!.AAAA', SECRET);
    expect(result).toEqual({ valid: false, reason: 'malformed' });
  });

  it('case 5 — malformed: payload JSON missing required fields', async () => {
    // Build a well-formed base64url payload that parses as JSON but lacks transmittalId/exp.
    const badPayload = btoa(JSON.stringify({ foo: 'bar' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const result = await resolveTransmittalToken(`${badPayload}.AAAA`, SECRET);
    expect(result).toEqual({ valid: false, reason: 'malformed' });
  });

  it('case 6 — bad_signature: flip the signature half', async () => {
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET);
    // Sign the same payload with a different secret — payload half stays valid,
    // signature half parses cleanly but fails crypto.subtle.verify.
    const tampered = await generateTransmittalToken(TRANSMITTAL_ID, OTHER_SECRET);
    const [payloadB64] = token.split('.');
    const [, otherSig] = tampered.split('.');
    const result = await resolveTransmittalToken(`${payloadB64}.${otherSig}`, SECRET);
    expect(result).toEqual({ valid: false, reason: 'bad_signature' });
  });

  it('case 7 — expired: exp strictly in the past', async () => {
    // Generate with a 1-second TTL, then resolve claiming "now" is 2s later.
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET, 1);
    const futureNow = Math.floor(Date.now() / 1000) + 10;
    const result = await resolveTransmittalToken(token, SECRET, futureNow);
    expect(result).toEqual({ valid: false, reason: 'expired' });
  });

  it('case 8 (boundary) — exactly-at-exp counts as expired (strict)', async () => {
    // TTL 60s, evaluate at iat+60 — exp <= now triggers expired.
    const nowAtGen = Math.floor(Date.now() / 1000);
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET, 60);
    // Exactly the expiry second.
    const result = await resolveTransmittalToken(token, SECRET, nowAtGen + 60);
    expect(result).toEqual({ valid: false, reason: 'expired' });
  });

  it('case 9 — different secret ⇒ bad_signature, not malformed', async () => {
    const token = await generateTransmittalToken(TRANSMITTAL_ID, SECRET);
    const result = await resolveTransmittalToken(token, OTHER_SECRET);
    expect(result).toEqual({ valid: false, reason: 'bad_signature' });
  });
});
