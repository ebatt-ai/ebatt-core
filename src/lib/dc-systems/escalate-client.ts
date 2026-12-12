/**
 * EBATT-684 (spec §4.6): the browser side of a persisted escalation. Resolves the project (the
 * given id, else the caller's default project), then POSTs the chosen standard system to
 * `/api/v1/projects/{id}/design/from-standard-system`. Never throws.
 *
 * Client-safe: type-only imports, `fetch` only.
 */
import type { DcConfiguratorFormState, DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import type { DcSystemResultSnapshot } from "@/lib/dc-systems/dc-persistence";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";

export type EscalateOutcome =
  | { ok: true; projectId: string }
  | { ok: false; reason: "signed_out" | "not_published" | "failed" };

export const ESCALATE_SIGNED_OUT_COPY = "Sign in to open this system in the Design Studio.";
export const ESCALATE_NOT_PUBLISHED_COPY =
  "This version of the system is no longer published. Run the configurator again.";
export const ESCALATE_FAILED_COPY = "Could not open this system in the Design Studio. Try again.";

const ENSURE_DEFAULT_PATH = "/api/v1/project-context/ensure-default";
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;

const escalatePath = (projectId: string): string =>
  `/api/v1/projects/${encodeURIComponent(projectId)}/design/from-standard-system`;

/** The five engineering inputs buildDcSystemResult echoes (dc-persistence.ts:75-97). */
function formInput(form: DcConfiguratorFormState): DcSystemResultSnapshot["input"] {
  return {
    nominalBatteryVoltage: form.nominalBatteryVoltage,
    depthOfDischargePercent: form.depthOfDischargePercent,
    futureGrowthContingencyPercent: form.futureGrowthContingencyPercent,
    designMarginPercent: form.designMarginPercent,
    rechargeRatePercent: form.rechargeRatePercent,
  };
}

function logClientError(step: string, error: unknown, projectId?: string): void {
  console.error(
    JSON.stringify({
      event: "dc_escalate_client_error",
      step,
      projectId,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}

/** The caller's default project id, or the outcome that stops the escalation. */
async function ensureDefaultProject(): Promise<string | EscalateOutcome> {
  try {
    const res = await fetch(ENSURE_DEFAULT_PATH, { method: "POST", credentials: "include", cache: "no-store" });
    if (res.status === HTTP_UNAUTHORIZED) return { ok: false, reason: "signed_out" };
    if (!res.ok) return { ok: false, reason: "failed" };
    const json = (await res.json().catch(() => null)) as { result?: { id?: unknown } } | null;
    const id = json?.result?.id;
    if (typeof id !== "string" || id.length === 0) return { ok: false, reason: "failed" };
    return id;
  } catch (error) {
    logClientError("ensure_default", error);
    return { ok: false, reason: "failed" };
  }
}

/** Resolves the project (given id, else ensure-default), then POSTs the escalation. Never throws. */
export async function escalateToStudio(args: {
  projectId: string | null;
  rec: DcRecommendOptionPayload;
  choice: DcSendChoice;
  result: DcRecommendApiResult;
  form: DcConfiguratorFormState | null; // null from the AI card → input: null
}): Promise<EscalateOutcome> {
  const { rec, choice, result, form } = args;
  const version = rec.systemVersion;
  // A pick saved before EBATT-670 carries no version; nothing is published at an unknown one.
  if (version === undefined) return { ok: false, reason: "not_published" };

  const resolved = args.projectId ?? (await ensureDefaultProject());
  if (typeof resolved !== "string") return resolved;

  const body = {
    standardSystemId: rec.system.id,
    version,
    choice,
    result: {
      requirement: result.requirement,
      recommendation: {
        cheapest: result.recommendation.cheapest,
        smallest: result.recommendation.smallest,
        candidateCount: result.recommendation.candidateCount,
      },
    },
    input: form === null ? null : formInput(form),
  };
  try {
    const res = await fetch(escalatePath(resolved), {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === HTTP_UNAUTHORIZED) return { ok: false, reason: "signed_out" };
    if (res.status === HTTP_CONFLICT) return { ok: false, reason: "not_published" };
    if (!res.ok) return { ok: false, reason: "failed" };
    return { ok: true, projectId: resolved };
  } catch (error) {
    logClientError("escalate", error, resolved);
    return { ok: false, reason: "failed" };
  }
}
