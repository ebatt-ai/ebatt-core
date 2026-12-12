// src/lib/atlas/client.ts — Zod schemas realigned to the Atlas /query wire (EBATT-240)
import { z } from "zod";

// Atlas-wire provenance class (atlas/schemas/citation.py SourceClass) — NOT the eBatt-D1 enum.
export const SourceClass = z.enum([
  "manufacturer-direct", "certifier-issuer", "third-party-test",
  "field-incident", "user-supplied-evidence", "news-trade-press",
]);
export type SourceClass = z.infer<typeof SourceClass>;

// Atlas-wire content type is a MIME type (atlas/schemas/citation.py ContentType).
export const ContentType = z.enum([
  "text/html", "application/pdf", "text/plain", "image/jpeg", "image/png",
]);
export type ContentType = z.infer<typeof ContentType>;

export const Region = z.enum([
  "north-america", "europe", "asia-pacific", "latin-america", "middle-east-africa", "global",
]);
export type Region = z.infer<typeof Region>;

export const Citation = z.object({
  citationId: z.string().length(64),
  sourceUrl: z.string().url(),
  sourceClass: SourceClass,
  contentType: ContentType,
  retrievedAt: z.string(),
  issuerVerified: z.boolean(),
  pageOrSection: z.string().nullish(),
  region: Region.nullish(),
});
export type Citation = z.infer<typeof Citation>;

export const ComponentName = z.enum([
  "reference_projects", "compliance_certificates", "manufacturer_tier",
  "field_failure_record", "data_freshness", "verified_user_evidence",
]);
export type ComponentName = z.infer<typeof ComponentName>;

export const ConfidenceComponent = z.object({
  name: ComponentName,
  weight: z.number().min(0).max(1),
  value: z.number().min(0).max(100),
  rationale: z.string(),
  contributingCitations: z.array(Citation).default([]),
});
export type ConfidenceComponent = z.infer<typeof ConfidenceComponent>;

export const ConfidenceScore = z.object({
  composite: z.number().min(0).max(100),
  components: z.array(ConfidenceComponent).length(6),
  decayAppliedDays: z.number().int().min(0),
});
export type ConfidenceScore = z.infer<typeof ConfidenceScore>;

export const RefusalReason = z.object({
  code: z.enum([
    "out-of-domain", "insufficient_grounding", "no_independent_source",
    "expired_cert", "scope_creep", "other",
  ]),
  missing: z.array(z.string()).default([]),
  suggestion: z.string().nullish(),
});
export type RefusalReason = z.infer<typeof RefusalReason>;

// Non-refused answers must carry >=1 citation (AI-SPEC §4b invariant).
export const Answer = z.object({
  refused: z.boolean(),
  text: z.string().nullish(),
  citations: z.array(Citation).default([]),
  refusal: RefusalReason.nullish(),
  applicationContextAcknowledged: z.boolean().default(false),
  confidenceScore: ConfidenceScore.nullish(),
}).refine((a) => a.refused === true || a.citations.length > 0, {
  message: "Non-refused answer must include at least one citation",
});
export type Answer = z.infer<typeof Answer>;

export class AtlasUnavailableError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "AtlasUnavailableError";
  }
}

export class AtlasClient {
  constructor(private readonly baseUrl: string | undefined = process.env.ATLAS_API_BASE_URL) {}

  async query(question: string): Promise<Answer> {
    const res = await this.fetchOrThrow(`${this.base()}/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
    });
    return Answer.parse(await res.json());
  }

  async health(): Promise<{ status: string }> {
    const res = await this.fetchOrThrow(`${this.base()}/health`);
    return res.json() as Promise<{ status: string }>;
  }

  private base(): string {
    if (!this.baseUrl) throw new AtlasUnavailableError("ATLAS_API_BASE_URL is not set");
    return this.baseUrl;
  }

  private async fetchOrThrow(url: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try { res = await fetch(url, init); }
    catch (cause) { throw new AtlasUnavailableError(`Atlas fetch failed: ${url}`, cause); }
    if (!res.ok) throw new AtlasUnavailableError(`Atlas ${url} returned ${res.status}`);
    return res;
  }
}
