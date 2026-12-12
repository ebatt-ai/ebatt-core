import type { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { MFR_SESSION_CONFIG } from "@/lib/manufacturer-auth/session";
import { QUOTE_WRITE_ROLES } from "@/lib/quotes/quote-types";
import type { StatementVendor } from "./types";

export interface StatementPrincipal {
  vendor: StatementVendor;
  /** False for a manufacturer `viewer` and for a main-app role outside QUOTE_WRITE_ROLES. */
  canDecide: boolean;
  /** The acting account, for `statement_line_verdicts.decided_by`: `mfr:<id>` or the user id. */
  actorRef: string;
}

export type StatementAuthOutcome =
  | { ok: true; principal: StatementPrincipal }
  | { ok: false; status: 401 | 403 | 404; error: string };

/** The portal cookie wins: a manufacturer session is never the main-app path. */
export function hasManufacturerCookie(request: NextRequest): boolean {
  return request.cookies.get(MFR_SESSION_CONFIG.COOKIE_NAME) !== undefined;
}

/** A manufacturer is keyed by its organisation when it has one, else by its id. */
export function manufacturerVendor(manufacturerId: number, orgId: string | null): StatementVendor {
  return orgId === null
    ? { kind: "manufacturer", ref: String(manufacturerId), orgId: null }
    : { kind: "org", ref: orgId, orgId };
}

/** A main-app seller is keyed by its acting organisation. */
export function actorVendor(orgId: string): StatementVendor {
  return { kind: "org", ref: orgId, orgId };
}

export async function resolveStatementVendor(
  request: NextRequest,
  env: { DB: D1Database },
): Promise<StatementAuthOutcome> {
  if (hasManufacturerCookie(request)) {
    const auth = await authenticateManufacturerRequest(request, env);
    if (auth.success) {
      const row = await env.DB.prepare(`SELECT org_id FROM manufacturers WHERE id = ?`)
        .bind(auth.context.manufacturerId)
        .first<{ org_id: string | null }>();
      return {
        ok: true,
        principal: {
          vendor: manufacturerVendor(auth.context.manufacturerId, row?.org_id ?? null),
          canDecide: auth.context.role !== "viewer",
          actorRef: `mfr:${auth.context.manufacturerUserId}`,
        },
      };
    }
    // A stale portal cookie must not shadow a valid main-app session; fall through.
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return { ok: false, status: 401, error: auth.error };
  const org = auth.context.actor?.org;
  if (!org) return { ok: false, status: 404, error: "Not found" };
  return {
    ok: true,
    principal: {
      vendor: actorVendor(org.id),
      canDecide: (QUOTE_WRITE_ROLES as readonly string[]).includes(auth.context.actor?.membershipRole ?? ""),
      actorRef: auth.context.userId,
    },
  };
}
