/**
 * D1 query functions for quote requests (EBATT-040 Sprints 2+5).
 * Raw SQL with parameter binding — no ORM.
 */
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import type {
  CreateQuoteRequest,
  UpdateQuoteRequest,
  QuoteListQuery,
  QuoteStatus,
} from "./schemas";
import {
  buildMatchCriteriaFromQuote,
  matchManufacturersForQuote,
  type MatchManufacturersOutput,
} from "./matching";
import {
  PLATFORM_ROUTING_BLOCK,
  applyPublisherRouting,
  isInvitationRouted,
  loadDerivedPublisherInvitation,
  publisherRoutingSummary,
  standardSystemRelation,
  toStoredStandardSystemRef,
  type DerivedPublisherInvitation,
  type RfqRoutingBlock,
  type RfqRoutingMode,
} from "./routing";
import { applyStageProgress } from "@/lib/project-context/stage-progress";
import { orgIdForInsert, orgScope, toProjectScope, type ProjectScopeInput } from "@/lib/data/project-scope";

// --- Raw D1 row types ---

export interface QuoteRequestDbRow {
  id: string;
  user_id: string;
  buyer_name: string | null;
  buyer_company: string | null;
  title: string;
  source_type: string;
  source_data_json: string | null;
  chemistry: string | null;
  system_voltage: number | null;
  min_capacity_ah: number | null;
  quantity: number;
  cells_per_string: number | null;
  application_type: string | null;
  delivery_region: string | null;
  delivery_country: string | null;
  delivery_city: string | null;
  required_by_date: string | null;
  urgency: string;
  requirements_text: string | null;
  design_constraints_json: string | null;
  status: string;
  sent_at: number | null;
  expires_at: number | null;
  response_count: number;
  accepted_response_id: string | null;
  accepted_at: number | null;
  created_at: number;
  updated_at: number;
  project_id: string | null;
  org_id: string | null;
  site_id: string | null;
  standard_system_id: number | null;
  standard_system_version: number | null;
}

export interface QuoteResponseDbRow {
  id: string;
  quote_request_id: string;
  manufacturer_id: number;
  manufacturer_name: string;
  offered_model_name: string;
  offered_chemistry: string;
  offered_capacity_ah: number;
  offered_voltage: number;
  unit_price_amount: number;
  unit_price_currency: string;
  total_price_amount: number | null;
  quantity_offered: number;
  lead_time_days: number;
  shipping_cost_amount: number | null;
  shipping_cost_currency: string | null;
  shipping_method: string | null;
  incoterm: string | null;
  origin_country: string | null;
  warranty_years: number | null;
  warranty_terms: string | null;
  payment_terms: string | null;
  valid_until: number | null;
  conditions_text: string | null;
  meets_spec: number | null;
  compliance_notes: string | null;
  battery_snapshot_json: string;
  status: string;
  submitted_at: number | null;
  created_at: number;
}

interface CountRow {
  count: number;
}

// --- Mapped API types ---

export interface QuoteRequestRow {
  id: string;
  userId: string;
  buyerName: string | null;
  buyerCompany: string | null;
  title: string;
  sourceType: string;
  sourceDataJson: string | null;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  cellsPerString: number | null;
  applicationType: string | null;
  deliveryRegion: string | null;
  deliveryCountry: string | null;
  deliveryCity: string | null;
  requiredByDate: string | null;
  urgency: string;
  requirementsText: string | null;
  designConstraintsJson: string | null;
  status: string;
  sentAt: number | null;
  expiresAt: number | null;
  responseCount: number;
  acceptedResponseId: string | null;
  acceptedAt: number | null;
  createdAt: number;
  updatedAt: number;
  projectId: string | null;
  orgId: string | null;
  siteId: string | null;
  /** dc_systems.id of the picked standard system (one version); null when none (EBATT-679). */
  standardSystemId: number | null;
  /** dc_systems.version of that row, copied server-side at create. */
  standardSystemVersion: number | null;
}

/**
 * EBATT-334 Sprint 4: List row = QuoteRequestRow plus the linked project's
 * display name (project_contexts.project_code), null for orphan/dangling quotes.
 */
export interface QuoteListRow extends QuoteRequestRow {
  projectName: string | null;
}

/**
 * EBATT-213: Lean summary used by QuotesCard on /projects/[id].
 * Derived from QuoteRequestRow — trimmed to what the card needs.
 */
export interface ProjectQuoteSummary {
  id: string;
  title: string;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  status: string;
  responseCount: number;
  createdAt: number;
}

export interface QuoteResponseRow {
  id: string;
  quoteRequestId: string;
  manufacturerId: number;
  manufacturerName: string;
  offeredModelName: string;
  offeredChemistry: string;
  offeredCapacityAh: number;
  offeredVoltage: number;
  unitPriceAmount: number;
  unitPriceCurrency: string;
  totalPriceAmount: number | null;
  quantityOffered: number;
  leadTimeDays: number;
  shippingCostAmount: number | null;
  shippingCostCurrency: string | null;
  shippingMethod: string | null;
  incoterm: string | null;
  originCountry: string | null;
  warrantyYears: number | null;
  warrantyTerms: string | null;
  paymentTerms: string | null;
  validUntil: number | null;
  conditionsText: string | null;
  meetsSpec: boolean | null;
  complianceNotes: string | null;
  batterySnapshotJson: string;
  status: string;
  submittedAt: number | null;
  createdAt: number;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// --- Helpers ---

export function mapQuoteRequestRow(row: QuoteRequestDbRow): QuoteRequestRow {
  return {
    id: row.id,
    userId: row.user_id,
    buyerName: row.buyer_name ?? null,
    buyerCompany: row.buyer_company ?? null,
    title: row.title,
    sourceType: row.source_type,
    sourceDataJson: row.source_data_json,
    chemistry: row.chemistry,
    systemVoltage: row.system_voltage,
    minCapacityAh: row.min_capacity_ah,
    quantity: row.quantity,
    cellsPerString: row.cells_per_string,
    applicationType: row.application_type,
    deliveryRegion: row.delivery_region,
    deliveryCountry: row.delivery_country,
    deliveryCity: row.delivery_city,
    requiredByDate: row.required_by_date,
    urgency: row.urgency,
    requirementsText: row.requirements_text,
    designConstraintsJson: row.design_constraints_json,
    status: row.status,
    sentAt: row.sent_at,
    expiresAt: row.expires_at,
    responseCount: row.response_count,
    acceptedResponseId: row.accepted_response_id ?? null,
    acceptedAt: row.accepted_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    projectId: row.project_id ?? null,
    orgId: row.org_id ?? null,
    siteId: row.site_id ?? null,
    standardSystemId: row.standard_system_id ?? null,
    standardSystemVersion: row.standard_system_version ?? null,
  };
}

export function mapQuoteResponseRow(row: QuoteResponseDbRow): QuoteResponseRow {
  return {
    id: row.id,
    quoteRequestId: row.quote_request_id,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    offeredModelName: row.offered_model_name,
    offeredChemistry: row.offered_chemistry,
    offeredCapacityAh: row.offered_capacity_ah,
    offeredVoltage: row.offered_voltage,
    unitPriceAmount: row.unit_price_amount,
    unitPriceCurrency: row.unit_price_currency,
    totalPriceAmount: row.total_price_amount,
    quantityOffered: row.quantity_offered,
    leadTimeDays: row.lead_time_days,
    shippingCostAmount: row.shipping_cost_amount,
    shippingCostCurrency: row.shipping_cost_currency,
    shippingMethod: row.shipping_method,
    incoterm: row.incoterm,
    originCountry: row.origin_country,
    warrantyYears: row.warranty_years,
    warrantyTerms: row.warranty_terms,
    paymentTerms: row.payment_terms,
    validUntil: row.valid_until,
    conditionsText: row.conditions_text,
    meetsSpec: row.meets_spec === null ? null : row.meets_spec === 1,
    complianceNotes: row.compliance_notes,
    batterySnapshotJson: row.battery_snapshot_json,
    status: row.status,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
  };
}

function buildPagination(
  page: number,
  limit: number,
  total: number,
): Pagination {
  return {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  };
}

// Statuses that are eligible for lazy expiry
const EXPIRABLE_STATUSES: QuoteStatus[] = [
  "draft",
  "submitted",
  "sent",
  "responses_received",
];

/** One RFQ row the scope can see (`read`) or change (`write`). */
async function findScopedRfq(
  db: D1Database,
  quoteId: string,
  who: ProjectScopeInput,
  mode: "read" | "write",
): Promise<QuoteRequestDbRow | null> {
  const scope = orgScope("qr", who, mode);
  const row = await db
    .prepare(`SELECT qr.* FROM quote_requests qr WHERE qr.id = ? AND ${scope.orgSql}`)
    .bind(quoteId, ...scope.orgParams)
    .first<QuoteRequestDbRow>();
  return row ?? null;
}

// --- Query functions ---

/** A published dc_systems row resolved by the server; never built from client input. */
export interface StandardSystemRef {
  id: number;
  version: number;
}

/**
 * Create a new draft quote request visible to the scope.
 * `org_id` = the acting org (null → the 0093 trigger assigns the project or personal org).
 * The standard-system pair comes only from `standardSystem`, never from `data` (EBATT-679).
 */
export async function createQuoteRequest(
  db: D1Database,
  who: ProjectScopeInput,
  data: CreateQuoteRequest,
  standardSystem: StandardSystemRef | null = null,
): Promise<QuoteRequestRow> {
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO quote_requests (
        id, user_id, title, source_type, source_data_json,
        chemistry, system_voltage, min_capacity_ah, quantity,
        cells_per_string, application_type, delivery_region,
        delivery_country, delivery_city, required_by_date,
        urgency, requirements_text, design_constraints_json,
        project_id, org_id, standard_system_id, standard_system_version, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
    )
    .bind(
      id,
      toProjectScope(who).userId,
      data.title,
      data.sourceType,
      data.sourceDataJson ?? null,
      data.chemistry ?? null,
      data.systemVoltage ?? null,
      data.minCapacityAh ?? null,
      data.quantity,
      data.cellsPerString ?? null,
      data.applicationType ?? null,
      data.deliveryRegion ?? null,
      data.deliveryCountry ?? null,
      data.deliveryCity ?? null,
      data.requiredByDate ?? null,
      data.urgency,
      data.requirementsText ?? null,
      data.designConstraintsJson ?? null,
      data.projectId ?? null,
      orgIdForInsert(who),
      standardSystem?.id ?? null,
      standardSystem?.version ?? null,
    )
    .run();

  const row = await db
    .prepare(`SELECT * FROM quote_requests WHERE id = ?`)
    .bind(id)
    .first<QuoteRequestDbRow>();

  if (!row) {
    throw new Error("Failed to retrieve created quote request");
  }

  return mapQuoteRequestRow(row);
}

/**
 * List quote requests visible to the scope, with pagination and optional status filter.
 */
export async function getQuoteRequests(
  db: D1Database,
  who: ProjectScopeInput,
  query: QuoteListQuery,
): Promise<{ quotes: QuoteListRow[]; pagination: Pagination }> {
  // EBATT-334 Sprint 4 (R1): the data query LEFT JOINs project_contexts, which
  // has its OWN user_id/created_at columns (migrations/0027) — so every column
  // in the shared whereClause MUST be qualified `qr.*` (else SQLite raises
  // "ambiguous column"). The count query aliases `quote_requests qr` too (no
  // join needed) so it can reuse the same qualified whereClause.
  const read = orgScope("qr", who);
  const conditions: string[] = [read.orgSql];
  const params: unknown[] = [...read.orgParams];

  if (query.status) {
    conditions.push("qr.status = ?");
    params.push(query.status);
  }

  if (query.projectId) {
    conditions.push("qr.project_id = ?");
    params.push(query.projectId);
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;
  const offset = (query.page - 1) * query.limit;

  const countResult = await db
    .prepare(`SELECT COUNT(*) as count FROM quote_requests qr ${whereClause}`)
    .bind(...params)
    .first<CountRow>();

  const total = countResult?.count ?? 0;

  const dataResult = await db
    .prepare(
      `SELECT qr.*, pc.project_code AS project_name
         FROM quote_requests qr
         LEFT JOIN project_contexts pc ON pc.id = qr.project_id
        ${whereClause}
        ORDER BY qr.created_at DESC
        LIMIT ? OFFSET ?`,
    )
    .bind(...params, query.limit, offset)
    .all<QuoteRequestDbRow & { project_name: string | null }>();

  const quotes: QuoteListRow[] = (dataResult.results ?? []).map((row) => ({
    ...mapQuoteRequestRow(row),
    projectName: row.project_name ?? null,
  }));

  return {
    quotes,
    pagination: buildPagination(query.page, query.limit, total),
  };
}

/**
 * Get a single quote request by ID, visible to the scope.
 * Implements lazy expiry: if expires_at has passed, mark as expired.
 */
export async function getQuoteRequestById(
  db: D1Database,
  quoteId: string,
  who: ProjectScopeInput,
): Promise<QuoteRequestRow | null> {
  const row = await findScopedRfq(db, quoteId, who, "read");

  if (!row) return null;

  // Lazy expiry: if expires_at has passed and status is expirable, mark expired
  if (
    row.expires_at !== null &&
    row.expires_at < Math.floor(Date.now() / 1000) &&
    EXPIRABLE_STATUSES.includes(row.status as QuoteStatus)
  ) {
    await db
      .prepare(
        `UPDATE quote_requests SET status = 'expired', updated_at = unixepoch()
         WHERE id = ? AND status NOT IN ('expired', 'cancelled', 'completed')`,
      )
      .bind(quoteId)
      .run();

    row.status = "expired";
    row.updated_at = Math.floor(Date.now() / 1000);
  }

  return mapQuoteRequestRow(row);
}

/** The dynamic SET clause for a draft update, built from the provided fields. */
function buildDraftSet(data: UpdateQuoteRequest): {
  setClauses: string[];
  setParams: unknown[];
} {
  const setClauses: string[] = [];
  const setParams: unknown[] = [];

  const fieldMap: Record<string, string> = {
    title: "title",
    chemistry: "chemistry",
    systemVoltage: "system_voltage",
    minCapacityAh: "min_capacity_ah",
    quantity: "quantity",
    cellsPerString: "cells_per_string",
    applicationType: "application_type",
    deliveryRegion: "delivery_region",
    deliveryCountry: "delivery_country",
    deliveryCity: "delivery_city",
    requiredByDate: "required_by_date",
    urgency: "urgency",
    requirementsText: "requirements_text",
    designConstraintsJson: "design_constraints_json",
    projectId: "project_id",
  };

  for (const [jsKey, dbCol] of Object.entries(fieldMap)) {
    if (jsKey in data && data[jsKey as keyof UpdateQuoteRequest] !== undefined) {
      setClauses.push(`${dbCol} = ?`);
      setParams.push(data[jsKey as keyof UpdateQuoteRequest] ?? null);
    }
  }

  // A11: re-pointing to a project moves the RFQ into that project's org (the 0093 A1 rule).
  // The caller has already passed verifyProjectContextOwnership; a NULL project org keeps the row's org.
  if (typeof data.projectId === "string") {
    setClauses.push(
      "org_id = COALESCE((SELECT pc.org_id FROM project_contexts pc WHERE pc.id = ?), org_id)",
    );
    setParams.push(data.projectId);
  }

  return { setClauses, setParams };
}

/**
 * Update a draft quote request visible to the scope. A viewer gets `not_found`.
 * A `projectId` must already be verified by the caller (A11). Setting it also sets
 * `org_id` to that project's org (a NULL project org keeps the row's org).
 * Returns { error: 'not_draft' } if status is not draft.
 */
export async function updateQuoteRequest(
  db: D1Database,
  quoteId: string,
  who: ProjectScopeInput,
  data: UpdateQuoteRequest,
): Promise<
  | { quote: QuoteRequestRow; error: null }
  | { quote: null; error: "not_found" | "not_draft" }
> {
  // Check current status; a read-only member cannot even see it here.
  const existing = await findScopedRfq(db, quoteId, who, "write");

  if (!existing) {
    return { quote: null, error: "not_found" };
  }

  if (existing.status !== "draft") {
    return { quote: null, error: "not_draft" };
  }

  const { setClauses, setParams } = buildDraftSet(data);

  if (setClauses.length === 0) {
    // No fields to update — return current row
    const row = await findScopedRfq(db, quoteId, who, "read");

    if (!row) {
      return { quote: null, error: "not_found" };
    }
    return { quote: mapQuoteRequestRow(row), error: null };
  }

  setClauses.push("updated_at = unixepoch()");
  const write = orgScope("quote_requests", who, "write");

  await db
    .prepare(
      `UPDATE quote_requests SET ${setClauses.join(", ")} WHERE id = ? AND ${write.orgSql}`,
    )
    .bind(...setParams, quoteId, ...write.orgParams)
    .run();

  const updated = await findScopedRfq(db, quoteId, who, "read");

  if (!updated) {
    return { quote: null, error: "not_found" };
  }
  return { quote: mapQuoteRequestRow(updated), error: null };
}

// --- Submit result interface ---

export interface SubmitQuoteResult {
  quote: QuoteRequestRow;
  matchResults: MatchManufacturersOutput;
  /** Matched manufacturers at the DB layer; the API's `manufacturersNotified` is computed by the
   *  route from successful sends (EBATT-798 A1). */
  manufacturersMatched: number;
  /** 1 on an invitation-routed path (site owner or selected publisher) or when a derived design added
   *  a `derived_from_publisher` invitation, 0 on the plain platform path. */
  invitationsCreated: number;
  /** The rule that produced this outcome. */
  routingMode: RfqRoutingMode;
  /** The client-facing block (A1): mode, invitee, reason, and the site owner's or publisher's name. */
  routing: RfqRoutingBlock;
}

/** The attribution the submit route resolved before calling submitQuoteRequest (MT-P1A-S2). */
export interface SubmitRfqAttribution {
  /** ActorContext.org.id at submit; null when the caller holds no membership. */
  orgId: string | null;
  /** loadSiteOwnerFacts + resolveRfqRouting + describeRfqRouting in the route. */
  routing: RfqRoutingBlock;
}

/**
 * Submit a draft quote request: run manufacturer matching, create junction
 * entries, and update status to "submitted".
 *
 * Returns error string if quote is not visible to the scope (a viewer cannot submit), or not in
 * draft status.
 *
 * @param _r2 Unused since EBATT-672 (the RFQ document is filed from the browser); kept so
 * positional callers keep tenantId and attribution in place.
 */
export async function submitQuoteRequest(
  db: D1Database,
  quoteId: string,
  who: ProjectScopeInput,
  _r2?: R2Bucket,
  tenantId?: string,
  attribution?: SubmitRfqAttribution,
): Promise<
  | { result: SubmitQuoteResult; error: null }
  | { result: null; error: "not_found" | "not_draft" | "already_submitted" }
> {
  const row = await findScopedRfq(db, quoteId, who, "write");

  if (!row) {
    return { result: null, error: "not_found" };
  }

  if (row.status === "submitted" || row.status === "sent") {
    return { result: null, error: "already_submitted" };
  }

  if (row.status !== "draft") {
    return { result: null, error: "not_draft" };
  }

  // EBATT-679: the route passes the site block; a dcsc_configurator RFQ naming a non-custodian
  // standard system is upgraded to its publisher here, from the stored columns (site owner wins).
  // EBATT-684: an equipment_rack RFQ started from that system is a *derived* design — it keeps
  // platform matching and adds one derived_from_publisher invitation in the platform branch below.
  const ref = toStoredStandardSystemRef(
    row.standard_system_id ?? null,
    row.standard_system_version ?? null,
    row.created_at,
  );
  const relation = standardSystemRelation(row.source_type);
  const siteBlock = attribution?.routing ?? PLATFORM_ROUTING_BLOCK;
  const routing = await applyPublisherRouting(db, siteBlock, relation === "selected" ? ref : null);
  const derived: DerivedPublisherInvitation | null =
    relation === "derived" && !isInvitationRouted(routing)
      ? await loadDerivedPublisherInvitation(db, routing, ref)
      : null;
  const invitation = isInvitationRouted(routing) ? routing : null;
  const invitationRouted = invitation !== null;

  // Same builder as the match preview (EBATT-646): a submitted RFQ writes RFQ
  // rows only for vendors in its vendor-type scope (closes EBATT-325 R2). Skipped
  // entirely on an invitation-routed path (site owner or selected publisher): the
  // vendor list is not read at all.
  const criteria = buildMatchCriteriaFromQuote(mapQuoteRequestRow(row));
  const matchResults: MatchManufacturersOutput = invitationRouted
    ? {
        matches: [],
        totalCandidates: 0, // not evaluated; filtersSummary says so
        filtersSummary:
          routing.mode === "owner_only"
            ? "Site-owner routing: platform-wide matching was not run"
            : publisherRoutingSummary(routing.publisherName),
      }
    : await matchManufacturersForQuote(db, criteria);

  const nowUnix = Math.floor(Date.now() / 1000);
  // Set expires_at to 30 days from now
  const expiresAt = nowUnix + 30 * 24 * 60 * 60;

  // COALESCE keeps a value written by an earlier path; a legacy caller without attribution
  // leaves both columns untouched.
  // EBATT-866: the public identity is snapshotted in the same UPDATE as the status flip, so the
  // record cannot change later. The scalar subqueries read only the name/company columns: never the
  // email, never the personal organisation. A trimmed value containing '@' is stored as NULL
  // (operator amendment 3); instr(NULL, '@') is NULL and a NULL CASE WHEN takes the ELSE.
  const updateStmt = db
    .prepare(
      `UPDATE quote_requests
          SET status = 'submitted', sent_at = ?, expires_at = ?,
              org_id = COALESCE(?, org_id), site_id = COALESCE(?, site_id),
              buyer_name = (
                SELECT CASE
                  WHEN instr(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '@') > 0
                    THEN NULL
                  ELSE NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), '')
                END
                FROM users u WHERE u.id = quote_requests.user_id
              ),
              buyer_company = (
                SELECT CASE
                  WHEN instr(TRIM(COALESCE(u.company_name, '')), '@') > 0 THEN NULL
                  ELSE NULLIF(TRIM(u.company_name), '')
                END
                FROM users u WHERE u.id = quote_requests.user_id
              ),
              updated_at = unixepoch()
        WHERE id = ?`,
    )
    .bind(nowUnix, expiresAt, attribution?.orgId ?? null, tenantId ?? null, quoteId);

  if (invitation !== null) {
    // One implicit transaction: the invitation and the status flip land together. The
    // UNIQUE (rfq_id, invitee_org_id) constraint is the backstop (site-routing test 6).
    await db.batch([
      db
        .prepare(
          `INSERT INTO rfq_invitations
             (id, rfq_id, invitee_org_id, role, reason, status, sla_deadline)
           VALUES (?, ?, ?, 'prime', ?, 'pending', ?)`,
        )
        .bind(crypto.randomUUID(), quoteId, invitation.inviteeOrgId, invitation.reason, expiresAt),
      updateStmt,
    ]);
  } else {
    // Create junction entries for each matched manufacturer
    for (const match of matchResults.matches) {
      await db
        .prepare(
          `INSERT INTO quote_request_manufacturers
           (quote_request_id, manufacturer_id, sent_at, status)
           VALUES (?, ?, ?, 'pending')`,
        )
        .bind(quoteId, match.manufacturerId, nowUnix)
        .run();
    }
    if (derived !== null) {
      // EBATT-684 (ADR-055 decision 3): one invitation to the origin system's publisher beside the
      // buyer's platform matches; the status flip lands in the same batch.
      await db.batch([
        db
          .prepare(
            `INSERT INTO rfq_invitations
               (id, rfq_id, invitee_org_id, role, reason, status, sla_deadline)
             VALUES (?, ?, ?, 'prime', ?, 'pending', ?)`,
          )
          .bind(crypto.randomUUID(), quoteId, derived.inviteeOrgId, derived.reason, expiresAt),
        updateStmt,
      ]);
    } else {
      await updateStmt.run();
    }
  }

  const updated = await db
    .prepare(`SELECT * FROM quote_requests WHERE id = ?`)
    .bind(quoteId)
    .first<QuoteRequestDbRow>();

  if (!updated) {
    return { result: null, error: "not_found" };
  }

  // EBATT-327 S3a / EBATT-545: advance the linked project's stage high-water mark
  // to 7 (Vendor quotation). No stage status is written — `statuses` is ignored
  // since PRD D5; stage 7 'complete' is derived on read from sent_at. Best-effort
  // — an emit failure must NOT fail the submit (the status flip already ran).
  // Gated on project_id only. The QUOTE_RFQ document is filed by the browser
  // after the 200 (EBATT-672).
  if (updated.project_id) {
    try {
      await applyStageProgress(db, updated.project_id, toProjectScope(who).userId, {
        targetStage: 7,
        statuses: { 7: "complete" },
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "quote_submit_stage_emit_failed",
          quoteId: updated.id,
          projectId: updated.project_id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  return {
    result: {
      quote: mapQuoteRequestRow(updated),
      matchResults,
      manufacturersMatched: matchResults.matches.length,
      invitationsCreated: invitationRouted || derived !== null ? 1 : 0,
      routingMode: routing.mode,
      routing:
        derived !== null ? { ...routing, derivedPublisherName: derived.publisherName } : routing,
    },
    error: null,
  };
}

/**
 * Get quote responses for a quote request, joined with manufacturer name.
 */
export async function getQuoteResponsesByQuoteId(
  db: D1Database,
  quoteId: string,
): Promise<QuoteResponseRow[]> {
  const result = await db
    .prepare(
      `SELECT qr.id, qr.quote_request_id, qr.manufacturer_id,
              m.name as manufacturer_name,
              qr.offered_model_name, qr.offered_chemistry,
              qr.offered_capacity_ah, qr.offered_voltage,
              qr.unit_price_amount, qr.unit_price_currency,
              qr.total_price_amount, qr.quantity_offered,
              qr.lead_time_days, qr.shipping_cost_amount,
              qr.shipping_cost_currency, qr.shipping_method,
              qr.incoterm, qr.origin_country,
              qr.warranty_years, qr.warranty_terms,
              qr.payment_terms, qr.valid_until,
              qr.conditions_text, qr.meets_spec,
              qr.compliance_notes, qr.battery_snapshot_json,
              qr.status, qr.submitted_at, qr.created_at
       FROM quote_responses qr
       JOIN manufacturers m ON qr.manufacturer_id = m.id
       WHERE qr.quote_request_id = ?
       ORDER BY qr.created_at DESC`,
    )
    .bind(quoteId)
    .all<QuoteResponseDbRow>();

  return (result.results ?? []).map(mapQuoteResponseRow);
}

/**
 * EBATT-213: List quote_requests attached to a given project_id, visible to
 * the scope. Orphan quotes (project_id IS NULL) are never returned.
 * Used by /projects/[id] server prefetch to power <QuotesCard/>.
 */
export async function getQuotesByProject(
  db: D1Database,
  projectId: string,
  who: ProjectScopeInput,
): Promise<ProjectQuoteSummary[]> {
  const read = orgScope("qr", who);
  const result = await db
    .prepare(
      `SELECT qr.id, qr.title, qr.chemistry, qr.system_voltage, qr.min_capacity_ah,
              qr.status, qr.response_count, qr.created_at
       FROM quote_requests qr
       WHERE qr.project_id = ? AND ${read.orgSql}
       ORDER BY qr.created_at DESC`,
    )
    .bind(projectId, ...read.orgParams)
    .all<{
      id: string;
      title: string;
      chemistry: string | null;
      system_voltage: number | null;
      min_capacity_ah: number | null;
      status: string;
      response_count: number;
      created_at: number;
    }>();

  return (result.results ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    chemistry: row.chemistry,
    systemVoltage: row.system_voltage,
    minCapacityAh: row.min_capacity_ah,
    status: row.status,
    responseCount: row.response_count,
    createdAt: row.created_at,
  }));
}
