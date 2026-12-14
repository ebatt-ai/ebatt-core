/**
 * EBATT-796 §8.A Runtime Acceptance — the structured-data offer says what is free and what is paid
 * (first-traffic-2026-11 item FT_M2, owner ruling OD-2). Five legs across the three public pages:
 *
 *   RA-796a  GET / (no cookie) → 200; one SoftwareApplication offer whose description is the OD-2
 *            sentence and whose price is "0".
 *   RA-796b  GET /tools/ieee-485-battery-sizing → 200; one offer with the same description/price.
 *   RA-796c  GET /tools/hydrogen-venting-calculator → 200; one offer with the same description/price.
 *   RA-796d  GET / with `Cookie: ui=legacy` → 200; neither home body promises a company logo, and
 *            the legacy body serves the same single offer.
 *   RA-796e  none of the four bodies carries the retired literal "then credit packs".
 *
 * Four anonymous GETs, creates nothing, seeds nothing, needs no session and never self-skips.
 * Expected is a literal on purpose: importing calculatorOfferDescription() would make this probe
 * unable to fail when the module regresses.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-796-offers-truthful-runtime
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
const UI_COOKIE = "ui";
const IEEE_PATH = "/tools/ieee-485-battery-sizing";
const H2_PATH = "/tools/hydrogen-venting-calculator";

/** The A1 sentence, hard-coded: a probe that calls the module under test cannot catch a regression. */
const EXPECTED =
  "Calculators are free: three calculations without an account, then a free sign-up. Submission reports cost one credit, from US$49.";
const RETIRED = "then credit packs";
const LOGO = /company logo/i;

interface Page {
  status: number;
  html: string;
}

interface LdOffer {
  description?: unknown;
  price?: unknown;
}

const probe = createProbe("EBATT-796");

/** GET once; a transport failure is null and fails every leg that needs the page. */
async function fetchPage(path: string, cookie: string | null): Promise<Page | null> {
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-796 GET ${path} ${cookie ?? "(no cookie)"}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] GET ${path} ${cookie ?? "(no cookie)"} threw: ${errorText(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");

/** The block's own node, or each node of its `@graph` (EBATT-999 moved the pages onto a graph). */
function graphNodes(data: unknown): Array<Record<string, unknown>> {
  const root = data as Record<string, unknown> | null;
  const graph = root?.["@graph"];
  return Array.isArray(graph) ? (graph as Array<Record<string, unknown>>) : root ? [root] : [];
}

/** Every parsed `offers` object among the page's ld+json nodes, top-level or in `@graph`, in document order. */
function offersOf(html: string): LdOffer[] {
  const out: LdOffer[] = [];
  const blocks = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  for (let m = blocks.exec(html); m; m = blocks.exec(html)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]);
    } catch {
      continue;
    }
    for (const node of graphNodes(data)) {
      const offers = node.offers;
      if (offers !== null && typeof offers === "object") out.push(offers as LdOffer);
    }
  }
  return out;
}

/** The observed description, truncated so a failure line stays one line. */
function describeOffer(offer: LdOffer | undefined): string {
  if (!offer) return "none";
  const description = typeof offer.description === "string" ? offer.description.slice(0, 120) : JSON.stringify(offer.description ?? null);
  return `description ${JSON.stringify(description)}, price ${JSON.stringify(offer.price ?? null)}`;
}

/** 200, exactly one offers object, description EXPECTED, price "0"; null when it holds. */
function oneOfferDetail(page: Page): string | null {
  const offers = offersOf(page.html);
  const ok = offers.length === 1 && offers[0].description === EXPECTED && offers[0].price === "0";
  return ok ? null : `offers ${offers.length}, ${describeOffer(offers[0])}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-796 offers probe → ${BASE_URL}`);
  const cosmic = await fetchPage("/", null);
  const legacy = await fetchPage("/", `${UI_COOKIE}=legacy`);
  const ieee = await fetchPage(IEEE_PATH, null);
  const h2 = await fetchPage(H2_PATH, null);

  await probe.leg("796a", async () => {
    if (!ok200(cosmic)) return `${statusOf(cosmic)}`;
    return oneOfferDetail(cosmic);
  });

  await probe.leg("796b", async () => {
    if (!ok200(ieee)) return `${statusOf(ieee)}`;
    return oneOfferDetail(ieee);
  });

  await probe.leg("796c", async () => {
    if (!ok200(h2)) return `${statusOf(h2)}`;
    return oneOfferDetail(h2);
  });

  await probe.leg("796d", async () => {
    if (!ok200(legacy)) return `${statusOf(legacy)}`;
    const offers = offersOf(legacy.html);
    const logoLegacy = LOGO.test(legacy.html);
    const logoCosmic = ok200(cosmic) && LOGO.test(cosmic.html);
    const ok = offers.length === 1 && offers[0].description === EXPECTED && !logoLegacy && !logoCosmic;
    return ok
      ? null
      : `offers ${offers.length}, ${describeOffer(offers[0])}; company-logo in legacy ${logoLegacy}, in default ${logoCosmic}`;
  });

  await probe.leg("796e", async () => {
    const pages: [string, Page | null][] = [
      ["default", cosmic],
      ["legacy", legacy],
      ["ieee", ieee],
      ["h2", h2],
    ];
    const dead = pages.find(([, page]) => !ok200(page));
    if (dead) return `${dead[0]}: ${statusOf(dead[1])}`;
    const retired = pages
      .filter(([, page]) => ok200(page) && page.html.includes(RETIRED))
      .map(([label]) => label);
    return retired.length === 0 ? null : `retired literal in ${retired.join(", ")}`;
  });

  probe.finish();
}

main().catch((error: unknown) => {
  probe.fail("796-setup", errorText(error));
  probe.finish();
});
