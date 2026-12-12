/**
 * Simulation History Panel — list, load, and delete past simulation runs.
 * Fetches GET /api/v1/hybrid/simulations on mount.
 * EBATT-103 Sprint 4.
 */
'use client';

import { useState, useEffect, useCallback } from 'react';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

interface SimulationListItem {
  id: string;
  topology: number;
  status: string;
  summary: SimulationSummary | null;
  createdAt: string;
}

interface SimulationHistoryPanelProps {
  onLoadSimulation: (id: string, summary: SimulationSummary) => void;
  onBack: () => void;
}

const TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Gen Only',
  2: 'PV+Gen',
  3: 'PV+Batt',
  4: 'PV+Batt+Gen',
};

const TOPOLOGY_COLORS: Record<number, string> = {
  1: 'bg-amber-600',
  2: 'bg-green-600',
  3: 'bg-blue-600',
  4: 'bg-purple-600',
};

const STATUS_COLORS: Record<string, string> = {
  completed: 'text-green-400',
  pending: 'text-yellow-400',
  running: 'text-blue-400',
  failed: 'text-red-400',
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function SimulationHistoryPanel({
  onLoadSimulation,
  onBack,
}: SimulationHistoryPanelProps): React.ReactElement {
  const [simulations, setSimulations] = useState<SimulationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function fetchList(): Promise<void> {
      try {
        const res = await fetch('/api/v1/hybrid/simulations');
        if (!res.ok) {
          setError('Failed to load simulation history.');
          return;
        }
        const json = await res.json();
        const items = json?.result?.simulations ?? [];
        if (!cancelled) {
          setSimulations(items.map((s: Record<string, unknown>) => ({
            id: s.id as string,
            topology: s.topology as number,
            status: s.status as string,
            summary: s.summary as SimulationSummary | null,
            createdAt: s.createdAt as string,
          })));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          const detail = err instanceof Error ? err.message : 'Unknown error';
          setError(`Unable to load simulation history: ${detail}`);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchList();
    return () => { cancelled = true; };
  }, []);

  const handleDelete = useCallback(async (id: string): Promise<void> => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/v1/hybrid/simulations/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setSimulations((prev) => prev.filter((s) => s.id !== id));
      }
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : 'Unknown error';
      setError(`Failed to delete simulation: ${detail}`);
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  }, []);

  if (loading) {
    return (
      <div className="hybrid-simulation-history hybrid-simulation-history--loading text-center py-12">
        <p className="hybrid-simulation-history__status-text text-slate-400">Loading simulation history...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="hybrid-simulation-history hybrid-simulation-history--error text-center py-12">
        <p className="hybrid-simulation-history__status-text text-red-400 mb-4">{error}</p>
        <button type="button" onClick={onBack} className="hybrid-simulation-history__back-link text-blue-400 hover:underline">
          Back to Wizard
        </button>
      </div>
    );
  }

  return (
    <div className="hybrid-simulation-history">
      <div className="hybrid-simulation-history__header flex items-center justify-between mb-6">
        <h2 className="hybrid-simulation-history__title text-xl font-semibold">Simulation History</h2>
        <button
          type="button"
          onClick={onBack}
          className="hybrid-simulation-history__back px-4 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 text-sm transition-colors"
        >
          Back to Wizard
        </button>
      </div>

      {simulations.length === 0 ? (
        <div className="hybrid-simulation-history__empty text-center py-12 text-slate-400">
          <p className="mb-2">No simulations yet.</p>
          <p className="text-sm">Use the wizard to run your first simulation.</p>
        </div>
      ) : (
        <div className="hybrid-simulation-history__list space-y-2">
          {simulations.map((sim) => (
            <div
              key={sim.id}
              data-topology={String(sim.topology)}
              data-status={sim.status}
              className="hybrid-simulation-history__item p-4 rounded-lg border border-slate-700 bg-slate-900/50 flex flex-wrap items-center gap-3"
            >
              {/* Topology badge */}
              <span className={`hybrid-simulation-history__topology px-2 py-0.5 rounded text-xs font-medium text-white ${TOPOLOGY_COLORS[sim.topology] ?? 'bg-slate-600'}`}>
                {TOPOLOGY_NAMES[sim.topology] ?? `T${sim.topology}`}
              </span>

              {/* Date */}
              <span className="hybrid-simulation-history__date text-sm text-slate-400">{formatDate(sim.createdAt)}</span>

              {/* Status */}
              <span className={`hybrid-simulation-history__status text-xs font-medium uppercase ${STATUS_COLORS[sim.status] ?? 'text-slate-400'}`}>
                {sim.status}
              </span>

              {/* Summary stats */}
              {sim.summary && (
                <span className="hybrid-simulation-history__summary text-xs text-slate-500 hidden sm:inline">
                  {(100 - sim.summary.unsuppliedPercent).toFixed(1)}% met
                </span>
              )}

              {/* Actions */}
              <div className="hybrid-simulation-history__actions ml-auto flex gap-2">
                {sim.status === 'completed' && sim.summary && (
                  <button
                    type="button"
                    onClick={() => onLoadSimulation(sim.id, sim.summary!)}
                    className="hybrid-simulation-history__action hybrid-simulation-history__action--load px-3 py-1 rounded text-xs bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                  >
                    Load
                  </button>
                )}
                {confirmDeleteId === sim.id ? (
                  <div className="hybrid-simulation-history__confirm flex gap-1">
                    <button
                      type="button"
                      onClick={() => handleDelete(sim.id)}
                      disabled={deletingId === sim.id}
                      className="hybrid-simulation-history__action hybrid-simulation-history__action--confirm px-2 py-1 rounded text-xs bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 transition-colors"
                    >
                      {deletingId === sim.id ? '...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="hybrid-simulation-history__action hybrid-simulation-history__action--cancel px-2 py-1 rounded text-xs bg-slate-700 text-slate-300 hover:bg-slate-600 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(sim.id)}
                    className="hybrid-simulation-history__action hybrid-simulation-history__action--delete px-3 py-1 rounded text-xs bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-red-400 transition-colors"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
