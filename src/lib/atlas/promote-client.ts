/**
 * EBATT-242 Sprint 4 — thin outbound client for the atlas promote core.
 *
 * Drives approval through the shipped atlas promote_and_score_manufacturer()
 * core (ATLAS-016) via the companion ATLAS-022 endpoint
 * `POST ${ATLAS_API_BASE_URL}/admin/promote`, authenticated with the
 * `X-Admin-Token` header (the value atlas's verify_admin_token checks). This is
 * the ONLY approval write-path — eBatt D1 never writes atlas_stage directly
 * (load-bearing contract, spec §2).
 *
 * Workers-runtime note (planner R1): secrets arrive via the cloudflare-context
 * env binding, NOT process.env. AtlasClient.base() is private and reads
 * process.env (empty in Workers), so this client takes env as a param and reads
 * env.ATLAS_API_BASE_URL / env.ATLAS_ADMIN_TOKEN directly. Only the exported
 * AtlasUnavailableError is reused from client.ts — NOT AtlasClient.
 *
 * Never throws uncaught: every failure (missing config, network, non-2xx,
 * malformed body) is mapped to { ok: false, error }. The decision route maps
 * !ok → 502 and records NO decision row.
 */
import { AtlasUnavailableError } from "./client";

export interface PromoteEnv {
  ATLAS_API_BASE_URL?: string;
  ATLAS_ADMIN_TOKEN?: string;
}

export type PromoteClientResult =
  | { ok: true; flipped: boolean; composite: number | null; errors: string[] }
  | { ok: false; error: string };

/**
 * Atlas PromoteResult wire shape (ATLAS-016). Field names unverified against the
 * companion ATLAS-022 contract — parsed defensively (planner R3 / fallback F1).
 */
interface PromoteResultWire {
  manufacturer_id?: string;
  manufacturer_name?: string;
  flipped?: boolean;
  composite?: number | null;
  component_count?: number;
  errors?: string[];
}

export async function promoteManufacturer(
  env: PromoteEnv,
  { manufacturerId, name }: { manufacturerId: string; name: string },
): Promise<PromoteClientResult> {
  const baseUrl = env.ATLAS_API_BASE_URL;
  const adminToken = env.ATLAS_ADMIN_TOKEN;
  if (!baseUrl || !adminToken) {
    return { ok: false, error: "ATLAS not configured" };
  }

  try {
    const res = await fetch(`${baseUrl}/admin/promote`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Admin-Token": adminToken,
      },
      // atlas /admin/promote (ATLAS-022) requires `manufacturer_name`; the
      // extra manufacturer_id is ignored by the Pydantic model (harmless).
      body: JSON.stringify({ manufacturer_id: manufacturerId, manufacturer_name: name }),
    });

    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      return {
        ok: false,
        error: `promote ${baseUrl}/admin/promote returned ${res.status}${raw ? `: ${raw}` : ""}`,
      };
    }

    const body = (await res.json().catch(() => null)) as PromoteResultWire | null;
    if (!body || typeof body !== "object") {
      return { ok: false, error: "promote returned a non-JSON body" };
    }

    const errors = Array.isArray(body.errors) ? body.errors : [];
    return {
      ok: true,
      flipped: body.flipped === true,
      composite: typeof body.composite === "number" ? body.composite : null,
      errors,
    };
  } catch (cause) {
    const err =
      cause instanceof AtlasUnavailableError
        ? cause.message
        : `promote fetch failed: ${cause instanceof Error ? cause.message : String(cause)}`;
    return { ok: false, error: err };
  }
}
