/**
 * EBATT-754 (DL-1, owner ruling OD-1) §8.A runtime acceptance, browser-free.
 *
 *   RA-754a  POST /api/v1/projects/{FIXTURE.projectId}/drawings/prepare with an equipment design on the
 *            "19″ floor cabinet 24U" profile → 200; ELEVATION_2D has E-01 with view equipment-front whose
 *            caption label is exactly RAW_CAPTION (the stored name, U+2033 kept), and that caption is
 *            not WinAnsi by this probe's own oracle. The server and the stored data are unchanged.
 *   RA-754b  toWinAnsiText(caption) is exactly PRINTED_CAPTION (straight inch mark, em dash kept) and
 *            WinAnsi by the oracle.
 *   RA-754c  every string in every FLOOR, ELEVATION_2D and FLOOR3D sheet is WinAnsi after toWinAnsiText,
 *            every string already WinAnsi comes back unchanged, and at least one string (the caption)
 *            changes.
 *
 * Fails if toWinAnsiText returns its input (754b keeps U+2033; 754c's caption is not WinAnsi), if it
 * rewrites WinAnsi text such as the em dash (754b, 754c's identity half), or if the profile data were
 * edited instead of mapped at render (754a). The printed PDF text is proven by the renderToBuffer tests
 * (DrawingSheetPDF-winansi.test.tsx, OD-C); this probe proves the live payload and the function.
 * Imports two pure runtime modules from src/ (the function under test and the stored profile names);
 * the WinAnsi oracle is restated here, not imported.
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts). No writes.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-754-winansi-text
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";
import { cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { EQUIPMENT_RACK_PROFILES } from "../src/lib/calculations/shared/equipment-rack-profiles";
import { toWinAnsiText } from "../src/lib/drawings/winansi-text";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PREPARE_URL = `${BASE_URL}/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const BODY_SLICE = 300;
const SHOWN_STRINGS = 5;
const SHEET_TYPES = ["FLOOR", "ELEVATION_2D", "FLOOR3D"] as const;

const PROFILE = EQUIPMENT_RACK_PROFILES.find((p) => p.id === "floor-24u-600");
const USABLE_RU = 24;
const FREE_RU = 22;
/** The equipment body: the prepare route test's EQUIPMENT_FIXTURE slots, on the floor-24u-600 profile. */
const EQUIPMENT = {
  profileName: PROFILE?.name, widthMm: PROFILE?.widthMm, heightMm: PROFILE?.heightMm, plinthMm: PROFILE?.plinthMm,
  wallMounted: false, usableRu: USABLE_RU, freeRu: FREE_RU, reviewStatus: "unreviewed",
  slots: [
    { startRu: 24, ruHeight: 1, componentType: "dc_distribution", label: "1U MCB distribution", modelNumber: "D00001.022", reviewStatus: "unreviewed" },
    { startRu: 23, ruHeight: 1, componentType: "subrack", label: "Flatpack S shelf", modelNumber: "C10032.010", moduleSlots: 6, modulesFitted: 5, reviewStatus: "unreviewed" },
  ],
};
const RAW_CAPTION = `${PROFILE?.name} — ${FREE_RU} of ${USABLE_RU} RU free`; // carries U+2033
const PRINTED_CAPTION = `19" floor cabinet 24U — ${FREE_RU} of ${USABLE_RU} RU free`;

/** Windows-1252's 27 assignments in 0x80–0x9F, restated (independent of winansi-text.ts). */
const ORACLE_C1 = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e,
  0x0178,
]);
const ORACLE_LAYOUT = new Set([0x09, 0x0a, 0x0d]);

/** Windows-1252 restated: printable ASCII, Latin-1, the 27 C1 assignments, tab/LF/CR. */
function oracleWinAnsi(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    const ok = (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || ORACLE_C1.has(cp) || ORACLE_LAYOUT.has(cp);
    if (!ok) return false;
  }
  return true;
}

/** Every string value anywhere in `v` (labels, cells, notes, title block, ids, enums). */
function allStrings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v !== null && typeof v === "object") Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}

type SheetsByType = Partial<Record<(typeof SHEET_TYPES)[number], DrawingSheet[]>>;
const probe = createProbe("[§8.A] EBATT-754 DL-1 drawing text WinAnsi-safe");
const st: { sheets: SheetsByType | null; caption: string | null; reason: string } = {
  sheets: null, caption: null, reason: "not called",
};

/** The one authenticated POST; no retries. */
async function prepare(): Promise<{ status: number; text: string }> {
  const res = await probeFetch(PREPARE_URL, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: COOKIE },
    body: JSON.stringify({ ...cabinetBody(), equipment: EQUIPMENT }),
  }, { retries: 0, label: "ebatt-754 POST drawings/prepare" });
  return { status: res.status, text: res.text };
}

/** E-01's equipment-front caption (the label carrying "RU free"), or why there is none. */
function caption(sheets: SheetsByType): string {
  const e01 = sheets.ELEVATION_2D?.find((s) => s.sheetNo === "E-01");
  if (!e01) return `no E-01 in ELEVATION_2D (${sheets.ELEVATION_2D?.map((s) => s.sheetNo).join(", ") ?? "absent"})`;
  const view = e01.views.find((v) => v.id === "equipment-front");
  if (!view) return `E-01 has no equipment-front view (${e01.views.map((v) => v.id).join(", ")})`;
  const label = view.labels.find((l) => l.text.endsWith("RU free"));
  if (!label) return "equipment-front has no RU-free caption label";
  st.caption = label.text;
  return label.text;
}

async function leg754a(): Promise<LegVerdict> {
  if (!PROFILE) {
    st.reason = "no floor-24u-600 profile in EQUIPMENT_RACK_PROFILES";
    return st.reason;
  }
  const r = await prepare();
  if (r.status !== 200) {
    st.reason = `prepare status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
    return st.reason;
  }
  const env = JSON.parse(r.text) as { result?: { sheetsByType?: SheetsByType } };
  st.sheets = env.result?.sheetsByType ?? null;
  if (!st.sheets) {
    st.reason = `no result.sheetsByType: ${r.text.slice(0, BODY_SLICE)}`;
    return st.reason;
  }
  const got = caption(st.sheets);
  if (st.caption === null) {
    st.reason = got;
    return got;
  }
  if (got !== RAW_CAPTION) return `caption ${JSON.stringify(got)} (want ${JSON.stringify(RAW_CAPTION)})`;
  return oracleWinAnsi(got) ? `caption ${JSON.stringify(got)} is already WinAnsi: the leg proves nothing` : null;
}

async function leg754b(): Promise<LegVerdict> {
  if (st.caption === null) return `no caption (${st.reason})`;
  const printed = toWinAnsiText(st.caption);
  if (printed !== PRINTED_CAPTION) return `toWinAnsiText gave ${JSON.stringify(printed)} (want ${JSON.stringify(PRINTED_CAPTION)})`;
  return oracleWinAnsi(printed) ? null : `${JSON.stringify(printed)} is not WinAnsi`;
}

async function leg754c(): Promise<LegVerdict> {
  if (!st.sheets || st.caption === null) return `no sheets or no caption (${st.reason})`;
  const strings = SHEET_TYPES.flatMap((t) => allStrings(st.sheets?.[t] ?? []));
  const unsafe = strings.filter((s) => !oracleWinAnsi(toWinAnsiText(s)));
  const rewritten = strings.filter((s) => oracleWinAnsi(s) && toWinAnsiText(s) !== s);
  const changed = strings.filter((s) => toWinAnsiText(s) !== s);
  const show = (xs: string[]): string => JSON.stringify(xs.slice(0, SHOWN_STRINGS));
  if (unsafe.length > 0) return `${unsafe.length} string(s) not WinAnsi after mapping: ${show(unsafe)}`;
  if (rewritten.length > 0) return `${rewritten.length} WinAnsi string(s) rewritten: ${show(rewritten)}`;
  if (changed.length === 0) return `checked=${strings.length} changed=0: no string exercised the mapping`;
  console.log(`  RA-754c checked=${strings.length} changed=${changed.length} ${show(changed)}`);
  return null;
}

async function main(): Promise<void> {
  await probe.leg("754a", leg754a);
  await probe.leg("754b", leg754b);
  await probe.leg("754c", leg754c);
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("754-main", errorText(err));
  probe.finish();
});
