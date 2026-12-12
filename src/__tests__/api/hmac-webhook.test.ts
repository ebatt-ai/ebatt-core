import { describe, it, expect } from 'vitest';
import { verifyAtlasIngestSignature } from '@/lib/api/hmac-webhook';

const SECRET = 'test-secret-ebatt-235';
const BODY = '{"run_id":"test-001","manufacturer":"TestMfr","rows":[]}';
const BASE_TS = 1716375000; // fixed epoch for deterministic tests

async function sign(body: string, ts: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${ts}\n${body}`),
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('verifyAtlasIngestSignature', () => {
  it('should accept a freshly-signed request', async () => {
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, SECRET);
    const result = await verifyAtlasIngestSignature(BODY, sig, ts, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: true });
  });

  it('should return reason: missing_headers when signature header is null', async () => {
    const result = await verifyAtlasIngestSignature(BODY, null, String(BASE_TS), SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'missing_headers' });
  });

  it('should return reason: missing_headers when timestamp header is null', async () => {
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, SECRET);
    const result = await verifyAtlasIngestSignature(BODY, sig, null, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'missing_headers' });
  });

  it('should return reason: malformed_signature when signature contains non-hex chars', async () => {
    const badSig = 'z'.repeat(64);
    const result = await verifyAtlasIngestSignature(BODY, badSig, String(BASE_TS), SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'malformed_signature' });
  });

  it('should return reason: malformed_signature when signature length is not 64 chars', async () => {
    const shortSig = 'a'.repeat(32); // 32 hex chars = 16 bytes, not 32
    const result = await verifyAtlasIngestSignature(BODY, shortSig, String(BASE_TS), SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'malformed_signature' });
  });

  it('should return reason: stale_timestamp when timestamp is 301 seconds in the past', async () => {
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, SECRET);
    const result = await verifyAtlasIngestSignature(BODY, sig, ts, SECRET, {
      nowSeconds: BASE_TS + 301,
    });
    expect(result).toEqual({ valid: false, reason: 'stale_timestamp' });
  });

  it('should return reason: stale_timestamp when timestamp is 301 seconds in the future', async () => {
    const ts = String(BASE_TS + 301);
    const sig = await sign(BODY, ts, SECRET);
    const result = await verifyAtlasIngestSignature(BODY, sig, ts, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'stale_timestamp' });
  });

  it('should return reason: bad_signature when body changes after signing', async () => {
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, SECRET);
    const tamperedBody = BODY + ' ';
    const result = await verifyAtlasIngestSignature(tamperedBody, sig, ts, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'bad_signature' });
  });

  it('should return reason: bad_signature when wrong secret is used to verify', async () => {
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, 'wrong-secret');
    const result = await verifyAtlasIngestSignature(BODY, sig, ts, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(result).toEqual({ valid: false, reason: 'bad_signature' });
  });

  it('should accept a timestamp exactly at the tolerance boundary (±300s)', async () => {
    // At the boundary: abs(now - ts) === 300 (not > 300), so it passes
    const ts = String(BASE_TS);
    const sig = await sign(BODY, ts, SECRET);

    const resultPast = await verifyAtlasIngestSignature(BODY, sig, ts, SECRET, {
      nowSeconds: BASE_TS + 300,
    });
    expect(resultPast).toEqual({ valid: true });

    const tsFuture = String(BASE_TS + 300);
    const sigFuture = await sign(BODY, tsFuture, SECRET);
    const resultFuture = await verifyAtlasIngestSignature(BODY, sigFuture, tsFuture, SECRET, {
      nowSeconds: BASE_TS,
    });
    expect(resultFuture).toEqual({ valid: true });
  });
});
