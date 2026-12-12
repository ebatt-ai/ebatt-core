import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const STANDARD_CODES = ["IEEE 485-2020", "EN 50272-2", "IEC 62485-2"] as const;
const REMOVED_CODE = "NFPA 855";
const STRIP_MARKER = 'aria-label="Compliance standards"';

const probe = createProbe("EBATT-794");

function abbrCodes(html: string): string[] {
  return [...html.matchAll(/<abbr\b[^>]*>([\s\S]*?)<\/abbr>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
  );
}

async function main(): Promise<void> {
  let status = 0;
  let html = "";

  await probe.leg("794a", async () => {
    const res = await probeFetch(
      `${BASE_URL}/`,
      { headers: {}, redirect: "manual" },
      { retries: 0, label: "ebatt-794 GET /" },
    );
    status = res.status;
    html = res.text;
    const codes = abbrCodes(html);
    const marker = html.includes(STRIP_MARKER);
    const exact =
      codes.length === STANDARD_CODES.length &&
      STANDARD_CODES.every((code) => codes.includes(code));
    return status === 200 && marker && exact
      ? null
      : `status ${status}; strip marker ${marker}; abbr codes ${JSON.stringify(codes)}`;
  });

  await probe.leg("794b", async () => {
    if (status !== 200) return `GET / did not answer 200 (status ${status})`;
    return html.includes(REMOVED_CODE) ? `${REMOVED_CODE} is still served` : null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("794-main", errorText(err));
  probe.finish();
});
