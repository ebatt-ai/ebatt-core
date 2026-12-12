/**
 * Document-set collation + token orchestration (EBATT-338 Sprint 2).
 *
 * Assembles a project's FULL document set into a ZIP and mints a reusable
 * 30-day HMAC download token over it — reusing the shipped `packages/upgrade`
 * payment→ZIP→R2→token pattern (assembler + pdf-storage) so the existing
 * `GET /api/v1/packages/[id]/download` route serves the ZIP unchanged.
 *
 * NOT `import 'server-only'` — the assembler this builds on is not server-only;
 * keeping parity. No `@react-pdf/renderer` `renderToBuffer`, no
 * `fs`/`path`/`os`/`child_process` (this is imported by a Worker route surface).
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import {
  getDocFilesForPackage,
  buildManifest,
  assemblePackageZip,
} from './assembler';
import { generateDownloadToken } from '@/lib/delivery/pdf-storage';

/** Result of collating a project's full document set into a ZIP. */
export interface DocumentSetZip {
  zipBytes: Uint8Array;
  documentCount: number;
  totalBytes: number;
}

/**
 * Gather ALL registered project documents (no filter), build a `FULL_PROJECT`
 * manifest, and assemble the ZIP from R2. Returns `{ documentCount: 0 }` with an
 * empty ZIP when the register is empty (route maps that to 400 — no manifest,
 * no R2 fetch).
 *
 * Assembled BEFORE any credit deduct so a missing R2 object or an empty set
 * fails safe with no charge (spec §7). `assemblePackageZip` throws
 * `R2 object not found: …` on a missing object — that throw is the intended
 * fail-safe; it bubbles to the route's outer catch → 500, before any deduct.
 * The store + token mint (`storeAndTokenizeDocumentSet`) also runs before the
 * charge (EBATT-537, #1133).
 */
export async function buildDocumentSetZip(
  db: D1Database,
  r2: R2Bucket,
  projectId: string,
): Promise<DocumentSetZip> {
  const docs = await getDocFilesForPackage(db, projectId);
  if (docs.length === 0) {
    return { zipBytes: new Uint8Array(), documentCount: 0, totalBytes: 0 };
  }
  const manifest = buildManifest(projectId, 'FULL_PROJECT', docs);
  const zipBytes = await assemblePackageZip(r2, manifest);
  return { zipBytes, documentCount: docs.length, totalBytes: zipBytes.byteLength };
}

/**
 * Store the assembled ZIP at `packages/{projectId}/{downloadId}.zip` in
 * PROJECT_DOCS and mint a 30-day HMAC download token over that key, returning
 * the reusable `GET /api/v1/packages/{downloadId}/download` URL (whose
 * `endsWith('/{id}.zip')` defence this key convention satisfies).
 *
 * EBATT-537 (#1133): the token is minted BEFORE the R2 put, and the route calls
 * this BEFORE the credit charge. A missing `SECRET_DOWNLOAD_KEY` therefore
 * throws with nothing written to R2 and nothing charged. `downloadId` is minted
 * by the route because no `package_purchases` row exists yet at this point.
 *
 * The `.buffer.slice(...) as ArrayBuffer` conversion mirrors the shipped upgrade
 * route (`upgrade/route.ts:234`) — it avoids the `SharedArrayBuffer` typing
 * issue. `stripePaymentId`/`calculatorType`/`tier` are deliberate placeholders:
 * this is a credits-only flow with no Stripe payment, mirroring
 * `upgrade/route.ts:239-242`.
 */
export async function storeAndTokenizeDocumentSet(args: {
  r2: R2Bucket;
  projectId: string;
  /** Names the R2 key and the download URL. Minted by the route
   *  (`crypto.randomUUID()`) BEFORE the charge, so no purchase row exists yet. */
  downloadId: string;
  zipBytes: Uint8Array;
  email: string;
}): Promise<{ r2Key: string; zipDownloadUrl: string }> {
  const { r2, projectId, downloadId, zipBytes, email } = args;
  const r2Key = `packages/${projectId}/${downloadId}.zip`;
  // Mint first: it is pure and throws on a missing SECRET_DOWNLOAD_KEY, so
  // that failure leaves no object in R2.
  const token = generateDownloadToken(
    r2Key,
    {
      stripePaymentId: `document_set_${downloadId}`,
      email,
      calculatorType: 'ieee-485',
      tier: 'professional',
      purchaseTimestamp: Date.now(),
    },
    30,
  );
  await r2.put(
    r2Key,
    zipBytes.buffer.slice(
      zipBytes.byteOffset,
      zipBytes.byteOffset + zipBytes.byteLength,
    ) as ArrayBuffer,
    { httpMetadata: { contentType: 'application/zip' } },
  );
  return {
    r2Key,
    zipDownloadUrl: `/api/v1/packages/${downloadId}/download?token=${token}`,
  };
}
