/**
 * Sprint 6 leg RA-547m for the EBATT-547 §8.A probe
 * (scripts/verify-ebatt-547-project-package-runtime.ts). Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller.
 *
 * RA-547m proves the Regenerate visibility gate on the server-rendered page: inside a free
 * regeneration window, an S3 INSTALL (has a producer) shows Regenerate and an S3
 * VENDOR_CALC_H2 (upload-only, no producer) does not. The window comes from a
 * FIXTURE MUTATION: one package_purchases row for (owner, R) with regeneration_expires_at
 * 30 days out. RA-547z deletes it with R. Every id interpolated into SQL passes `sqlId`.
 */
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { d1, one, sqlId } from "./ebatt-539-local-d1";
import { probeFetch } from "./probe-fetch";
import { BASE_URL, check, fileDoc, http, OWNER_COOKIE, readablePdf, slice } from "./ebatt-547-probe";

export const REGEN_LEG =
  "RA-547m /projects/R HTML shows Regenerate for the S3 INSTALL and not for the S3 VENDOR_CALC_H2 (no producer)";

/** A closed set: the literal is interpolated as-is (`sqlId` rejects the underscore). */
type RegenDocType = "INSTALL" | "VENDOR_CALC_H2";

export interface RegenDoc {
  id: string;
  docNumber: string;
}

/** The filed doc from the 201 envelope, else from D1 (the live row of that type on R). */
function filedDoc(r: string, docType: RegenDocType, result: Record<string, unknown> | undefined): RegenDoc | null {
  if (typeof result?.docRegisterId === "string" && typeof result.docNumber === "string") {
    return { id: result.docRegisterId, docNumber: result.docNumber };
  }
  const row = one(`SELECT id, doc_number FROM doc_register WHERE project_id = ${sqlId(r)}
    AND doc_type = '${docType}' AND current_status != 'S5'`);
  return row ? { id: String(row.id), docNumber: String(row.doc_number) } : null;
}

/** RA-547m. R is tracked before any assertion so RA-547z deletes it whatever happens next. */
export async function legM(
  track: (id: string) => void,
): Promise<{ project: string; install: RegenDoc } | null> {
  const created = await http("/api/v1/projects", {
    method: "POST", cookie: OWNER_COOKIE, json: { name: `RA-547 regenerate ${new Date().toISOString()}` },
  });
  const r = created.body.result?.project?.id ?? null;
  if (r) track(r);
  if (!r) {
    check(REGEN_LEG, false, `create → ${created.status} ${slice(created.text)} (want 201 with a project id)`);
    return null;
  }
  const installSave = await fileDoc(r, "INSTALL", await readablePdf(1), "S3");
  const vendorSave = await fileDoc(r, "VENDOR_CALC_H2", await readablePdf(1), "S3");
  const install = filedDoc(r, "INSTALL", installSave.body.result);
  const vendor = filedDoc(r, "VENDOR_CALC_H2", vendorSave.body.result);

  console.log(`[§8.A EBATT-547] RA-547m FIXTURE MUTATION: package_purchases row (owner, ${r}) with a 30-day regeneration window`);
  d1(
    "INSERT INTO package_purchases (user_id, workflow_id, purchase_type, credits_deducted, project_id, regeneration_expires_at) " +
      `VALUES (${sqlId(FIXTURE.userId)}, 'ra-547m', 'credits', 0, ${sqlId(r)}, datetime('now','+30 days'))`,
  );
  const page = await probeFetch(
    `${BASE_URL}/projects/${encodeURIComponent(r)}`,
    { headers: { cookie: OWNER_COOKIE } },
    { label: "§8.A EBATT-547 GET /projects/R", retries: 0 },
  );
  const html = page.text;
  const shown = install !== null && html.includes(`aria-label="Regenerate ${install.docNumber} — free`);
  const hidden = vendor !== null && !html.includes(`Regenerate ${vendor.docNumber}`);
  check(REGEN_LEG, installSave.status === 201 && vendorSave.status === 201 && page.status === 200 && shown && hidden,
    `saves ${installSave.status}/${vendorSave.status} (${slice(installSave.text)} | ${slice(vendorSave.text)}); ` +
      `docs ${JSON.stringify([install, vendor])}; GET /projects/R → ${page.status}; INSTALL Regenerate shown ${shown}; ` +
      `VENDOR_CALC_H2 Regenerate hidden ${hidden} (want 201, 201, 200, true, true)`);
  return install ? { project: r, install } : null;
}
