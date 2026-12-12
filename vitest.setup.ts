// Vitest's "node" environment on Node 18 does not expose Web Crypto as a global.
// Node 19+ exposes it automatically; we polyfill it here for Node 18 CI.
// Uses Node's built-in webcrypto — constant-time at the implementation level,
// same as the Workers runtime's crypto.subtle.
import { webcrypto } from 'node:crypto';
Object.defineProperty(globalThis, 'crypto', {
  value: webcrypto,
  configurable: true,
  writable: false,
});

// EBATT-591 (#1385): captureLeadAsync emails an admin when an ERPNext write
// fails. A RESEND_API_KEY inherited from a developer's shell must never turn a
// unit test into a real email; tests that exercise Resend set their own key.
delete process.env.RESEND_API_KEY;
