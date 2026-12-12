/**
 * Quick Design Analytics — EBATT-109 Sprint 5 Phase 2
 *
 * Fire-and-forget event tracking for the Quick Design funnel.
 * Events are POSTed to /api/v1/quick-design/events and stored in D1.
 */

export type QuickDesignEventType =
  | 'step_enter'
  | 'step_complete'
  | 'flow_complete'
  | 'flow_abandon'
  | 'lead_capture_open'
  | 'lead_capture_submit';

export interface QuickDesignEvent {
  eventType: QuickDesignEventType;
  step?: number;
  applicationId?: string;
  metadata?: Record<string, unknown>;
}

const SESSION_KEY = 'qd_session_id';

function getSessionId(): string {
  if (typeof window === 'undefined') return 'ssr';
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

/**
 * Track a Quick Design analytics event. Fire-and-forget — never blocks UI.
 */
export function trackQuickDesignEvent(event: QuickDesignEvent): void {
  try {
    const sessionId = getSessionId();
    fetch('/api/v1/quick-design/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        eventType: event.eventType,
        step: event.step,
        applicationId: event.applicationId,
        metadata: event.metadata ? JSON.stringify(event.metadata) : undefined,
      }),
    }).catch(() => {
      // Fire-and-forget — silently ignore network errors
    });
  } catch {
    // Never throw from analytics
  }
}
