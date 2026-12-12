/**
 * EBATT-224 — Cloudflare Worker entry with scheduled() handler.
 *
 * Wraps the OpenNext-generated `.open-next/worker.js` build artifact,
 * re-exporting its `fetch` + named DO handlers and adding a
 * `scheduled(event, env, ctx)` handler for the EBATT-224 daily
 * auto-settle cron (04:30 UTC — wrangler.jsonc `triggers.crons`).
 *
 * Pattern ported from EBATT-220 Sprint 6 (commit f11dac5a). This entry now
 * owns three crons, routed by event.cron in scheduled() below:
 *   - 04:30 UTC auto-settle of stale vendor-clarification threads (EBATT-224)
 *   - 04:00 UTC sweep of soft-deleted AI chat threads (EBATT-221 Sprint 5)
 *   - 03:00 UTC four sequential sweeps (EBATT-289 + EBATT-846 + EBATT-934): the
 *     NO_RESPONSE transmittal sweep (resumes the EBATT-220 Sprint 6 sweep that
 *     was built but never merged to main), then EBATT-846's 36-month interview
 *     retention sweep, then the global pending-artefact retry, then EBATT-934's
 *     public-issues sync.
 *
 * `npx opennextjs-cloudflare build` MUST run before `npx wrangler deploy`
 * so `.open-next/worker.js` exists for the static import below.
 */
import worker from '../.open-next/worker.js';
// Relative import — wrangler's esbuild bundle pass does not consult
// tsconfig.json `paths`, so we cannot use `@/lib/...` aliases here.
import { autoSettleStaleClarifications } from './lib/cron/auto-settle-stale-clarifications';
import { sweepDeletedThreads } from './lib/cron/sweep-deleted-threads';
import { sweepNoResponseTransmittals } from './lib/cron/sweep-no-response-transmittals';
import { sweepInterviewRetention } from './lib/cron/sweep-interview-retention';
import { retryPendingInterviewArtefacts } from './lib/cron/retry-pending-interview-artefacts';
import { LETTER_REMINDER_CRON, runLetterFollowups } from './lib/cron/letter-reminder';
import { runStatementNotices } from './lib/cron/statement-notice';
import { reconcilePublicIssues } from './lib/public-issues/reconcile';

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from '../.open-next/worker.js';

interface ScheduledEvent {
  cron: string;
  scheduledTime: number;
}

interface ScheduledEnv {
  DB: import('./lib/cloudflare-types').D1Database;
  PROJECT_DOCS: import('./lib/cloudflare-types').R2Bucket;
  CLARIFICATION_AUTO_SETTLE_DAYS?: string;
  /** EBATT-874: the Letter of Intent follow-up (05:00 UTC). */
  RESEND_API_KEY?: string;
  RESEND_API_BASE?: string;
  LETTER_OF_INTENT_ENABLED?: string;
  /** EBATT-884: the owner switches; the notice sends only when both are "true" (B3). */
  VENDOR_STATEMENTS_ENABLED?: string;
  VENDOR_STATEMENT_NOTICES_ENABLED?: string;
  /** EBATT-934 (F05): read-only "Issues: read" token on the tracked repositories. */
  GITHUB_ISSUES_READ_TOKEN?: string;
  /** EBATT-934 (F05): injectable GitHub API base for the runtime probe; default api.github.com. */
  GITHUB_API_BASE?: string;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const AUTO_SETTLE_CRON = '30 4 * * *';
// EBATT-221 Sprint 5 — daily sweep of soft-deleted AI chat threads (distinct
// from AUTO_SETTLE_CRON; routed by controller.cron below).
const SWEEP_DELETED_THREADS_CRON = '0 4 * * *';
// EBATT-289 — daily NO_RESPONSE transmittal sweep (03:00 UTC; distinct from the
// 04:30 auto-settle and 04:00 deleted-threads crons; routed by event.cron below).
const SWEEP_NO_RESPONSE_TRANSMITTALS_CRON = '0 3 * * *';

interface CronTask {
  event: string;
  run: () => Promise<unknown>;
}

/**
 * EBATT-846: the 03:00 UTC branch runs four independent sweeps in sequence, so the retry
 * sees rows the retention sweep just marked pending. Each logs its own summary; a failure
 * of one is logged and never stops the next.
 */
async function runNightlySweeps(env: ScheduledEnv): Promise<void> {
  const tasks: CronTask[] = [
    { event: 'cron_sweep_no_response_transmittals', run: () => sweepNoResponseTransmittals(env.DB) },
    { event: 'cron_interview_retention', run: () => sweepInterviewRetention(env.DB, env.PROJECT_DOCS) },
    { event: 'cron_interview_pending_artefacts',
      run: () => retryPendingInterviewArtefacts(env.DB, env.PROJECT_DOCS) },
    {
      event: 'cron_public_issues_sync',
      run: () => reconcilePublicIssues(env.DB, {
        token: env.GITHUB_ISSUES_READ_TOKEN ?? null,
        apiBase: env.GITHUB_API_BASE ?? null,
        full: false,
      }),
    },
  ];
  for (const task of tasks) {
    try {
      const result = await task.run() as Record<string, unknown>;
      console.log(JSON.stringify({ event: task.event, ...result }));
    } catch (error: unknown) {
      console.error(JSON.stringify({
        event: `${task.event}_error`,
        message: error instanceof Error ? error.message : String(error),
      }));
    }
  }
}

export default {
  fetch: worker.fetch,
  async scheduled(
    event: ScheduledEvent,
    env: ScheduledEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (event.cron === AUTO_SETTLE_CRON) {
      const ageDays = env.CLARIFICATION_AUTO_SETTLE_DAYS
        ? parseInt(env.CLARIFICATION_AUTO_SETTLE_DAYS, 10)
        : undefined;
      ctx.waitUntil(
        autoSettleStaleClarifications(env.DB, env.PROJECT_DOCS, { ageDays })
          .then((result) => {
            console.log(
              JSON.stringify({ event: 'cron_auto_settle_clarifications', ...result }),
            );
          })
          .catch((error: unknown) => {
            console.error(
              JSON.stringify({
                event: 'cron_auto_settle_clarifications_error',
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          }),
      );
    } else if (event.cron === SWEEP_DELETED_THREADS_CRON) {
      ctx.waitUntil(
        sweepDeletedThreads(env.DB)
          .then((result) => {
            console.log(
              JSON.stringify({ event: 'cron_sweep_deleted_threads', ...result }),
            );
          })
          .catch((error: unknown) => {
            console.error(
              JSON.stringify({
                event: 'cron_sweep_deleted_threads_error',
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          }),
      );
    } else if (event.cron === SWEEP_NO_RESPONSE_TRANSMITTALS_CRON) {
      ctx.waitUntil(runNightlySweeps(env));
    } else if (event.cron === LETTER_REMINDER_CRON) {
      ctx.waitUntil(
        runLetterFollowups(
          env.DB,
          { RESEND_API_KEY: env.RESEND_API_KEY, apiBase: env.RESEND_API_BASE },
          env.LETTER_OF_INTENT_ENABLED === 'true',
        )
          .then((result) => {
            console.log(JSON.stringify({ event: 'cron_letter_followups', ...result }));
          })
          .catch((error: unknown) => {
            console.error(
              JSON.stringify({
                event: 'cron_letter_followups_error',
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          }),
      );
      ctx.waitUntil(
        runStatementNotices(env.DB, {
          RESEND_API_KEY: env.RESEND_API_KEY,
          apiBase: env.RESEND_API_BASE,
          VENDOR_STATEMENTS_ENABLED: env.VENDOR_STATEMENTS_ENABLED,
          VENDOR_STATEMENT_NOTICES_ENABLED: env.VENDOR_STATEMENT_NOTICES_ENABLED,
        }, event.scheduledTime ? new Date(event.scheduledTime) : new Date())
          .then((result) => {
            console.log(JSON.stringify({ event: 'cron_statement_notices', ...result }));
          })
          .catch((error: unknown) => {
            console.error(
              JSON.stringify({
                event: 'cron_statement_notices_error',
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          }),
      );
    }
  },
};
