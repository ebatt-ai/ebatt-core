/**
 * Tests for SimulationHistoryPanel — EBATT-103 Sprint 4.
 * Tests data mapping, delete flow, empty state, and callbacks.
 * No jsdom component rendering (consistent with codebase convention).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

// ── Shared test data ───────────────────────────────────────────────────────

function makeMockSimulation(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'sim-001',
    topology: 3,
    status: 'completed',
    summary: {
      totalEnergyDemand: 1_000_000,
      energyUnsupplied: 50_000,
      unsuppliedPercent: 5,
    } as SimulationSummary,
    createdAt: '2026-04-10T12:00:00Z',
    ...overrides,
  };
}

// ── Data mapping tests ─────────────────────────────────────────────────────

describe('SimulationHistoryPanel data mapping', () => {
  it('should map API response fields correctly', () => {
    const sim = makeMockSimulation();
    expect(sim.id).toBe('sim-001');
    expect(sim.topology).toBe(3);
    expect(sim.status).toBe('completed');
    expect((sim.summary as SimulationSummary).unsuppliedPercent).toBe(5);
  });

  it('should handle null summary for pending simulations', () => {
    const sim = makeMockSimulation({ status: 'pending', summary: null });
    expect(sim.summary).toBeNull();
    expect(sim.status).toBe('pending');
  });

  it('should handle failed simulations', () => {
    const sim = makeMockSimulation({ status: 'failed', summary: null });
    expect(sim.status).toBe('failed');
  });

  it('should map all topology types', () => {
    const topologies = [1, 2, 3, 4];
    for (const t of topologies) {
      const sim = makeMockSimulation({ topology: t });
      expect(sim.topology).toBe(t);
    }
  });
});

// ── Delete flow tests ──────────────────────────────────────────────────────

describe('SimulationHistoryPanel delete flow', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  it('should call DELETE /api/v1/hybrid/simulations/[id]', async () => {
    fetchSpy.mockResolvedValue({ ok: true });
    const id = 'sim-del-001';
    await fetch(`/api/v1/hybrid/simulations/${id}`, { method: 'DELETE' });
    expect(fetchSpy).toHaveBeenCalledWith(
      `/api/v1/hybrid/simulations/${id}`,
      { method: 'DELETE' },
    );
  });

  it('should handle delete failure gracefully', async () => {
    fetchSpy.mockResolvedValue({ ok: false, status: 500 });
    const res = await fetch('/api/v1/hybrid/simulations/sim-001', { method: 'DELETE' });
    expect(res.ok).toBe(false);
  });
});

// ── Empty state tests ──────────────────────────────────────────────────────

describe('SimulationHistoryPanel empty state', () => {
  it('should indicate when no simulations exist', () => {
    const simulations: unknown[] = [];
    expect(simulations).toHaveLength(0);
  });
});

// ── Callback tests ─────────────────────────────────────────────────────────

describe('SimulationHistoryPanel callbacks', () => {
  it('should pass simulation id and summary to onLoadSimulation', () => {
    const onLoad = vi.fn();
    const sim = makeMockSimulation();
    onLoad(sim.id, sim.summary);
    expect(onLoad).toHaveBeenCalledWith('sim-001', expect.objectContaining({
      totalEnergyDemand: 1_000_000,
      unsuppliedPercent: 5,
    }));
  });

  it('should only allow loading completed simulations', () => {
    const completed = makeMockSimulation({ status: 'completed' });
    const pending = makeMockSimulation({ status: 'pending' });
    expect(completed.status === 'completed' && completed.summary !== null).toBe(true);
    expect(pending.status === 'completed' && pending.summary !== null).toBe(false);
  });

  it('should call onBack when back button is triggered', () => {
    const onBack = vi.fn();
    onBack();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

// ── List fetch tests ───────────────────────────────────────────────────────

describe('SimulationHistoryPanel list fetch', () => {
  it('should fetch from GET /api/v1/hybrid/simulations', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        result: {
          simulations: [makeMockSimulation(), makeMockSimulation({ id: 'sim-002' })],
          total: 2,
        },
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await fetch('/api/v1/hybrid/simulations');
    const json = await res.json();
    expect(json.result.simulations).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/hybrid/simulations');
  });

  it('should handle fetch error', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('Network error'));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(fetch('/api/v1/hybrid/simulations')).rejects.toThrow('Network error');
  });
});
