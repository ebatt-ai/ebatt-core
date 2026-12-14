/**
 * EBATT-993 §8.A Runtime Acceptance — the NiCd IEEE Std 1115-2025 surfaces.
 *
 * WHAT IT PROVES. Against a real Workers preview whose local D1 is migrated through 0137:
 *   RA-5240a  GET /tools/ieee-485-battery-sizing → 200, text/html.
 *   RA-5240b  POST /api/v1/calculate/ieee485 with the seeded EverExceed EBL10 and one
 *             60-min 0.5 kW load at EODV 1.00 → 200, capacityRatingBasis 5 h / 20 °C,
 *             sizingProvenance out-of-scope-chemistry, the 1115 notes and no stale IEEE 485
 *             NiCd text.
 *   RA-5240c  in-process BatteryReport over the RA-5240b result → the paid PDF carries the
 *             NiCd title, C5 basis, 6.5.3 / 6.3.2, the method-notes heading and the four
 *             Engineering Notes; it carries no retired generic-estimate string.
 *   RA-5240d  control: the VRLA report carries the IEEE 485 labels and no NiCd result
 *             string; the shared accuracy notice names the method by design.
 *   RA-5240e  in-process Calculation Record over the RA-5240b result → NiCd title, C5 basis,
 *             6.5.2 / 6.3.3.4 and the reference-only efficiency tag.
 *   RA-5240f  in-process IEEE485NicdMethodLine for the datasheet and the no-product
 *             (table-governed) result; plus amendment 5: NICAD_PROVENANCE_COPY names
 *             ADR-081 (not ADR-016 (j.ii)) and the table route result's first note is exactly
 *             GENERIC_ESTIMATE_LABEL (the display filter's condition).
 *   RA-5240g  GET /features and GET /tools/ieee-485-battery-sizing → 200, text/html.
 *
 * Local:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nicd-surfaces.ts   (or npm run verify -- nicd-surfaces)
 * Against https://ebatt.ai: BASE_URL=https://ebatt.ai PROBE_COOKIE='<session>' ...; the probe
 * seeds nothing there. NICD_SURF_BATTERY_ID overrides the remote EBL10 lookup. A non-local
 * BASE_URL other than https://ebatt.ai is one recorded setup failure before any request.
 *
 * SERVER-ONLY STUB. The report components import `server-only`; the local stub maps only the
 * bare specifier to an empty module, before the dynamic imports.
 */
import * as nodeModule from "node:module";
import { execFileSync } from "node:child_process";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const EBL_MODEL = "EBL10";
const USER_ID = "ra993-user";
const ORG_ID = "ra993-org";
const SESSION_ID = "ra993-session";
const COOKIE = IS_LOCAL
  ? `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`
  : process.env.PROBE_COOKIE;
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;

const EMPTY_MODULE_URL = "data:text/javascript,export {};";
type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

let serverOnlyStubbed = false;

function stubServerOnly(): void {
  if (serverOnlyStubbed) return;
  const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;
  if (typeof registerHooks !== "function") {
    throw new Error(`node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`);
  }
  serverOnlyStubbed = true;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: EMPTY_MODULE_URL, shortCircuit: true };
      return next(specifier, context);
    },
  });
}

type Json = Record<string, unknown>;
const probe = createProbe("EBATT-993");

function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra993-` session fixture the local HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra993-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '993', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA993 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`);
}

export function cleanup(): void {
  runSqlite(deleteSql());
}

function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

/**
 * Collapse a rendered PDF's whitespace/hyphen breaks so a long note still matches.
 *
 * This strips EVERY ASCII hyphen, so it must be applied to BOTH the extracted
 * text and the needle: `rendered.includes(collapse(needle))`. Collapsing only the
 * text leaves `IEEE Std 1115-2025` as `IEEE Std 11152025` and the needle as
 * `IEEE Std 1115-2025`, which can never match (EBATT-993 review, seq 3). The
 * lfp-cell-count probe does the same (`verify-lfp-cell-count.ts:289`).
 */
function collapse(value: string): string {
  return value.replace(/-\s*/g, "").replace(/\s+/g, " ").trim();
}

/** The EBL10 id, read from D1 (or the operator override on a remote host). */
function cellId(): number {
  const override = process.env.NICD_SURF_BATTERY_ID;
  if (!IS_LOCAL && override) {
    const id = Number(override);
    if (Number.isSafeInteger(id) && id > 0) return id;
    throw new Error(`NICD_SURF_BATTERY_ID=${override} is not a positive integer`);
  }
  const sql =
    `SELECT b.id AS id FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id ` +
    `WHERE m.name = ${sqlLit(MANUFACTURER)} AND b.model_name = ${sqlLit(EBL_MODEL)} ` +
    `AND b.chemistry = ${sqlLit("NiCd")}`;
  if (IS_LOCAL) {
    const row = runSqlite(`${sql} LIMIT 1`)[0];
    const id = row ? Number(row.id) : 0;
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(
        `${EBL_MODEL} not found under ${MANUFACTURER} (NiCd) in local D1 — migration 0129 has not run`,
      );
    }
    return id;
  }
  const raw = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--remote", "--config", "wrangler.jsonc", "--json", "--command", `${sql} LIMIT 1`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(raw);
  const batches = Array.isArray(parsed) ? parsed : [parsed];
  let id: unknown;
  for (const batch of batches) {
    if (batch && typeof batch === "object" && Array.isArray((batch as Json).results)) {
      const rows = (batch as Json).results as Json[];
      if (rows[0]) id = rows[0].id;
    }
  }
  if (typeof id !== "number" || id <= 0) {
    throw new Error(
      `remote D1 returned no ${EBL_MODEL} id under ${MANUFACTURER} (NiCd): ${clip(raw)}`,
    );
  }
  return id;
}

interface Reply {
  status: number;
  json: Json | null;
  text: string;
}

async function postSizing(body: Json, label: string): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { cookie: COOKIE ?? "", "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { timeoutMs: TIMEOUT_MS, label },
  );
  let json: Json | null = null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, json, text: res.text };
}

function notesOf(result: Json): string[] {
  return Array.isArray(result.complianceNotes)
    ? (result.complianceNotes as unknown[]).filter((n): n is string => typeof n === "string")
    : [];
}

function nicadBody(batteryId: number): Json {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 0,
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-993 60 min load",
      },
    ],
    batteryType: "nicad",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    batteryId,
    endOfDischargeVoltage: 1.0,
  };
}

function tableBody(): Json {
  const body = nicadBody(0);
  delete body.batteryId;
  delete body.endOfDischargeVoltage;
  return body;
}

/** RA-5240b's result, captured for the in-process legs. */
let raResult: Json | null = null;

async function main(): Promise<void> {
  try {
    if (!IS_LOCAL && BASE_URL !== "https://ebatt.ai") {
      probe.fail("993-setup", `BASE_URL ${BASE_URL} is not https://ebatt.ai`);
      probe.finish();
      return;
    }
    if (IS_LOCAL) seed();
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-993 preview liveness",
    });
    const batteryId = cellId();

    await probe.leg("5240a", async (): Promise<LegVerdict> => {
      const res = await probeFetch(`${BASE_URL}/tools/ieee-485-battery-sizing`, { method: "GET" }, {
        timeoutMs: TIMEOUT_MS,
        label: "EBATT-993 RA-5240a",
      });
      const type = res.headers.get("content-type") ?? "";
      return res.status === 200 && type.includes("text/html")
        ? null
        : `status ${res.status}, content-type ${JSON.stringify(type)}`;
    });

    await probe.leg("5240b", async (): Promise<LegVerdict> => {
      const res = await postSizing(nicadBody(batteryId), "EBATT-993 RA-5240b");
      const result = (res.json?.result ?? {}) as Json;
      const basis = (result.capacityRatingBasis ?? {}) as Json;
      const notes = notesOf(result).join("\n");
      if (res.status !== 200) return `status ${res.status} — ${clip(res.text)}`;
      raResult = result;
      if (basis.rateHours !== 5) return `capacityRatingBasis.rateHours ${clip(basis.rateHours)} (want 5)`;
      if (basis.refTempC !== 20) return `capacityRatingBasis.refTempC ${clip(basis.refTempC)} (want 20)`;
      if (result.sizingProvenance !== "out-of-scope-chemistry") {
        return `sizingProvenance ${clip(result.sizingProvenance)} (want out-of-scope-chemistry)`;
      }
      if (!notes.includes("IEEE Std 1115-2025")) return "the notes do not name IEEE Std 1115-2025";
      if (notes.includes("does not implement yet")) return "the notes still say NiCd is not implemented";
      if (notes.includes("IEEE 485 Table 1")) return "the notes still cite IEEE 485 Table 1";
      return null;
    });

    await probe.leg("5240c", async (): Promise<LegVerdict> => {
      const result = raResult ?? (await raRequired());
      stubServerOnly();
      const React = await import("react");
      const { renderToBuffer } = await import("@react-pdf/renderer");
      const { extractText } = await import("unpdf");
      const { BatteryReport } = await import("../src/components/tools/IEEE485PDFReport");
      const { reportProps } = await import("../src/__tests__/reports/ieee485-rating-basis-pdf-fixture");
      const base = reportProps();
      const props = {
        ...base,
        batterySpecs: { ...base.batterySpecs, type: "nicad", typeName: "NiCd (Nickel-Cadmium)" },
        calculations: {
          ...base.calculations,
          temperatureFactors: {
            ...base.calculations.temperatureFactors,
            Kt: Number(result.temperatureFactor ?? 1),
          },
        },
        ieee485Result: result as unknown as (typeof base)["ieee485Result"],
      };
      const element = React.createElement(BatteryReport, props) as unknown as Parameters<typeof renderToBuffer>[0];
      const buffer = await renderToBuffer(element);
      const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
      const rendered = collapse(String(text));
      for (const needle of [
        "NiCd Battery Sizing Report (IEEE Std 1115-2025 method)",
        "Rating basis: C5, 20 °C",
        "6.5.3",
        "6.3.2",
        "IEEE Std 1115-2025 Method Notes",
      ]) {
        if (!rendered.includes(collapse(needle))) {
          return `the rendered NiCd PDF is missing ${JSON.stringify(needle)}`;
        }
      }
      const { NICAD_ENGINEERING_NOTES } = await import("../src/lib/calculations/shared/nicad-surfaces");
      for (const note of NICAD_ENGINEERING_NOTES) {
        if (!rendered.includes(collapse(note))) {
          return `the rendered NiCd PDF is missing an Engineering Note: ${note}`;
        }
      }
      for (const retired of [
        "does not implement yet",
        "IEEE 485 Table 1",
        "Battery Sizing Report (generic estimate)",
      ]) {
        if (rendered.includes(collapse(retired))) {
          return `the rendered NiCd PDF still contains ${JSON.stringify(retired)}`;
        }
      }
      return null;
    });

    await probe.leg("5240d", async (): Promise<LegVerdict> => {
      stubServerOnly();
      const React = await import("react");
      const { renderToBuffer } = await import("@react-pdf/renderer");
      const { extractText } = await import("unpdf");
      const { BatteryReport } = await import("../src/components/tools/IEEE485PDFReport");
      const { reportProps } = await import("../src/__tests__/reports/ieee485-rating-basis-pdf-fixture");
      const element = React.createElement(BatteryReport, reportProps()) as unknown as Parameters<
        typeof renderToBuffer
      >[0];
      const buffer = await renderToBuffer(element);
      const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
      const rendered = collapse(String(text));
      if (!rendered.includes(collapse("IEEE 485 Battery Sizing Report"))) {
        return "the VRLA control lost its title";
      }
      if (!rendered.includes(collapse("IEEE 485-2020 Compliance"))) {
        return "the VRLA control lost its compliance heading";
      }
      // The shared IEEE485_ACCURACY_NOTICE now names IEEE Std 1115-2025 on every
      // IEEE 485 PDF, VRLA included (EBATT-993 Sprint 4, owner-approved), so the
      // absence set is NiCd-RESULT strings only. The notice sentence is expected.
      for (const nicad of ["C5, 20 °C", "NiCd method", "NiCd Battery Sizing Report"]) {
        if (rendered.includes(collapse(nicad))) {
          return `the VRLA control contains the NiCd result string ${JSON.stringify(nicad)}`;
        }
      }
      return null;
    });

    await probe.leg("5240e", async (): Promise<LegVerdict> => {
      const result = raResult ?? (await raRequired());
      stubServerOnly();
      const React = await import("react");
      const { renderToBuffer } = await import("@react-pdf/renderer");
      const { extractText } = await import("unpdf");
      const { calculationRecord, makeCertProps, makeResult } = await import(
        "../src/__tests__/reports/ieee485-record-fixture"
      );
      const base = makeCertProps();
      const props = {
        ...base,
        batterySpecs: { ...base.batterySpecs, type: "nicad", typeName: "NiCd (Nickel-Cadmium)" },
        ieee485Result: { ...makeResult(), ...(result as unknown as Record<string, unknown>) },
      };
      const element = calculationRecord(props) as unknown as Parameters<typeof renderToBuffer>[0];
      const buffer = await renderToBuffer(element);
      const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
      const rendered = collapse(String(text));
      for (const needle of [
        "NiCd Battery Sizing Calculation Record (IEEE Std 1115-2025 method)",
        "C5, 20 °C",
        "6.5.2",
        "6.3.3.4",
        "Effective Efficiency (reference only)",
      ]) {
        if (!rendered.includes(collapse(needle))) {
          return `the rendered NiCd record is missing ${JSON.stringify(needle)}`;
        }
      }
      for (const retired of ["generic estimate", "lead-acid correction table"]) {
        if (rendered.includes(collapse(retired))) {
          return `the rendered NiCd record still contains ${JSON.stringify(retired)}`;
        }
      }
      return null;
    });

    await probe.leg("5240f", async (): Promise<LegVerdict> => {
      const result = raResult ?? (await raRequired());
      const tableReply = await postSizing(tableBody(), "EBATT-993 RA-5240f table");
      if (tableReply.status !== 200) return `table-governed status ${tableReply.status} — ${clip(tableReply.text)}`;
      const tableResult = (tableReply.json?.result ?? {}) as Json;
      const { GENERIC_ESTIMATE_LABEL } = await import("../src/lib/calculations/shared/ieee485-chemistry-scope");
      const { NICAD_PROVENANCE_COPY } = await import("../src/lib/calculations/shared/nicad-surfaces");
      const first = notesOf(tableResult)[0];
      if (first !== GENERIC_ESTIMATE_LABEL) {
        return `table result's first note ${JSON.stringify(first)} !== GENERIC_ESTIMATE_LABEL`;
      }
      if (!NICAD_PROVENANCE_COPY.includes("ADR-081")) return "NICAD_PROVENANCE_COPY does not name ADR-081";
      if (NICAD_PROVENANCE_COPY.includes("ADR-016 (j.ii)")) {
        return "NICAD_PROVENANCE_COPY still names ADR-016 (j.ii)";
      }
      const React = await import("react");
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { IEEE485NicdMethodLine } = await import("../src/components/tools/IEEE485NicdMethodLine");
      const renderLine = (candidate: Json): string =>
        renderToStaticMarkup(
          React.createElement(IEEE485NicdMethodLine, {
            result: candidate as unknown as { capacityRatingBasis: never; complianceNotes: never },
            variant: "cosmic",
          }),
        )
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const datasheet = renderLine(result);
      const table = renderLine(tableResult);
      for (const needle of ["C5, 20 °C", "6.5.3", "printed discharge rows"]) {
        if (!datasheet.includes(needle)) return `the datasheet method line is missing ${JSON.stringify(needle)}`;
      }
      for (const needle of ["8-hour rate at 20 °C", "generic NiCd table"]) {
        if (!table.includes(needle)) return `the table method line is missing ${JSON.stringify(needle)}`;
      }
      if (table.includes("C5, 20 °C")) return "the table method line claims C5, 20 °C";
      return null;
    });

    await probe.leg("5240g", async (): Promise<LegVerdict> => {
      for (const path of ["/features", "/tools/ieee-485-battery-sizing"]) {
        const res = await probeFetch(`${BASE_URL}${path}`, { method: "GET" }, {
          timeoutMs: TIMEOUT_MS,
          label: `EBATT-993 RA-5240g ${path}`,
        });
        const type = res.headers.get("content-type") ?? "";
        if (res.status !== 200 || !type.includes("text/html")) {
          return `${path} → ${res.status}, content-type ${JSON.stringify(type)}`;
        }
      }
      return null;
    });
  } catch (error) {
    probe.fail("993-setup", errorText(error));
  } finally {
    if (IS_LOCAL) {
      try {
        cleanup();
      } catch (error) {
        console.error(`cleanup failed: ${errorText(error)}`);
      }
    }
  }
  probe.finish();
}

/** RA-5240b's result, re-fetched if an earlier leg ran before it captured one. */
async function raRequired(): Promise<Json> {
  const reply = await postSizing(nicadBody(cellId()), "EBATT-993 RA-5240b re-fetch");
  if (reply.status !== 200) throw new Error(`calculate returned ${reply.status} — ${clip(reply.text)}`);
  return (reply.json?.result ?? {}) as Json;
}

function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID}; cleaning up`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-5240 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
