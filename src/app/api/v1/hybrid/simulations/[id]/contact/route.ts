/**
 * POST /api/v1/hybrid/simulations/[id]/contact
 *
 * Capture contact info for a hybrid simulation, trigger lead pipeline,
 * and send email notifications (user result summary + admin notification).
 *
 * Auth-gated, ownership-checked.
 * EBATT-104 Sprint 1.
 */

import { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { hybridContactSchema } from '@/lib/hybrid-calculator/contact-schemas';
import {
  getSimulation,
  updateSimulationContact,
} from '@/lib/hybrid-calculator/queries';
import { sendHybridResultEmail, sendHybridAdminEmail } from '@/lib/hybrid-calculator/emails';
import { captureLeadAsync } from '@/lib/lead-pipeline/capture';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import type { D1Database } from '@/lib/cloudflare-types';
import type { TopologyType } from '@/lib/hybrid-calculator/engine/types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  const { id } = await context.params;

  // Fetch simulation
  let simulation;
  try {
    simulation = await getSimulation(env.DB, id);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to retrieve simulation: ${msg}`, { status: 500 });
  }

  if (!simulation) {
    return apiError('validation_error', 'Simulation not found', { status: 404 });
  }

  // Validate body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = hybridContactSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid contact information', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const contact = parsed.data;

  // Store contact info in D1
  try {
    await updateSimulationContact(env.DB, id, contact);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to save contact info: ${msg}`, { status: 500 });
  }

  // Lead pipeline (fire-and-forget — never throws). The quick-design box consents only to
  // the requested report, so the lead is captured report-only (EBATT-BUGFIX-240).
  const leadStage = contact.requestQuote ? 'MQL' : 'New';
  const capturePromise = captureLeadAsync(
    {
      email: contact.email,
      fullName: contact.fullName,
      company: contact.company,
      calculatorType: 'hybrid-calc',
      projectName: `Hybrid Simulation ${id.slice(0, 8)}`,
      consent: false,
      sourceType: 'calculator_export',
      leadStage,
    },
    { reportOnly: true },
  );

  // Send emails (await both — Workers drop fire-and-forget after response)
  const emailPromise = Promise.all([
    simulation.summary
      ? sendHybridResultEmail({
          email: contact.email,
          fullName: contact.fullName,
          simulationId: id,
          topology: simulation.topology as TopologyType,
          summary: simulation.summary,
        })
      : Promise.resolve(false),
    simulation.summary
      ? sendHybridAdminEmail({
          email: contact.email,
          fullName: contact.fullName,
          company: contact.company ?? undefined,
          phone: contact.phone ?? undefined,
          requestDiscussion: contact.requestDiscussion,
          requestQuote: contact.requestQuote,
          simulationId: id,
          topology: simulation.topology as TopologyType,
          summary: simulation.summary,
        })
      : Promise.resolve(false),
  ]);

  // Await both pipelines before responding
  const [captureResult, [userEmailSent, adminEmailSent]] = await Promise.all([
    capturePromise,
    emailPromise,
  ]);

  return apiSuccess(
    {
      leadCaptured: true,
      emailSent: userEmailSent,
      adminNotified: adminEmailSent,
      pipelineResults: {
        erpnext: captureResult.erpnext.success,
        listmonk: captureResult.listmonk.success,
        webhook: captureResult.webhook.success,
      },
    },
    { standard: 'EBATT-104' },
  );
}
