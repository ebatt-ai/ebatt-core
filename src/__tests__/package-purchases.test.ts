/**
 * Tests for design package purchase queries and credit gate.
 * EBATT-053 Sprint 1.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Test CREDIT_COSTS constants
describe('CREDIT_COSTS.design_package', () => {
  it('should be 3 credits', async () => {
    const { CREDIT_COSTS } = await import('@/lib/credits/types');
    expect(CREDIT_COSTS.design_package).toBe(3);
  });

});

// Test package purchase queries
describe('package purchase queries', () => {
  const mockDB = {
    prepare: vi.fn().mockReturnThis(),
    bind: vi.fn().mockReturnThis(),
    first: vi.fn(),
    run: vi.fn(),
    all: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockDB.prepare.mockReturnThis();
    mockDB.bind.mockReturnThis();
  });

  describe('hasPackagePurchase', () => {
    it('should return true when purchase exists', async () => {
      const { hasPackagePurchase } = await import('@/lib/design-package/queries');
      mockDB.first.mockResolvedValue({ id: 1 });

      const result = await hasPackagePurchase(mockDB as any, 'user-1', 'workflow-1');
      expect(result).toBe(true);
      expect(mockDB.prepare).toHaveBeenCalledWith(expect.stringContaining('package_purchases'));
      expect(mockDB.bind).toHaveBeenCalledWith('user-1', 'workflow-1');
    });

    it('should return false when no purchase exists', async () => {
      const { hasPackagePurchase } = await import('@/lib/design-package/queries');
      mockDB.first.mockResolvedValue(null);

      const result = await hasPackagePurchase(mockDB as any, 'user-1', 'workflow-1');
      expect(result).toBe(false);
    });
  });

  describe('recordPackagePurchase', () => {
    it('should insert a credit purchase record', async () => {
      const { recordPackagePurchase } = await import('@/lib/design-package/queries');
      mockDB.run.mockResolvedValue({ meta: { last_row_id: 42 } });

      const id = await recordPackagePurchase(mockDB as any, {
        userId: 'user-1',
        workflowId: 'workflow-1',
        purchaseType: 'credits',
        creditsDeducted: 2,
      });

      expect(id).toBe(42);
      expect(mockDB.bind).toHaveBeenCalledWith(
        'user-1',
        'workflow-1',
        'credits',
        2,
        null,
        null,
      );
    });

    it('should insert a Stripe checkout purchase record', async () => {
      const { recordPackagePurchase } = await import('@/lib/design-package/queries');
      mockDB.run.mockResolvedValue({ meta: { last_row_id: 43 } });

      const id = await recordPackagePurchase(mockDB as any, {
        userId: 'user-1',
        workflowId: 'workflow-1',
        purchaseType: 'stripe_checkout',
        stripeSessionId: 'cs_test_123',
        amountCents: 9500,
      });

      expect(id).toBe(43);
      expect(mockDB.bind).toHaveBeenCalledWith(
        'user-1',
        'workflow-1',
        'stripe_checkout',
        0,
        'cs_test_123',
        9500,
      );
    });
  });

  describe('getUserPackagePurchases', () => {
    it('should return purchase history', async () => {
      const { getUserPackagePurchases } = await import('@/lib/design-package/queries');
      mockDB.all.mockResolvedValue({
        results: [
          {
            id: 1,
            user_id: 'user-1',
            workflow_id: 'wf-1',
            purchase_type: 'credits',
            credits_deducted: 2,
            stripe_session_id: null,
            amount_cents: null,
            purchased_at: '2026-03-15T00:00:00Z',
          },
        ],
      });

      const purchases = await getUserPackagePurchases(mockDB as any, 'user-1');
      expect(purchases).toHaveLength(1);
      expect(purchases[0].workflow_id).toBe('wf-1');
      expect(purchases[0].purchase_type).toBe('credits');
    });

    it('should return empty array when no purchases', async () => {
      const { getUserPackagePurchases } = await import('@/lib/design-package/queries');
      mockDB.all.mockResolvedValue({ results: [] });

      const purchases = await getUserPackagePurchases(mockDB as any, 'user-1');
      expect(purchases).toHaveLength(0);
    });
  });

  describe('hasStripePurchase', () => {
    it('should return true for existing Stripe session', async () => {
      const { hasStripePurchase } = await import('@/lib/design-package/queries');
      mockDB.first.mockResolvedValue({ id: 1 });

      const result = await hasStripePurchase(mockDB as any, 'cs_test_123');
      expect(result).toBe(true);
    });

    it('should return false for non-existent Stripe session', async () => {
      const { hasStripePurchase } = await import('@/lib/design-package/queries');
      mockDB.first.mockResolvedValue(null);

      const result = await hasStripePurchase(mockDB as any, 'cs_test_999');
      expect(result).toBe(false);
    });
  });
});

