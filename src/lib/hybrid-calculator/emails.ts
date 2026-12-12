/**
 * Resend email templates for hybrid simulation contact capture.
 * Raw fetch — no SDK, same pattern as comms/notify.ts.
 *
 * EBATT-104 Sprint 1.
 */

import type { SimulationSummary, TopologyType } from './engine/types';

// ── Topology display names (matches existing codebase pattern) ───────────

const TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Generator Only',
  2: 'PV + Generator',
  3: 'PV + Battery',
  4: 'PV + Battery + Generator',
};

// ── Helpers ──────────────────────────────────────────────────────────────

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatKwh(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function formatPercent(value: number): string {
  return value.toFixed(1);
}

// ── Email sending ────────────────────────────────────────────────────────

interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
}

async function sendEmail(params: SendEmailParams): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return false;
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'eBatt.ai <notifications@ebatt.ai>',
        to: [params.to],
        subject: params.subject,
        html: params.html,
      }),
    });

    return response.ok;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[EBATT-104] Email send failed: ${msg}`);
    return false;
  }
}

// ── User result email ────────────────────────────────────────────────────

interface UserEmailInput {
  email: string;
  fullName: string;
  simulationId: string;
  topology: TopologyType;
  summary: SimulationSummary;
}

function buildUserEmailHtml(input: UserEmailInput): string {
  const topologyName = TOPOLOGY_NAMES[input.topology] ?? `Topology ${input.topology}`;
  const s = input.summary;

  let energyRows = `
    <tr><td>Total Energy Demand</td><td>${formatKwh(s.totalEnergyDemand)} kWh/year</td></tr>
    <tr><td>Unsupplied Energy</td><td>${formatKwh(s.energyUnsupplied)} kWh (${formatPercent(s.unsuppliedPercent)}%)</td></tr>`;

  if (s.pvOutput) {
    energyRows += `
    <tr><td>PV Generation</td><td>${formatKwh(s.pvOutput.totalPV)} kWh/year</td></tr>`;
  }
  if (s.batterySupplied != null) {
    energyRows += `
    <tr><td>Battery Supplied</td><td>${formatKwh(s.batterySupplied)} kWh/year</td></tr>`;
  }
  if (s.generatorOutput) {
    energyRows += `
    <tr><td>Generator Supplied</td><td>${formatKwh(s.generatorOutput.loadSupplied)} kWh/year</td></tr>
    <tr><td>Fuel Consumed</td><td>${formatKwh(s.generatorOutput.fuelUsed)} L/year</td></tr>`;
  }

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <h2 style="color: #1a1a1a;">Your Hybrid Energy Simulation Results</h2>
  <p>Hi ${escapeHtml(input.fullName)},</p>
  <p>Thank you for using the eBatt.ai Hybrid Energy Calculator. Here is a summary of your simulation results.</p>
  <h3 style="color: #2563eb;">Configuration: ${escapeHtml(topologyName)}</h3>
  <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
    <thead>
      <tr style="background: #f3f4f6;">
        <th style="text-align: left; padding: 8px; border-bottom: 1px solid #e5e7eb;">Metric</th>
        <th style="text-align: left; padding: 8px; border-bottom: 1px solid #e5e7eb;">Value</th>
      </tr>
    </thead>
    <tbody>${energyRows}
    </tbody>
  </table>
  <p>
    <a href="https://ebatt.ai/hybrid-calculator" style="display: inline-block; padding: 10px 20px; background: #2563eb; color: #fff; text-decoration: none; border-radius: 4px;">View Full Results</a>
  </p>
  <p style="color: #6b7280; font-size: 12px;">
    You are receiving this email because you submitted your contact details on eBatt.ai.
    Simulation ID: ${escapeHtml(input.simulationId)}
  </p>
</body>
</html>`;
}

export async function sendHybridResultEmail(input: UserEmailInput): Promise<boolean> {
  return sendEmail({
    to: input.email,
    subject: `Your Hybrid Energy Simulation Results — ${TOPOLOGY_NAMES[input.topology] ?? 'Simulation'}`,
    html: buildUserEmailHtml(input),
  });
}

// ── Admin notification email ─────────────────────────────────────────────

interface AdminEmailInput {
  email: string;
  fullName: string;
  company?: string;
  phone?: string;
  requestDiscussion: boolean;
  requestQuote: boolean;
  simulationId: string;
  topology: TopologyType;
  summary: SimulationSummary;
}

function buildAdminEmailHtml(input: AdminEmailInput): string {
  const topologyName = TOPOLOGY_NAMES[input.topology] ?? `Topology ${input.topology}`;
  const s = input.summary;
  const flags: string[] = [];
  if (input.requestDiscussion) flags.push('Discussion');
  if (input.requestQuote) flags.push('Battery Quote');
  const flagText = flags.length > 0 ? flags.join(', ') : 'Information only';

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
  <h2 style="color: #1a1a1a;">New Hybrid Calculator Lead</h2>
  <h3>Contact Details</h3>
  <ul>
    <li><strong>Name:</strong> ${escapeHtml(input.fullName)}</li>
    <li><strong>Email:</strong> ${escapeHtml(input.email)}</li>
    ${input.company ? `<li><strong>Company:</strong> ${escapeHtml(input.company)}</li>` : ''}
    ${input.phone ? `<li><strong>Phone:</strong> ${escapeHtml(input.phone)}</li>` : ''}
    <li><strong>Requested:</strong> ${escapeHtml(flagText)}</li>
  </ul>
  <h3>Simulation Summary</h3>
  <ul>
    <li><strong>Topology:</strong> ${escapeHtml(topologyName)}</li>
    <li><strong>Demand:</strong> ${formatKwh(s.totalEnergyDemand)} kWh/year</li>
    <li><strong>Unsupplied:</strong> ${formatPercent(s.unsuppliedPercent)}%</li>
    ${s.pvOutput ? `<li><strong>PV Output:</strong> ${formatKwh(s.pvOutput.totalPV)} kWh/year</li>` : ''}
    ${s.batterySupplied != null ? `<li><strong>Battery:</strong> ${formatKwh(s.batterySupplied)} kWh/year</li>` : ''}
    ${s.generatorOutput ? `<li><strong>Generator:</strong> ${formatKwh(s.generatorOutput.loadSupplied)} kWh/year</li>` : ''}
  </ul>
  <p style="color: #6b7280; font-size: 12px;">Simulation ID: ${escapeHtml(input.simulationId)}</p>
</body>
</html>`;
}

export async function sendHybridAdminEmail(input: AdminEmailInput): Promise<boolean> {
  const adminEmail = process.env.HYBRID_ADMIN_NOTIFY_EMAIL ?? 'contact@ebatt.ai';
  return sendEmail({
    to: adminEmail,
    subject: `[Lead] Hybrid Calculator — ${escapeHtml(input.fullName)}${input.requestQuote ? ' (Quote Request)' : ''}`,
    html: buildAdminEmailHtml(input),
  });
}
