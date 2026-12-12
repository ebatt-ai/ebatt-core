/**
 * EBATT-749 (DF-2) §8.A runtime acceptance, browser-free.
 *
 *   RA-749a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with a room carrying one vent on
 *            each wall plus a north vent near the west corner → 200; FLOOR[0] is S-01; its ga-plan view
 *            has the 8000 × 5000 ROOM rect, 5 vent symbols and 5 V<n> labels.
 *   RA-749b  every V<n> label.at differs from its vent symbol's at and lies strictly inside the room rect
 *            (no src/ import: fails on 24d5e39fc, where label.at === symbol.at on the wall).
 *   RA-749c  every V<n> label box (labelBoxMm) is disjoint from its symbol box (ventSymbolBoxMm) and lies
 *            at least LABEL_GAP_MM inside every wall; anchors: east end, west start, north/south middle;
 *            V5 (north, 500 mm) is clamped to x = 1188, not its port x.
 *   RA-749d  no invented door (EBATT-800, OD-2): the room carries no doors, so the ga-plan has no DOOR label
 *            and no ROOM-layer polyline.
 *   RA-749e  POST …/drawings/dxf with the same room → 200; the 5 VENT TEXT entities sit at the prepare
 *            labels' points (± 0.1 mm) with group 72 = 2/0/1 for end/start/middle.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes: prepare
 * is side-effect free (prepare/route.ts:11-15) and the DXF route only serialises.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-749-vent-labels
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { LABEL_GAP_MM, labelBoxMm, ventSymbolBoxMm } from "../src/lib/drawings/plan-labels";
import type { DrawingSheet, DrawingView, Label, Point2, Rect } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DRAWINGS_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const ROOM_L_MM = 8000;
const ROOM_W_MM = 5000;
const MM_PER_M = 1000;
const VENT_COUNT = 5;
/** V5's clamped x: LABEL_GAP_MM + (17 characters × 128 mm) / 2. */
const V5_CLAMPED_X_MM = 1188;
/** DXF numbers carry at most one decimal (dxf-serializer.ts formatNum). */
const DXF_TOL_MM = 0.1;
const BODY_SLICE = 300;
const DXF_JUSTIFY = { start: "0", middle: "1", end: "2" } as const;
type Wall = "north" | "south" | "east" | "west";
const WALL_ANCHOR: Record<Wall, NonNullable<Label["anchor"]>> = { north: "middle", south: "middle", east: "end", west: "start" };
const PORTS: { id: string; wall: Wall; offsetM: number; type: "inlet" | "outlet" }[] = [
  { id: "p-s", wall: "south", offsetM: 4, type: "inlet" },
  { id: "p-n", wall: "north", offsetM: 5.5, type: "outlet" },
  { id: "p-e", wall: "east", offsetM: 2.5, type: "outlet" },
  { id: "p-w", wall: "west", offsetM: 3.5, type: "inlet" },
  { id: "p-n2", wall: "north", offsetM: 0.5, type: "inlet" },
];
const ROOM = {
  roomLengthM: ROOM_L_MM / MM_PER_M,
  roomWidthM: ROOM_W_MM / MM_PER_M,
  cabinets: [{ rackId: "R1", role: "battery", xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: PORTS,
};

interface Reply { status: number; contentType: string; text: string }
interface VentPair { label: Label; symbolAt: Point2; wall: Wall }
interface DxfText { x: number; y: number; text: string; justify: string }

/** One authenticated POST under the drawings path; no retries. */
async function post(path: "prepare" | "dxf", body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${DRAWINGS_PATH}/${path}`, {
    method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-749 POST drawings/${path}` });
  return { status: res.status, contentType: res.headers.get("content-type") ?? "", text: res.text };
}

/** S-01's ga-plan view from a prepare reply, or the reason there is none. */
function planView(r: Reply): DrawingView | string {
  if (r.status !== 200) return `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: { FLOOR?: DrawingSheet[] } } };
  const s01 = env.result?.sheetsByType?.FLOOR?.[0];
  if (s01?.sheetNo !== "S-01") return `FLOOR[0] is ${String(s01?.sheetNo)}, not S-01`;
  return s01.views.find((v) => v.id === "ga-plan") ?? "S-01 has no ga-plan view";
}

/** V<n> labels paired with the n-th vent symbol and PORTS[n-1]'s wall, in emission order. */
function ventPairs(view: DrawingView): VentPair[] {
  const symbols = view.symbols.filter((s) => s.kind === "inlet" || s.kind === "outlet");
  return view.labels.flatMap((label) => {
    const n = /^V(\d+) /.exec(label.text);
    const i = n ? Number(n[1]) - 1 : -1;
    return n && symbols[i] && PORTS[i] ? [{ label, symbolAt: symbols[i].at, wall: PORTS[i].wall }] : [];
  });
}

const disjoint = (a: Rect, b: Rect): boolean =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
const insideRoom = (r: Rect, margin: number): boolean =>
  r.x >= margin && r.y >= margin && r.x + r.w <= ROOM_L_MM - margin && r.y + r.h <= ROOM_W_MM - margin;
/** The first failing check's reason, or null when every check holds. */
const firstFailure = (checks: [boolean, string][]): LegVerdict => checks.find(([ok]) => !ok)?.[1] ?? null;

/** TEXT entities on `layer`, read from the DXF's group-code pairs (group 72 absent means 0, left). */
function dxfTexts(dxf: string, layer: string): DxfText[] {
  const lines = dxf.split("\n");
  const out: DxfText[] = [];
  let cur = new Map<string, string>();
  const flush = (): void => {
    if (cur.get("0") !== "TEXT" || cur.get("8") !== layer) return;
    out.push({ x: Number(cur.get("10")), y: Number(cur.get("20")), text: cur.get("1") ?? "", justify: cur.get("72") ?? "0" });
  };
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    if (code === "0") {
      flush();
      cur = new Map([["0", lines[i + 1]]]);
    } else if (!cur.has(code)) cur.set(code, lines[i + 1]);
  }
  flush();
  return out;
}

const probe = createProbe("[§8.A] EBATT-749 DF-2 vent and DOOR labels");
const st: { view: DrawingView | null; reason: string } = { view: null, reason: "prepare not called" };

/** The five vent pairs, or why they are missing (never a vacuous empty list). */
function pairsOr(): VentPair[] | string {
  if (!st.view) return `no plan view (${st.reason})`;
  const pairs = ventPairs(st.view);
  return pairs.length === VENT_COUNT ? pairs : `${pairs.length} V<n> labels (want ${VENT_COUNT})`;
}

async function main(): Promise<void> {
  await probe.leg("749a", async () => {
    const v = planView(await post("prepare", { ...cabinetBody(), room: ROOM }));
    if (typeof v === "string") {
      st.reason = v;
      return v;
    }
    st.view = v;
    const room = v.rects.find((r) => r.layer === "ROOM");
    const vents = v.symbols.filter((s) => s.kind === "inlet" || s.kind === "outlet").length;
    const pairs = pairsOr();
    return firstFailure([
      [room?.x === 0 && room.y === 0 && room.w === ROOM_L_MM && room.h === ROOM_W_MM, `ROOM rect ${JSON.stringify(room)}`],
      [vents === VENT_COUNT, `${vents} vent symbols (want ${VENT_COUNT})`],
      [typeof pairs !== "string", String(pairs)],
    ]);
  });

  await probe.leg("749b", async () => {
    const pairs = pairsOr();
    if (typeof pairs === "string") return pairs;
    return firstFailure(pairs.map(({ label, symbolAt }): [boolean, string] => [
      !(label.at.x === symbolAt.x && label.at.y === symbolAt.y) &&
        label.at.x > 0 && label.at.x < ROOM_L_MM && label.at.y > 0 && label.at.y < ROOM_W_MM,
      `${label.text} at ${JSON.stringify(label.at)}, its symbol at ${JSON.stringify(symbolAt)}`,
    ]));
  });

  await probe.leg("749c", async () => {
    const pairs = pairsOr();
    if (typeof pairs === "string") return pairs;
    const v5 = pairs[VENT_COUNT - 1].label;
    return firstFailure([
      ...pairs.map(({ label, symbolAt, wall }): [boolean, string] => {
        const box = labelBoxMm(label);
        const ok = disjoint(box, ventSymbolBoxMm(symbolAt)) && insideRoom(box, LABEL_GAP_MM) && label.anchor === WALL_ANCHOR[wall];
        return [ok, `${label.text} (${wall}) anchor ${String(label.anchor)} box ${JSON.stringify(box)}`];
      }),
      [v5.at.x === V5_CLAMPED_X_MM, `V5 x ${v5.at.x} (want ${V5_CLAMPED_X_MM})`],
    ]);
  });

  await probe.leg("749d", async () => {
    if (!st.view) return `no plan view (${st.reason})`;
    // EBATT-800 (OD-2): the ROOM has no doors, so the invented DOOR label and its ROOM polyline are gone.
    const door = st.view.labels.find((l) => l.text === "DOOR");
    const roomPolylines = st.view.polylines.filter((p) => p.layer === "ROOM");
    return firstFailure([
      [door === undefined, `invented DOOR label at ${JSON.stringify(door?.at)}`],
      [roomPolylines.length === 0, `${roomPolylines.length} ROOM polylines (want 0)`],
    ]);
  });

  await probe.leg("749e", async () => {
    const pairs = pairsOr();
    if (typeof pairs === "string") return pairs;
    const r = await post("dxf", { room: ROOM });
    if (r.status !== 200 || !r.contentType.startsWith("application/dxf")) {
      return `dxf status ${r.status} ${r.contentType}: ${r.text.slice(0, BODY_SLICE)}`;
    }
    const texts = dxfTexts(r.text, "VENT");
    if (texts.length !== VENT_COUNT) return `${texts.length} VENT TEXT entities (want ${VENT_COUNT})`;
    return firstFailure(pairs.map(({ label }): [boolean, string] => {
      const t = texts.find((x) => x.text === label.text);
      const ok = t !== undefined && Math.abs(t.x - label.at.x) <= DXF_TOL_MM && Math.abs(t.y - label.at.y) <= DXF_TOL_MM &&
        t.justify === DXF_JUSTIFY[label.anchor ?? "start"];
      return [ok, `${label.text}: DXF ${JSON.stringify(t)} vs label ${JSON.stringify(label.at)} ${String(label.anchor)}`];
    }));
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("749-main", errorText(err));
  probe.finish();
});
