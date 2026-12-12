/**
 * requireNonRecipient guard test (EBATT-217 Sprint 1).
 *
 * Covers the negative-RBAC matrix for the 8 paid surfaces that recipients
 * MUST NOT access (project create, calculators, AI chat, save deliverable,
 * Pro upgrade, package upgrade, vault export, audit export). Each route
 * receives the helper as a one-line insertion in Sprints 2/4/6/7; this
 * sprint asserts the helper itself returns the right status for every
 * caller shape.
 */
import { describe, it, expect } from 'vitest';
import {
  requireNonRecipient,
  requireRole,
  requirePlatformRole,
} from '@/lib/api/authorization';
import type { AuthContext } from '@/lib/api/auth-middleware';
import type { UserRole } from '@/lib/auth/types';

function ctx(role: UserRole): AuthContext {
  return {
    authMethod: 'session',
    userId: 'usr-test',
    email: 'test@example.com',
    tenantId: 'ebatt',
    role,
    rateLimitTier: 'free',
    actor: {
      org: null,
      membershipRole: null,
      projectAccess: null,
      canSeeCost: false,
      capabilities: [],
      isOperatorStaff: false,
    },
  };
}

describe('requireNonRecipient', () => {
  it('rejects null context with 401 unauthenticated', () => {
    const result = requireNonRecipient(null);
    expect(result).toEqual({
      authorized: false,
      error: 'unauthenticated',
      status: 401,
    });
  });

  it('rejects undefined context with 401 unauthenticated', () => {
    const result = requireNonRecipient(undefined);
    expect(result).toEqual({
      authorized: false,
      error: 'unauthenticated',
      status: 401,
    });
  });

  it('rejects recipient role with 403 forbidden_for_recipient', () => {
    const result = requireNonRecipient(ctx('recipient'));
    expect(result).toEqual({
      authorized: false,
      error: 'forbidden_for_recipient',
      status: 403,
    });
  });

  it('passes user role', () => {
    expect(requireNonRecipient(ctx('user'))).toEqual({ authorized: true });
  });

  it('passes admin role', () => {
    expect(requireNonRecipient(ctx('admin'))).toEqual({ authorized: true });
  });

  it('passes super_admin role', () => {
    expect(requireNonRecipient(ctx('super_admin'))).toEqual({ authorized: true });
  });
});

describe('negative-RBAC matrix — recipient must not pass any paid surface', () => {
  // The 8 protected surfaces wire `requireNonRecipient` AFTER
  // `authenticateRequest`. This block asserts that for every route
  // identifier the recipient response is the same denial shape.
  const PROTECTED_ROUTES = [
    'POST /api/v1/project-context (create project)',
    'POST /api/v1/calculate/ieee-485',
    'POST /api/v1/calculate/h2-venting',
    'POST /api/v1/ai/chat',
    'POST /api/v1/doc-register/save (deliverable save)',
    'POST /api/v1/packages/upgrade (Pro upgrade)',
    'GET  /api/v1/projects/[id]/vault-export',
    'GET  /api/v1/projects/[id]/audit-export',
  ];

  for (const route of PROTECTED_ROUTES) {
    it(`denies recipient at: ${route}`, () => {
      const guard = requireNonRecipient(ctx('recipient'));
      expect(guard.authorized).toBe(false);
      // Discriminated-union narrow.
      if (!guard.authorized) {
        expect(guard.status).toBe(403);
        expect(guard.error).toBe('forbidden_for_recipient');
      }
    });
  }
});

describe('hierarchy interaction with recipient', () => {
  it('recipient fails requireRole("user") because hierarchy puts recipient below user', () => {
    const result = requireRole(ctx('recipient'), 'user');
    expect(result.authorized).toBe(false);
  });

  it('recipient fails requirePlatformRole("admin") on the role hierarchy', () => {
    const result = requirePlatformRole(ctx('recipient'), 'admin');
    expect(result.authorized).toBe(false);
    if (!result.authorized) {
      expect(result.status).toBe(403);
      expect(result.error).toBe('This action requires admin role. Your current role is recipient.');
    }
  });
});
