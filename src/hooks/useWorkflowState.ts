/**
 * React hook for tool pages to interact with workflow state.
 * Fetches pre-populated input params and reports step results back.
 *
 * EBATT-051 Sprint 1.
 */
import { useState, useEffect, useCallback } from 'react';

/** State returned by the workflow state API. */
export interface WorkflowPageState {
  workflowId: string;
  workflowState: string;
  inputParams: Record<string, unknown> | null;
  stepStatus: string | null;
  requirements: Record<string, unknown> | null;
  progress: {
    total: number;
    completed: number;
    pending: number;
    ready: number;
  };
  completedDeliverables: Array<{
    step: string;
    deliverables: Array<{
      type: string;
      label: string;
      url?: string;
      r2Key?: string;
    }>;
  }>;
  /** All steps with current status (for progress bar). */
  steps: Array<{
    step: string;
    status: string;
    resultSummary?: string;
  }>;
  /** Associated quote request ID. */
  quoteRequestId: string | null;
}

export interface UseWorkflowStateResult {
  /** Workflow state data (null until loaded or if no active workflow). */
  state: WorkflowPageState | null;
  /** True while the initial fetch is in progress. */
  loading: boolean;
  /** Error message if the fetch failed. */
  error: string | null;
  /** Report step completion result back to the workflow. */
  reportResult: (result: {
    result: Record<string, unknown>;
    resultSummary?: string;
    deliverables?: Array<{
      type: string;
      label: string;
      url?: string;
      r2Key?: string;
    }>;
  }) => Promise<boolean>;
}

/**
 * Hook for tool pages to fetch workflow state and report results.
 * Reads workflowId from URL query param `?workflow=<id>`.
 *
 * @param step - The workflow step this page handles (e.g., 'sizing', 'spatial')
 */
export function useWorkflowState(step: string): UseWorkflowStateResult {
  const [state, setState] = useState<WorkflowPageState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workflowId, setWorkflowId] = useState<string | null>(null);

  // Extract workflowId from URL on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const wfId = params.get('workflow');
    if (wfId) {
      setWorkflowId(wfId);
    }
  }, []);

  // Fetch workflow state when workflowId is available
  useEffect(() => {
    if (!workflowId) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch(`/api/v1/project-workflow/${workflowId}/state?step=${step}`, {
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          setError(`Failed to load workflow state: ${res.status} ${text}`.trim());
          setLoading(false);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setState(data.result ?? data);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load workflow state');
        setLoading(false);
      });

    return () => { cancelled = true; };
  }, [workflowId, step]);

  const reportResult = useCallback(async (result: {
    result: Record<string, unknown>;
    resultSummary?: string;
    deliverables?: Array<{
      type: string;
      label: string;
      url?: string;
      r2Key?: string;
    }>;
  }): Promise<boolean> => {
    if (!workflowId) return false;

    try {
      const res = await fetch(`/api/v1/project-workflow/${workflowId}/step-result`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step, ...result }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, [workflowId, step]);

  return { state, loading, error, reportResult };
}
