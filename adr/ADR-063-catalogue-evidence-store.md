# ADR-063 — Catalogue Evidence Store on `product_documents`

> **TL;DR** A review's evidence document is a `product_documents` row marked
> `source_table = 'catalogue_evidence'` and owned by the operator organisation, with its bytes in the
> existing `DATASHEET_STORAGE` bucket under `objects/{sha256}`. Authorisation follows the evidence
> row, never the content-addressed key, because an evidence row and an Atlas-mirrored battery
> document may share one object. There is no new table, no migration and no update or delete path.

| Field                   | Value |
| ----------------------- | ----- |
| **Status**              | Accepted |
| **Date**                | 2026-11-15 |
| **Domain**              | Architecture / Catalogue trust |
| **Decision-makers**     | OD-36, DV-2, DV-4, DV-6, DV-17 |
| **Companion documents** | [EBATT-714 spec](../docs/agent-comms/EBATT-714/SPEC.md), [ADR-062](ADR-062-catalogue-review-records-and-reviewer-action.md), [06 OD-36](../docs/multi-tenancy/06-OWNER-DECISIONS.md) |

## Context

OD-36's data-verification programme needs the document a review cites to be stored, not hand-typed.
EBATT-711 (ADR-062) made one recorded operator action the only way `review_status` rises, and its
action already copies a document's title, issued date, source URL and hash into the append-only
review record through `COALESCE(d.title, …)` (`src/lib/catalogue-review/review-write.ts:89`). What
did not exist was a place to put that document: `product_documents` (migration `0097`) was written
only by the battery-documents mirror and served by no route.

The spec this record accompanies must add an operator-only evidence store, a review queue and one
console page without adding a migration, and the programme requires that no code path in it verifies
a production row. The forced choice is where an evidence document lives, and what authorises reading
one.

## Decisions

1. **Reuse `product_documents`; add no table and no column.** An evidence row is written with
   `id = pdoc_ev_<uuid>`, `source_table = 'catalogue_evidence'`, `source_id = id`,
   `owner_org_id = 'org_ebatt'`, `visibility = 'org_private'`, and NULL `product_id` / `brand_id`: a
   document may cover rows of several products and brands, and it attaches to rows only through
   review records. `document_type` uses the five-value TypeScript vocabulary (no CHECK constraint).
2. **Authorisation follows the row, never the key.** Bytes live at `objects/{sha256}` and
   `uploadAndFinalize` skips the PUT when that key exists (`src/lib/doc-register/storage.ts:97-103`),
   so two uploads of the same bytes make two rows and one object — and an Atlas-mirrored battery
   document with the same bytes shares it. Every read is scoped by
   `source_table = 'catalogue_evidence' AND owner_org_id = 'org_ebatt' AND visibility = 'org_private'`;
   a `product_documents` id of a battery-mirror row returns 404 from the evidence file route, even
   though its object is the same.
3. **An upload's `source_url` is the operator file route**, `/api/v1/admin/catalogue/evidence/{id}`
   (`evidenceFilePath`); a mirrored document keeps its https origin. The console renders both as
   links and never offers an https-URL mirror control: the mirror stays an API capability (spec
   amendment A3(a)).
4. **The store is metadata-only and immutable.** No route updates or deletes an evidence row. A cited
   row cannot be deleted (`catalogue_reviews.evidence_document_id REFERENCES product_documents(id)`,
   migration `0102`) and this spec adds no delete for an uncited one.
5. **Who stored a document is a log line, not a column.** The route writes one structured
   `catalogue_evidence_stored` line naming the user id, document id and SHA-256 (the
   `invitation-send.ts` precedent). An uploader column would need a migration this item must not add.
6. **Validation is server-side and content-based.** Uploads must begin `%PDF-` and be 1 byte to
   `MAX_UPLOAD_BYTES` (50 MiB); the multipart `content-length` is checked before `formData()` is
   read; mirrored bytes must also begin `%PDF-` (spec amendment A7). A non-PDF, empty or oversized
   body writes nothing to R2 or D1.
7. **The console never decides a status.** Every status change is still ADR-062's action. The console
   posts, per ticked row, the attested values it displayed when the row was ticked (snapshots, not a
   re-read) plus `evidence.documentId`; a 409 keeps the selection, and a recorded review re-reads the
   queue and counts from the database.
8. **The queue and console are generic.** They iterate `REVIEWABLE_TABLES` and the descriptors, so
   batteries (MT_DV_S6) and dc_systems (MT_DV_S9) appear without an edit here; `manufacturers` is
   joined for the brand name only where the descriptor declares an INTEGER `manufacturer_id`.
9. **Operator-only, session-only.** Each route and the page take
   `authenticateRequest` → `requirePlatformRole(…, "admin")` → `authMethod === "session"`; API keys
   are refused, a non-operator admin gets 404 from the page and 403 from the routes.

## Alternatives rejected

- **A dedicated `catalogue_evidence` table.** It would duplicate thirteen columns `product_documents`
  already has and need a migration, which this programme item forbids; it would also detach evidence
  from the one table the review action already reads.
- **Authorising a read by the R2 key or hash.** Two rows may share one object, so a key proves the
  bytes exist, not that the caller's row is an evidence row; an operator could then open an
  Atlas-mirrored battery document by its document id. Row scoping is the only check that
  distinguishes them.
- **Storing the upload's external URL.** An uploaded file has no origin; inventing one would make the
  review record's `evidence_source_url` a lie.
- **A delete path for uncited evidence.** It is a policy this spec does not own (what happens to a
  stored document nobody cited, and who may remove it). Recorded as a known gap instead.
- **Letting the console raise a status on its own.** It would duplicate ADR-062's writer and reopen
  the unrecorded-status hole that record exists to close.

## Consequences

**Positive:** evidence is stored once, content-addressed and deduplicated against every other
document in the same bucket; a review record can be reproduced from its stored document; the read
rule is one predicate repeated in every statement, and a route test asserts the store is never called
on each refusal; no migration or binding was needed.

**Negative:** the store cannot remove or correct a document (no update, no delete); an uncited
evidence row accumulates if a reviewer stores a document and never cites it; an uploaded document's
`source_url` is a route path, not https, so a record copied from it carries a non-https source (the
action's schema only requires https for a hand-typed URL); the evidence list is the newest 50 rows,
so an older document falls off the console's select.

**Neutral:** who stored a document is only in logs; the console is client-rendered, so this spec's
evidence is a local Workers preview and a browser check, not a production exercise.

## Limits and residual risks

- The evidence file route answers 404 for a `product_documents` id that is not an operator evidence
  row; an id enumeration attempt therefore reveals nothing about battery-mirror documents.
- A mirrored document's media type comes from the mirror's allowlist; an `application/octet-stream`
  PDF that passes the `%PDF-` byte check (A7) is served as a download, not inline.
- The mirror's recorded SSRF residual (DNS rebinding, `src/lib/atlas/document-mirror.ts:34-36`) now
  applies to admin-level operator staff rather than `super_admin` only (DV-17), and the 422 message is
  the mirror's own error text, served to operator staff only.
- The store is not a records-management system: no retention, no versioning of a stored document, and
  no audit of who read it (`console.info` on write only).
- The review queue reads attested values through `attestedValues` in `history.ts`; a table whose
  attested values are not all columns of its own row (MT_DV_S6's batteries) must extend that function,
  or the action answers 409 for it.

## References

- [EBATT-714 spec](../docs/agent-comms/EBATT-714/SPEC.md) §2.3, §2.4, §4.1–§4.3, §8.A, §9, Known
  gaps and amendments A3(a), A5, A7, A12
- [ADR-062](ADR-062-catalogue-review-records-and-reviewer-action.md) — the review record and its
  single verified writer
- Migration `0097_product-registry.sql`; `migrations/0102_catalogue-reviews.sql`
- `src/lib/products/evidence-store.ts`, `src/app/api/v1/admin/catalogue/evidence/`,
  `src/app/admin-catalogue-review/`, probe `scripts/verify-review-console.ts` (+ leg 2850)
