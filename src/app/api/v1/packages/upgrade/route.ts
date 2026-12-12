/**
 * POST /api/v1/packages/upgrade — EBATT-215 Sprint 3.
 * Bulk Pro-upgrade: auth → validate → draft-enum → atomicUpgradeAndDeduct
 * → ZIP → R2 upload → HMAC download token. The ZIP build, R2 put and token
 * mint run AFTER the atomic commit and are best-effort: on failure they log
 * `packages_upgrade_zip_unavailable` and the route answers 201 with a null
 * link pair (#1870, EBATT-690).
 * Persists the browser-rendered bytes unchanged and renders nothing:
 * @react-pdf aborts on Workers (EBATT-672, #1834).
 * DO NOT add `runtime = 'edge'` (opennextjs-cloudflare incompatible).
 */
import { NextRequest } from 'next/server';
import { zipSync } from 'fflate';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { atomicUpgradeAndDeduct, getUpgradablePackageItems, type AtomicUpgradeItem } from '@/lib/packages/queries';
import { packageUpgradeRequestSchema } from '@/lib/packages/schemas';
import { creditsWaivedFor } from '@/lib/credits/tenant-waiver';
import { generateDownloadToken } from '@/lib/delivery/pdf-storage';
import { getProjectContext } from '@/lib/project-context/queries';
import { resolveManufacturerDocs, type ManufacturerDocEntry } from '@/lib/packages/atlas-bundle';
import { buildTransmittalRows, type TransmittalCoverInput } from '@/lib/packages/transmittal';
import type { PackageUpgradeResult } from '@/lib/packages/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

/** `DATASHEET_STORAGE` is optional — manufacturer artifacts usually resolve as a
 *  URL (`fetch`); the R2 path is exercised only when a certificate is stored in
 *  the bucket (wrangler.jsonc:57). The 503 guard requires only DB+PROJECT_DOCS. */
interface Env { DB: D1Database; PROJECT_DOCS: R2Bucket; DATASHEET_STORAGE?: R2Bucket }

/** CREDIT_COSTS.design_package (FR-price-3, EBATT-215 Sprint 1). */
const CREDITS_PER_UPGRADE = 3;

/** 50 MB defensive ZIP ceiling (spec §7). */
const MAX_ZIP_BYTES = 50 * 1024 * 1024;

function b64ToAb(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

/** Filesystem-safe ZIP entry name fragment from a free-text label. */
function safeName(label: string): string {
  return label.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'document';
}

/** Fetch a manufacturer document's bytes (url → fetch, r2 → bucket.get).
 *  Returns null on any miss/failure — NEVER throws (caller degrades the row). */
async function fetchManufacturerBytes(
  entry: ManufacturerDocEntry,
  env: Env,
): Promise<Uint8Array | null> {
  try {
    if (!entry.source) return null;
    if (entry.source.kind === 'url') {
      const resp = await fetch(entry.source.url);
      if (!resp.ok) return null;
      return new Uint8Array(await resp.arrayBuffer());
    }
    const bucket = entry.source.bucket === 'DATASHEET_STORAGE' ? env.DATASHEET_STORAGE : env.PROJECT_DOCS;
    if (!bucket) return null;
    const obj = await bucket.get(entry.source.key);
    if (!obj) return null;
    return new Uint8Array(await obj.arrayBuffer());
  } catch {
    return null;
  }
}

/** HMAC download-token lifetime in days (the value previously inlined at :202). */
const DOWNLOAD_TOKEN_DAYS = 30;

/** Download link for a stored package ZIP. */
interface ZipLink { url: string; token: string }

/** Build and store the ZIP, then mint its download token. Runs AFTER
 *  atomicUpgradeAndDeduct: the revisions, purchase row and credit deduct are already
 *  durable, so a failure here (R2 put, or the mint without SECRET_DOWNLOAD_KEY) is
 *  logged and returns null — the route still answers 201 (#1870). */
async function storeZipAndMintToken(
  env: Env,
  args: { projectId: string; purchaseId: number; email: string; requestId: string; entries: Record<string, Uint8Array> },
): Promise<ZipLink | null> {
  try {
    const zipData = zipSync(args.entries);
    const r2Key = `packages/${args.projectId}/${args.purchaseId}.zip`;
    await env.PROJECT_DOCS.put(r2Key, zipData.buffer.slice(zipData.byteOffset, zipData.byteOffset + zipData.byteLength) as ArrayBuffer, {
      httpMetadata: { contentType: 'application/zip' },
    });
    // HMAC token — PurchaseMetadata adapter (stripePaymentId + calculatorType are placeholders).
    const token = generateDownloadToken(r2Key, {
      stripePaymentId: `package_${args.purchaseId}`, email: args.email,
      calculatorType: 'ieee-485', tier: 'professional', purchaseTimestamp: Date.now(),
    }, DOWNLOAD_TOKEN_DAYS);
    return { url: `/api/v1/packages/${args.purchaseId}/download?token=${token}`, token };
  } catch (err) {
    console.error(JSON.stringify({ event: 'packages_upgrade_zip_unavailable', requestId: args.requestId, purchaseId: args.purchaseId, error: err instanceof Error ? err.message : String(err) }));
    return null;
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[Symbol.for('__cloudflare-context__')]?.env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Service temporarily unavailable', { status: 503, requestId });
    }
    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    let raw: unknown;
    try { raw = await request.json(); } catch { return apiError('validation_error', 'Invalid JSON body', { requestId }); }
    const parsed = packageUpgradeRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid upgrade payload', {
        requestId, details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }
    const { projectId, items: requestItems } = parsed.data;

    if (!(await verifyProjectContextOwnership(env.DB, auth.context.tenantId, projectId, auth.context.userId))) {
      return apiError('authorization_error', 'Project not found or access denied', { status: 403, requestId });
    }

    const drafts = await getUpgradablePackageItems({
      db: env.DB, tenantId: auth.context.tenantId, projectId, userId: auth.context.userId,
    });
    const draftById = new Map(drafts.map((d) => [d.docRegisterId, d]));
    for (const it of requestItems) {
      if (!draftById.has(it.docRegisterId)) {
        return apiError('validation_error', 'not_a_draft_owned_by_user', { requestId });
      }
    }
    const atomicItems: AtomicUpgradeItem[] = requestItems.map((it) => ({
      parentDocRegisterId: it.docRegisterId,
      pdfBytes: b64ToAb(it.pdfBase64),
      docType: draftById.get(it.docRegisterId)!.docType,
    }));

    // Load project context (best-effort) for the manufacturer-doc resolver and
    // the transmittal. A failure here must NOT block the guaranteed credit deduct.
    let ctx: Awaited<ReturnType<typeof getProjectContext>> = null;
    try {
      ctx = await getProjectContext(env.DB, projectId, auth.context.userId);
    } catch (err) {
      console.warn(JSON.stringify({ event: 'packages_upgrade_context_load_failed', requestId, projectId, error: err instanceof Error ? err.message : String(err) }));
    }

    // Resolve include-if-available manufacturer documents (never throws).
    const manufacturerDocs = await resolveManufacturerDocs(env.DB, ctx?.selectedBattery?.snapshot ?? null);

    let result;
    try {
      result = await atomicUpgradeAndDeduct({
        db: env.DB, r2: env.PROJECT_DOCS,
        tenantId: auth.context.tenantId, userId: auth.context.userId,
        projectId, creditsToDeduct: CREDITS_PER_UPGRADE, items: atomicItems,
        waived: creditsWaivedFor(auth.tenant),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'Insufficient credits for package upgrade') return apiError('validation_error', msg, { status: 402, requestId });
      if (msg.includes('Credit deduction raced')) return apiError('validation_error', msg, { status: 409, requestId });
      throw err;
    }

    // Generated bundle docs are now finalized (the browser's bytes persisted). Resolve
    // manufacturer artifact bytes and finalize each entry's availability/note
    // BEFORE rendering the cover, so the transmittal reflects what's in the ZIP.
    let totalBytes = 0;
    result.items.forEach((_s, i) => { totalBytes += atomicItems[i].pdfBytes.byteLength; });
    const manufacturerBytes: Array<{ name: string; bytes: Uint8Array }> = [];
    for (const entry of manufacturerDocs) {
      if (!entry.available || !entry.source) continue;
      const bytes = await fetchManufacturerBytes(entry, env);
      if (!bytes) {
        entry.available = false;
        entry.note = entry.note ?? 'not available from manufacturer — platform-generated equivalent included';
        continue;
      }
      if (totalBytes + bytes.byteLength > MAX_ZIP_BYTES) {
        entry.available = false;
        entry.note = 'omitted — bundle size limit';
        continue;
      }
      totalBytes += bytes.byteLength;
      manufacturerBytes.push({ name: safeName(entry.label), bytes });
    }

    // Transmittal cover (00-Transmittal.pdf) — issueDate supplied by the route
    // (the lib never reads the clock).
    const transmittalInput: TransmittalCoverInput = {
      projectName: ctx?.name ?? projectId,
      projectCode: ctx?.projectCode ?? null,
      issueDate: new Date().toISOString().slice(0, 10),
      rows: buildTransmittalRows(
        result.items.map((s) => ({
          docNumber: s.docNumber,
          title: draftById.get(s.docRegisterId)?.title ?? s.docNumber,
          revisionLetter: s.revisionLetter,
          status: 'S3',
          pageCount: null,
        })),
        manufacturerDocs,
      ),
      manufacturerDocs,
    };

    // ZIP assembly: `{docNumber}-{revisionLetter}.pdf` generated entries, then
    // available manufacturer documents. The transmittal cover (00-Transmittal.pdf)
    // is NOT server-rendered here — `renderToBuffer` (@react-pdf) crashes on
    // CloudFlare Workers (#323). The cover is rendered client-side from the
    // `transmittalInput` returned below and attached best-effort (EBATT-266 Sprint 2/3).
    const zipEntries: Record<string, Uint8Array> = {};
    result.items.forEach((s, i) => {
      zipEntries[`${s.docNumber}-${s.revisionLetter}.pdf`] = new Uint8Array(atomicItems[i].pdfBytes);
    });
    for (const m of manufacturerBytes) {
      zipEntries[`manufacturer/${m.name}.pdf`] = m.bytes;
    }
    const zip = await storeZipAndMintToken(env, {
      projectId, purchaseId: result.purchaseId, email: auth.context.email, requestId, entries: zipEntries,
    });

    const body: PackageUpgradeResult = {
      purchaseId: result.purchaseId,
      creditsDeducted: result.creditsDeducted,
      items: result.items.map((s) => ({
        docRegisterId: s.docRegisterId, versionId: s.docVersionId,
        revisionLetter: s.revisionLetter, docNumber: s.docNumber, sha256: s.sha256,
      })),
      zipDownloadUrl: zip?.url ?? null,
      zipDownloadToken: zip?.token ?? null,
      regenerationExpiresAt: result.regenerationExpiresAt,
      transmittalInput,
    };
    return apiSuccess(body, { status: 201, requestId, standard: 'EBATT-215' });
  } catch (err) {
    console.error(JSON.stringify({ event: 'packages_upgrade_error', requestId, error: err instanceof Error ? err.message : String(err) }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
