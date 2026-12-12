/**
 * Lead Capture Orchestrator
 * @shared-candidate — pure library, no Next.js or eBatt-specific imports
 * (except the #1385 CRM-failure alert, ./crm-alert)
 *
 * Fire-and-forget pipeline that runs AFTER signup succeeds.
 * Each integration (ERPNext, Listmonk, webhook) is independent —
 * failures are caught and logged, never thrown.
 *
 * CRITICAL: This function must NEVER throw. If everything fails,
 * it returns a result with all success=false.
 */

import { createERPNextLeadClient } from "../erpnext/lead-client";
import { ERPNextError } from "../erpnext/client";
import type { LeadCreateData, LeadUpdateData } from "../erpnext/types";

/** Format Date as ERPNext/MySQL datetime: YYYY-MM-DD HH:MM:SS */
function erpnextDatetime(): string {
  return new Date().toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "");
}
import { createListmonkClient } from "./clients/listmonk-client";
// From listmonk-types, NOT listmonk-client: lead-pipeline.test.ts mocks the
// client module with only createListmonkClient.
import { ListmonkError } from "./clients/listmonk-types";
import { fireWebhook } from "./webhook/fire-webhook";
import { alertCrmWriteFailure } from "./crm-alert";
import { writeLeadToFrappeCrm } from "./capture-crm";
import { resolveLeadCrmTarget } from "./crm-target";
import { PLATFORM_CONFIG } from "./platformConfig";
import type { LeadCaptureInput } from "./schemas";

/**
 * Per-integration outcome. `erpnext` reports the CRM write, to whichever target
 * `LEAD_CRM_TARGET` selects (EBATT-FRAPPE-CRM D6).
 */
export interface CaptureResult {
  erpnext: { success: boolean; leadName?: string; isNew?: boolean; error?: string };
  listmonk: { success: boolean; subscriberId?: number; error?: string };
  webhook: { success: boolean; error?: string };
}

/**
 * Per-call options. `reportOnly` (EBATT-BUGFIX-240): the visitor consented only to receiving
 * the report they asked for, never to marketing. The lead is captured with `consent: false`
 * (ERPNext consent_marketing 0 and no consent_timestamp; Frappe CRM note and failure alert
 * "Marketing consent: no"; webhook consent_marketing false), and Listmonk gets the
 * transactional list only. An existing lead's or subscriber's earlier opt-in is not touched.
 */
export interface CaptureOptions {
  reportOnly?: boolean;
}

/** The feature-flag-off result. Not a failure: never logged, never alerted. */
const ERPNEXT_DISABLED = "ERPNext integration disabled";

/** What a failure line may say about the error: never its message. */
interface CaptureFailure {
  status: number | null;
  code: string;
}

/** `code` for a webhook that answered non-2xx (fireWebhook sets no errorName then). */
const WEBHOOK_HTTP_ERROR = "WEBHOOK_HTTP_ERROR";

/** The HTTP status and the error code (or class) of a thrown error. */
function describeError(error: unknown): CaptureFailure {
  const coded =
    error instanceof ERPNextError || error instanceof ListmonkError ? error : null;
  return {
    status: coded?.statusCode ?? null,
    code: coded ? coded.code : error instanceof Error ? error.name : typeof error,
  };
}

/**
 * One structured line per failed CRM write (#1385) or webhook delivery (#1425).
 * Carries the HTTP status, the error code (or class) and how the lead was
 * classified — never the error message (ERPNext's server message and a fetch
 * error can echo submitted fields), the lead's details, or credentials.
 */
function logCaptureFailure(
  event:
    | "lead_capture_erpnext_failed"
    | "lead_capture_listmonk_failed"
    | "lead_capture_webhook_failed",
  data: LeadCaptureInput,
  failure: CaptureFailure,
): void {
  console.error(JSON.stringify({
    event,
    status: failure.status,
    code: failure.code,
    sourceType: data.sourceType ?? "calculator_export",
    calculatorType: data.calculatorType,
  }));
}

/**
 * Orchestrate lead capture across ERPNext, Listmonk, and n8n webhook.
 * Each step is independent — a failure in one does not affect the others.
 */
export async function captureLeadAsync(
  input: LeadCaptureInput,
  options: CaptureOptions = {},
): Promise<CaptureResult> {
  const data: LeadCaptureInput = options.reportOnly ? { ...input, consent: false } : input;
  const result: CaptureResult = {
    erpnext: { success: false },
    listmonk: { success: false },
    webhook: { success: false },
  };

  // Run all three integrations in parallel for speed
  const [erpnextResult, listmonkResult, webhookResult] = await Promise.all([
    captureERPNext(data),
    captureListmonk(data, options.reportOnly === true),
    captureWebhook(data),
  ]);

  result.erpnext = erpnextResult;
  result.listmonk = listmonkResult;
  result.webhook = webhookResult;

  // #1385: callers still answer success, so a failed CRM write must reach a human.
  if (!erpnextResult.success && erpnextResult.error !== ERPNEXT_DISABLED) {
    alertCrmWriteFailure(data, erpnextResult.error ?? "unknown error");
  }

  return result;
}

async function captureERPNext(
  data: LeadCaptureInput,
): Promise<CaptureResult["erpnext"]> {
  if (!PLATFORM_CONFIG.features.enableERPNext) {
    return { success: false, error: ERPNEXT_DISABLED };
  }

  try {
    if (resolveLeadCrmTarget() === "frappe-crm") {
      const { leadName, isNew } = await writeLeadToFrappeCrm(data);
      return { success: true, leadName, isNew };
    }

    const client = createERPNextLeadClient();

    // Map frontend calculator type (ieee-485) → ERPNext tool_used (IEEE485)
    const erpnextTool =
      PLATFORM_CONFIG.erpnextToolMap[data.calculatorType] ?? data.calculatorType;

    const createData: LeadCreateData = {
      lead_name: data.fullName,
      email_id: data.email,
      company_name: data.company,
      source: "Website",
      source_site: PLATFORM_CONFIG.sourceSite,
      source_type: data.sourceType ?? "calculator_export",
      tool_used: erpnextTool,
      problem_summary: data.projectName,
      consent_marketing: data.consent ? 1 : 0,
      consent_timestamp: data.consent ? erpnextDatetime() : undefined,
      lead_stage: data.leadStage ?? "New",
    };

    const updateData: LeadUpdateData = {
      last_engagement_at: erpnextDatetime(),
      tool_used: erpnextTool,
      source_site: PLATFORM_CONFIG.sourceSite,
    };

    const { lead, isNew } = await client.upsertLead(
      data.email,
      createData,
      updateData,
    );

    return { success: true, leadName: lead.name, isNew };
  } catch (error) {
    logCaptureFailure("lead_capture_erpnext_failed", data, describeError(error));
    const message = error instanceof Error ? error.message : String(error);
    const detail = error instanceof ERPNextError
      ? `${message} (HTTP ${error.statusCode})`
      : message;
    return { success: false, error: detail };
  }
}

/**
 * Which Listmonk lists a capture joins. A capture with `consent: false` joins the
 * transactional list only, the same way a report-only lead does (EBATT-BUGFIX-240),
 * while the CRM contact is still written.
 */
function listmonkListsFor(data: LeadCaptureInput, reportOnly: boolean): number[] {
  if (reportOnly || !data.consent) return PLATFORM_CONFIG.getReportOnlyLists();
  return data.sourceType === "contact_form"
    ? PLATFORM_CONFIG.getContactFormLists()
    : PLATFORM_CONFIG.getCalculatorLeadLists();
}

async function captureListmonk(
  data: LeadCaptureInput,
  reportOnly: boolean,
): Promise<CaptureResult["listmonk"]> {
  if (!PLATFORM_CONFIG.features.enableListmonk) {
    return { success: false, error: "Listmonk integration disabled" };
  }

  try {
    const client = createListmonkClient();
    if (!client) {
      return { success: false, error: "Listmonk not configured (missing env vars)" };
    }

    const listIds = listmonkListsFor(data, reportOnly);
    if (listIds.length === 0) {
      return { success: false, error: "No Listmonk lists configured (IDs are 0)" };
    }

    const result = await client.upsertSubscriber(
      data.email,
      data.fullName,
      listIds,
      {
        source_site: PLATFORM_CONFIG.sourceSite,
        calculator_type: data.calculatorType,
        company: data.company ?? "",
      },
    );

    return {
      success: result.success,
      subscriberId: result.subscriberId,
      error: result.error,
    };
  } catch (error) {
    logCaptureFailure("lead_capture_listmonk_failed", data, describeError(error));
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function captureWebhook(
  data: LeadCaptureInput,
): Promise<CaptureResult["webhook"]> {
  if (!PLATFORM_CONFIG.features.enableWebhook) {
    return { success: false, error: "Webhook integration disabled" };
  }

  try {
    const webhookUrl = process.env[PLATFORM_CONFIG.webhook.envKey];
    if (!webhookUrl) {
      return { success: false, error: "N8N_WEBHOOK_URL not configured" };
    }

    const webhookSecret =
      process.env[PLATFORM_CONFIG.webhook.secretEnvKey] ?? undefined;

    const result = await fireWebhook(
      webhookUrl,
      {
        event: "lead.created",
        source_site: PLATFORM_CONFIG.sourceSite,
        email: data.email,
        name: data.fullName,
        company: data.company ?? "",
        calculator_type: data.calculatorType,
        project_name: data.projectName ?? "",
        consent_marketing: data.consent,
        timestamp: new Date().toISOString(),
      },
      webhookSecret,
    );

    // #1425: the only server-side record of an n8n outage. Disabled and
    // unconfigured returned above: they are not failures and are not logged.
    if (!result.success) {
      logCaptureFailure("lead_capture_webhook_failed", data, {
        status: result.statusCode ?? null,
        code: result.errorName ?? WEBHOOK_HTTP_ERROR,
      });
    }

    return { success: result.success, error: result.error };
  } catch (error) {
    logCaptureFailure("lead_capture_webhook_failed", data, describeError(error));
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
