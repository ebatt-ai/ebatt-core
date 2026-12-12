# ADR-079: Store per-page document text at upload and check extracted values against it

- **Status:** Accepted
- **Date:** 2026-12-08
- **Spec:** EBATT-925 — Page text at upload, the scan flag, and the quote location on the Confirm card

## Context

ADR-0016 (amending ADR-0011) says no requirement value enters the record without a server-checked
quote on the stated page, a stored user answer, or a named default the user accepted. The present
two-pass extraction reports values with no page and no quote — its schema is flat
(`src/lib/project-documents/extraction-schemas.ts`) — so before this decision the server could not
answer "do these words appear on this page?" for a value the reader had reported. OD-56.11 requires
a value read from a scan to be marked unverified and confirmed by the user, which needs the same
machine-checkable surface. Design §3.3 steps 0 and 2 specify intake that counts pages, extracts
per-page text and flags pages that yield none, then a normalised search of the stored text for each
reported value.

No smaller representation answers the question after the request ends: a hash proves the document
has not changed, and a stored quote proves only that one quote was true once. The check must be able
to test an arbitrary quote against an arbitrary stored page later, including from wave 2's
requirements-evidence write path (W2-1), so the page text itself is the record. The text is the
user's own uploaded document; it is not sent to a model or a third party and carries no secret.

Whether `unpdf` (pdf.js) extracts per-page text inside the Cloudflare Workers runtime was unverified
at authoring — #1834 records that the runtime forbids runtime WebAssembly compilation — so the spec
made its first sprint a preview probe with an owner stop. The probe passed: the key-less preview
extracted all eight pages of the T1 fixture, and leg RA-4980 passes locally and in CI.

## Decision

We will persist a per-page text copy of every uploaded PDF, and we will not introduce a model into
intake or location.

1. **Table.** `project_document_page_texts` (migration `0128`) is one row per page, keyed
   `(upload_id, page)`. It carries `tenant_id` and `org_id` per ADR-049 (`org_id` copied from the
   upload row's trigger-maintained value, never inferred), `text` (line breaks kept), `has_text_layer`
   (1 when the page yielded non-whitespace text) and `char_count`. It is additive, `STRICT`, with no
   `CHECK` (the 0081 house rule), no backfill and no seed.
2. **Write path.** Rows are written only by `runPageTextIntake` during upload, PDFs only, before the
   existing extraction kickoff. Intake runs with or without an Anthropic key. A failure is logged
   (`page_text_intake_error`) and swallowed: it never turns a successful upload into a 500.
3. **Access rule.** Reads are the upload owner's, exactly as `[id]/status`:
   `authenticateRequest` then `getUploadById(db, id, userId)`; another user's id and an unknown id
   are one 404. `getPageTexts` is deliberately not user-scoped — every caller authorises the upload
   first, and the store's docblock says so. The only callers are the pages route, the evidence route
   and `interpretProjectDocument`.
4. **Evidence vocabulary.** A value is `verified` only after a real normalised string match on a
   stored page, carrying `page`, `line` and the reconstructed line (capped at 200 characters as
   `quote`). Otherwise it is `not_found` (pages exist and have text, the value is not in them),
   `scanned` (no page has a text layer), or `not_checked` (no stored pages, or the value is an array
   or boolean). The Confirm card renders four pinned wordings and never presents a fallback as a
   match; an absent evidence map (merged multi-document path, or a read failure) renders no line.
5. **Location.** `quote-locator.ts` normalises NFKC (which folds ligatures), de-hyphenates across a
   line break, collapses whitespace and lowercases. Numbers are matched with a unit-variant
   alternation and digit-boundary guards; strings match on word boundaries. The locator takes the
   first match across pages. It can say "these words are on page N", not "the reader read this from
   page N".
6. **Check surface.** `POST /api/v1/project-documents/{id}/evidence` is read-only. It answers 2xx
   `{ quote_verified: true }` when the quote is on the stated stored page, and 422 with
   `details.reason` `page_not_found`, `no_text_layer` or `quote_not_found` otherwise. The body is
   Zod-bounded (page 1..10000, trimmed quote 1..2000 characters). W2-1 reuses `checkQuoteOnPage` on
   its write path.
7. **Retention.** The page rows are a child of `project_document_uploads`. Account deletion deletes
   them in the same step as, and before, the upload rows; the table is registered in
   `DELETE_ACTIONS`, the delete count, the scrub count and the census test. A kept project keeps its
   derived text with the upload, exactly as `doc_extractions` is handled.

## Consequences

Positive: a Confirm-card value can show the page and the line it was found on, or an honest reason it
could not be checked; a quote can be checked server-side before it is trusted; a wholly scanned
document is detected and asks for confirmation; account deletion and the census cover the new data;
and no model participates, so the check is deterministic and costs nothing per upload.

Negative, stated so later work does not overclaim:

- **Extraction accuracy is unchanged.** A wrong value whose digits appear somewhere on a page still
  locates. The quote proves the words exist, not that the reader read them from there.
- **A mixed document reports `not_found`, not `scanned`.** Without a page from the reader, a value
  cannot be attributed to one scanned page. Per-page scan bands are W2-5 (`scan-agreed`,
  `scan-single`), not this ADR.
- **Only scalar display values are searched.** Arrays (`complianceStandards`,
  `acceptableChemistries`) and booleans (`temperatureCompensation`) are `not_checked`.
- **First match, not the reader's page.** The locator may attribute a value to an earlier page than
  the one the reader actually used. The card wording is chosen to be true under that limit.
- **One page's text per row increases D1 storage** for every PDF upload, up to 20 MB documents; no
  per-page byte bound exists in wave 1.
- **The unscoped reader is a discipline, not a guard.** `getPageTexts` is safe only because every
  caller authorises first; a future caller that skips that step would read another user's document
  text.
- **The merged multi-document path deliberately attaches no evidence.** Its values may come from
  several uploads, and one upload's page list would misattribute them; W2-1's evidence table is the
  correct home.

Deferred: the reader reporting a page (W2-3), the requirements-evidence table (W2-1), per-page scan
bands (W2-5), duty-cycle extraction from the same stored text (W2-6), and the owner's model
transcription fallback — not needed because the Workers probe passed.

## Alternatives Considered

- **Extract page text from R2 on every read.** Rejected: it runs pdf.js per request against the
  latency targets (`<50 ms` evidence check, `<100 ms` pages read), and it cannot answer a check for
  a document whose original object is gone while the upload row still exists.
- **Store only a hash or the quotes already checked.** Rejected: neither answers "is this arbitrary
  quote on page N" later, which is the ADR-0016 requirement and W2-1's write-path check.
- **Model page-by-page transcription.** The design's fallback if the runtime probe failed. Rejected
  here because `unpdf` works on workerd: a model would cost per upload, introduce nondeterminism and
  make the text itself unverified — the opposite of the accuracy rule.
- **User-scoped `getPageTexts`.** Rejected: the access rule already lives in `getUploadById`, and a
  second scope in the store would duplicate it and still miss the org/tenant distinction the routes
  do not use.
- **Adding page and quote fields to the extraction schema now.** Rejected as W2-3: this spec reads
  the existing flat `extracted_params` and does not change the reader.
- **Rendering evidence from a client fetch.** Rejected: a later re-extraction could make the page
  list disagree with the values the card shows; the map is computed in the tool from the same row the
  card displays.

## References

- `docs/agent-comms/EBATT-925/SPEC.md` (sections 2.3, 2.4, 2.5, 4.4, 4.6–4.8, 6)
- `docs/plans/EBATT-925-implementation-plan.md`
- ADR-0016 (requirements accuracy rule, amending ADR-0011), ADR-049 (tenant_id and org_id)
- OD-56.1, OD-56.11; design `docs/ai-assistant/2026-12-08-assistant-redesign.md` §3.3, §7 risks 1–2
- Migration `migrations/0128_project-document-page-texts.sql`;
  `src/lib/project-documents/page-text/`; PR #3125
