/**
 * Shared constants and request helpers for the POST /api/v1/doc-register/save
 * route tests (doc-register-save.test.ts, doc-register-save-revise-in-place.test.ts).
 *
 * Not a test file: no `.test.` in the name, so vitest does not collect it. It holds
 * no `vi.mock` calls — mocks are hoisted per test file and stay in each test file.
 * Moved verbatim from doc-register-save.integration.test.ts by EBATT-568 (#1282).
 */
import { NextRequest } from 'next/server';

export const PROJECT_ID = 'proj-int-001';
export const USER_ID = 'user-int-001';
export const TENANT_ID = 'ebatt';
/** The caller's own default project — what the mocked ensureDefaultProject resolves to in I2. */
export const DEFAULT_PROJECT_ID = 'proj-int-default';

export const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 integration-test').buffer as ArrayBuffer;

export async function pdfSha(): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', PDF_BYTES);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function authSuccess() {
  return {
    success: true,
    context: {
      authMethod: 'session',
      userId: USER_ID,
      email: 'int@ebatt.ai',
      tenantId: TENANT_ID,
      role: 'user',
      rateLimitTier: 'free',
    },
    tenant: { id: 'ebatt', domain: 'ebatt.ai', corsOrigin: 'https://ebatt.ai' },
  };
}

export function authFailure() {
  return { success: false, error: 'Authentication required', status: 401 as const };
}

export function makeFormRequest(fields: Record<string, string | Blob>): NextRequest {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v instanceof Blob) {
      fd.append(k, v, 'report.pdf');
    } else {
      fd.append(k, v);
    }
  }
  return new NextRequest('http://localhost/api/v1/doc-register/save', {
    method: 'POST',
    body: fd,
  });
}
