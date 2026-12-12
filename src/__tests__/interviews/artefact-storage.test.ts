/**
 * EBATT-727 Sprint 1 (SPEC §5 cases 9-14, plan Phase 5 additions 14a and 14b): the R2 access module
 * over a fake bucket — no test reaches a real bucket. The fake records every call and the option
 * object exactly, so a stray `key` or `customMetadata` (PRD §6 privacy) fails 14a.
 *
 * Case 10 sets `Symbol.for("__cloudflare-context__")`; every test that does must delete it again, or
 * the withdrawal suite's "no bucket means all pending" cases would start deleting (plan F6).
 */
import { afterEach, describe, expect, it } from "vitest";
import type { R2Bucket, R2Object, R2ObjectBody, R2Objects, R2PutOptions } from "@/lib/cloudflare-types";
import {
  INTERVIEW_ARTEFACT_PREFIX,
  artefactSha256,
  deleteArtefactObjects,
  interviewArtefactBucket,
  interviewArtefactKey,
  openArtefactObject,
  putArtefactObject,
  type ArtefactObjectRow,
} from "@/lib/interviews/artefact-storage";

interface PutCall { key: string; value: unknown; options: R2PutOptions | undefined }
interface GetCall { key: string }
interface DeleteCall { key: string }

interface FakeBucket {
  bucket: R2Bucket;
  puts: PutCall[];
  gets: GetCall[];
  deletes: DeleteCall[];
}

const CONTEXT = Symbol.for("__cloudflare-context__");
/** A key inside the prefix, as `interviewArtefactKey` builds it. */
const KEY_1 = "interview-artefacts/irsp_1/iart_1";
const KEY_2 = "interview-artefacts/irsp_1/iart_2";
const ROWS: ArtefactObjectRow[] = [
  { id: "iart_1", r2Key: KEY_1 },
  { id: "iart_2", r2Key: KEY_2 },
  { id: "iart_3", r2Key: "interview-artefacts/irsp_1/iart_3" },
];

const r2Object = (key: string): R2Object => ({ key, size: 0, etag: "", uploaded: new Date(0) });

/** A bucket that records its calls; `reject` keys reject, `throwFirst` throws synchronously once. */
function fakeBucket(input: { reject?: readonly string[]; throwFirst?: boolean } = {}): FakeBucket {
  const puts: PutCall[] = [];
  const gets: GetCall[] = [];
  const deletes: DeleteCall[] = [];
  let thrown = false;
  const bucket: R2Bucket = {
    put: async (key: string, value: unknown, options?: R2PutOptions): Promise<R2Object> => {
      puts.push({ key, value, options });
      return r2Object(key);
    },
    get: async (key: string): Promise<R2ObjectBody | null> => {
      gets.push({ key });
      return null;
    },
    delete: (key: string | string[]): Promise<void> => {
      const keys = Array.isArray(key) ? key : [key];
      for (const one of keys) deletes.push({ key: one });
      if (input.throwFirst === true && !thrown) {
        thrown = true;
        // A binding fault, not a rejection: the synchronous throw the module must survive.
        throw new Error("r2 binding fault");
      }
      if (keys.some((one) => (input.reject ?? []).includes(one))) {
        return Promise.reject(new Error("r2 refused the delete"));
      }
      return Promise.resolve();
    },
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  };
  return { bucket, puts, gets, deletes };
}

afterEach(() => {
  delete (globalThis as any)[CONTEXT];
});

describe("EBATT-727 Sprint 1 — artefact R2 access", () => {
  it("case 9: builds the prefix key and throws on an id that could leave its segment", () => {
    expect(interviewArtefactKey("irsp_1", "iart_2")).toBe("interview-artefacts/irsp_1/iart_2");
    for (const bad of ["../../x", "a/b", "a..b", "a b", ""]) {
      expect(() => interviewArtefactKey(bad, "iart_2"), bad).toThrow("invalid artefact key segment");
      expect(() => interviewArtefactKey("irsp_1", bad), bad).toThrow("invalid artefact key segment");
    }
    // The message is a constant: it must not echo the id it refused.
    expect(() => interviewArtefactKey("bad/id", "iart_2")).toThrow(/^(?!.*bad\/id).*$/);
  });

  it("case 10: resolves PROJECT_DOCS from the Cloudflare context, null without one", () => {
    expect(interviewArtefactBucket()).toBeNull();
    const { bucket } = fakeBucket();
    (globalThis as any)[CONTEXT] = { env: { PROJECT_DOCS: bucket } };
    expect(interviewArtefactBucket()).toBe(bucket);
    delete (globalThis as any)[CONTEXT];
    expect(interviewArtefactBucket()).toBeNull();
  });

  it("case 11: one rejected delete leaves only that row pending and still attempts the next", async () => {
    const fake = fakeBucket({ reject: [KEY_2] });
    expect(await deleteArtefactObjects(fake.bucket, ROWS)).toEqual({
      removedIds: ["iart_1", "iart_3"], pendingIds: ["iart_2"],
    });
    expect(fake.deletes.map((call) => call.key)).toEqual([KEY_1, KEY_2, "interview-artefacts/irsp_1/iart_3"]);
  });

  it("case 12: no bucket means every row pending with no call; a foreign key is never passed to R2", async () => {
    const fake = fakeBucket();
    expect(await deleteArtefactObjects(null, ROWS)).toEqual({
      removedIds: [], pendingIds: ["iart_1", "iart_2", "iart_3"],
    });
    expect(fake.deletes).toEqual([]);
    const rows = [{ id: "iart_9", r2Key: `objects/${"a".repeat(64)}` }];
    expect(await deleteArtefactObjects(fake.bucket, rows)).toEqual({
      removedIds: [], pendingIds: ["iart_9"],
    });
    expect(fake.deletes).toEqual([]);
  });

  it("case 13: SHA-256 of the bytes abc is the known digest", async () => {
    expect(await artefactSha256(new Blob(["abc"]))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("case 14: a key outside the prefix is never read; an inside key goes to get", async () => {
    const fake = fakeBucket();
    const foreign = `objects/${"a".repeat(64)}`;
    expect(await openArtefactObject(fake.bucket, foreign)).toBeNull();
    expect(fake.gets).toEqual([]);
    expect(await openArtefactObject(fake.bucket, KEY_1)).toBeNull();
    expect(fake.gets).toEqual([{ key: KEY_1 }]);
  });

  it("case 14a: put passes the same Blob instance with the attachment header and no other key", async () => {
    const fake = fakeBucket();
    const blob = new Blob(["%PDF-1.7\nra727\n"]);
    await putArtefactObject(fake.bucket, KEY_1, blob, "application/pdf");
    expect(fake.puts).toHaveLength(1);
    expect(fake.puts[0].key).toBe(KEY_1);
    expect(fake.puts[0].value).toBe(blob);
    expect(fake.puts[0].options).toEqual({
      httpMetadata: { contentType: "application/pdf", contentDisposition: "attachment" },
    });
    await expect(putArtefactObject(fake.bucket, "objects/abc", blob, "application/pdf"))
      .rejects.toThrow("invalid artefact key");
    expect(fake.puts).toHaveLength(1);
    expect(INTERVIEW_ARTEFACT_PREFIX).toBe("interview-artefacts/");
  });

  it("case 14b: a synchronous throw from delete leaves that row pending and the next row removed", async () => {
    const fake = fakeBucket({ throwFirst: true });
    expect(await deleteArtefactObjects(fake.bucket, ROWS)).toEqual({
      removedIds: ["iart_2", "iart_3"], pendingIds: ["iart_1"],
    });
    expect(fake.deletes).toHaveLength(3);
  });
});
