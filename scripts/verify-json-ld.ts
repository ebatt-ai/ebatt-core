/**
 * EBATT-999 §8.A Runtime Acceptance — every page in scope serves exactly one parseable
 * `application/ld+json` `@graph` block; the organization `@id` is byte-identical across pages;
 * the UPS and hybrid pages gain a `SoftwareApplication`; and only the pages that show a price
 * carry an offer.
 *
 * Browser-free, GET-only over HTTP. Runs against `npm run preview` (BASE_URL defaults to
 * http://localhost:8788):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- json-ld
 *
 * Legs (one `PASS  RA-999…`/`FAIL  RA-999…` line each; exit 1 on any FAIL or zero legs):
 *   RA-999home    GET /                         → one block; Organization + WebSite + one application
 *   RA-999tools   GET /tools                    → one block; 2-item breadcrumb; CollectionPage id
 *   RA-999calcs   GET IEEE, hydrogen, DC        → one block each; application @id/url = page url
 *   RA-999new     GET UPS, hybrid               → one block each; application @id/url; no offers key
 *   RA-999offers  IEEE + hydrogen, then DC/UPS/hybrid → one price "0" offer in IEEE/hydrogen, none elsewhere
 *   RA-999orgid   /, /tools, UPS, hybrid        → the four Organization @id values are byte-equal
 *
 * Seven anonymous GETs, reused across every leg; no D1, tenant fixture, cookie, secret or external
 * request. Expected ids are literals (amendment A2), never derived from BASE_URL, and no application
 * module is imported: a probe that reads the module under test cannot catch a regression.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;
const SITE = "https://ebatt.ai";
const ORGANIZATION_ID = `${SITE}/#organization`;
const WEBSITE_ID = `${SITE}/#website`;
const TOOLS_URL = `${SITE}/tools`;
const TOOLS_WEBPAGE_ID = `${SITE}/tools#webpage`;

const IEEE_PATH = "/tools/ieee-485-battery-sizing";
const H2_PATH = "/tools/hydrogen-venting-calculator";
const DC_PATH = "/tools/dc-system-configurator";
const UPS_PATH = "/tools/ups-battery-sizing";
const HYBRID_PATH = "/hybrid-calculator";
const CALC_PATHS = [IEEE_PATH, H2_PATH, DC_PATH] as const;
const NEW_PATHS = [UPS_PATH, HYBRID_PATH] as const;
const OFFERED_PATHS = [IEEE_PATH, H2_PATH] as const;
const UNOFFERED_PATHS = [DC_PATH, UPS_PATH, HYBRID_PATH] as const;

type LdNode = Record<string, unknown>;

interface Page {
  status: number;
  html: string;
}

interface LdOffer {
  description?: unknown;
  price?: unknown;
}

const probe = createProbe("EBATT-999");

/** GET once; a transport failure is null and fails every leg that needs the page. */
async function fetchPage(path: string): Promise<Page | null> {
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { redirect: "manual" },
      { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-999 GET ${path}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] GET ${path} threw: ${errorText(error)}`);
    return null;
  }
}

const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");

/** The page's single ld+json block, flattened to its nodes; a string is the reason it could not. */
function graphOf(page: Page | null): LdNode[] | string {
  if (!page) return "no response";
  if (page.status !== HTTP_OK) return statusOf(page);
  const blocks = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
  const raws = [...page.html.matchAll(blocks)].map((match) => match[1]);
  if (raws.length !== 1) return `blocks=${raws.length}`;
  let data: unknown;
  try {
    data = JSON.parse(raws[0]);
  } catch (error) {
    return `ld+json did not parse: ${errorText(error)}`;
  }
  const root = data as Record<string, unknown> | null;
  const graph = root?.["@graph"];
  if (Array.isArray(graph)) return graph as LdNode[];
  return root ? [root] : [];
}

const findType = (nodes: LdNode[], type: string): LdNode | undefined =>
  nodes.find((node) => node["@type"] === type);

const nodeId = (node: LdNode | undefined): unknown => node?.["@id"];

/** The observed types and ids, so a red leg names the difference. */
function shape(nodes: LdNode[]): string {
  const types = nodes.map((node) => String(node["@type"] ?? "?")).join(",");
  const org = String(nodeId(findType(nodes, "Organization")) ?? "none");
  return `types [${types}] organization ${org}`;
}

/** The application node's id and url, checked against the literal page url. */
function applicationProblem(nodes: LdNode[], path: string): string | null {
  const url = `${SITE}${path}`;
  const application = findType(nodes, "SoftwareApplication");
  if (!application) return `no SoftwareApplication; ${shape(nodes)}`;
  if (nodeId(application) !== `${url}#software`) {
    return `application @id ${JSON.stringify(nodeId(application) ?? null)} expected ${JSON.stringify(`${url}#software`)}`;
  }
  if (application["url"] !== url) {
    return `application url ${JSON.stringify(application["url"] ?? null)} expected ${JSON.stringify(url)}`;
  }
  return null;
}

/** Every `offers` object among the block's nodes, in document order. */
function offersOf(nodes: LdNode[]): LdOffer[] {
  return nodes
    .map((node) => node["offers"])
    .filter((offers): offers is LdOffer => offers !== null && typeof offers === "object");
}

/** Joins the non-null problems, or null when the leg held. */
function verdict(problems: Array<string | null>): string | null {
  const failed = problems.filter((problem): problem is string => problem !== null);
  return failed.length === 0 ? null : failed.join("; ");
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-999 json-ld probe → ${BASE_URL}`);
  const pages = new Map<string, Page | null>();
  for (const path of ["/", "/tools", ...CALC_PATHS, ...NEW_PATHS]) {
    pages.set(path, await fetchPage(path));
  }
  const at = (path: string): Page | null => pages.get(path) ?? null;

  await probe.leg("999home", async () => {
    const home = at("/");
    const nodes = graphOf(home);
    if (typeof nodes === "string") return nodes;
    const applications = nodes.filter((node) => node["@type"] === "SoftwareApplication");
    return verdict([
      nodeId(findType(nodes, "Organization")) === ORGANIZATION_ID
        ? null
        : `organization @id ${JSON.stringify(nodeId(findType(nodes, "Organization")) ?? null)}`,
      nodeId(findType(nodes, "WebSite")) === WEBSITE_ID
        ? null
        : `website @id ${JSON.stringify(nodeId(findType(nodes, "WebSite")) ?? null)}`,
      applications.length === 1 ? null : `applications=${applications.length}; ${shape(nodes)}`,
    ]);
  });

  await probe.leg("999tools", async () => {
    const toolsPage = at("/tools");
    const nodes = graphOf(toolsPage);
    if (typeof nodes === "string") return nodes;
    const breadcrumb = findType(nodes, "BreadcrumbList");
    const items = Array.isArray(breadcrumb?.itemListElement)
      ? (breadcrumb.itemListElement as LdNode[])
      : [];
    const endsAtTools = items.length > 0 && items[items.length - 1]["item"] === TOOLS_URL;
    return verdict([
      nodeId(findType(nodes, "Organization")) === ORGANIZATION_ID
        ? null
        : `organization @id ${JSON.stringify(nodeId(findType(nodes, "Organization")) ?? null)}`,
      items.length === 2 && endsAtTools ? null : `breadcrumb items=${items.length} ends=${JSON.stringify(items[items.length - 1]?.["item"] ?? null)}`,
      nodeId(findType(nodes, "CollectionPage")) === TOOLS_WEBPAGE_ID
        ? null
        : `CollectionPage @id ${JSON.stringify(nodeId(findType(nodes, "CollectionPage")) ?? null)}`,
    ]);
  });

  await probe.leg("999calcs", async () => {
    const problems: Array<string | null> = [];
    for (const path of CALC_PATHS) {
      const page = at(path);
      const nodes = graphOf(page);
      problems.push(typeof nodes === "string" ? `${path}: ${nodes}` : applicationProblem(nodes, path));
    }
    return verdict(problems);
  });

  await probe.leg("999new", async () => {
    const problems: Array<string | null> = [];
    for (const path of NEW_PATHS) {
      const nodes = graphOf(at(path));
      if (typeof nodes === "string") {
        problems.push(`${path}: ${nodes}`);
        continue;
      }
      const application = findType(nodes, "SoftwareApplication");
      problems.push(applicationProblem(nodes, path));
      problems.push(
        application && "offers" in application ? `${path}: SoftwareApplication carries offers` : null,
      );
    }
    return verdict(problems);
  });

  await probe.leg("999offers", async () => {
    const problems: Array<string | null> = [];
    const descriptions: unknown[] = [];
    for (const path of OFFERED_PATHS) {
      const nodes = graphOf(at(path));
      if (typeof nodes === "string") {
        problems.push(`${path}: ${nodes}`);
        continue;
      }
      const offers = offersOf(nodes);
      descriptions.push(offers[0]?.description);
      problems.push(
        offers.length === 1 && offers[0].price === "0"
          ? null
          : `${path}: offers=${offers.length} price=${JSON.stringify(offers[0]?.price ?? null)}`,
      );
    }
    problems.push(
      descriptions.length === 2 &&
        typeof descriptions[0] === "string" &&
        descriptions[0] === descriptions[1]
        ? null
        : `IEEE/hydrogen offer descriptions differ: ${JSON.stringify(descriptions)}`,
    );
    for (const path of UNOFFERED_PATHS) {
      const nodes = graphOf(at(path));
      if (typeof nodes === "string") {
        problems.push(`${path}: ${nodes}`);
        continue;
      }
      const offers = offersOf(nodes);
      problems.push(offers.length === 0 ? null : `${path}: offers=${offers.length}`);
    }
    return verdict(problems);
  });

  await probe.leg("999orgid", async () => {
    const problems: Array<string | null> = [];
    const ids: unknown[] = [];
    for (const path of ["/", "/tools", UPS_PATH, HYBRID_PATH]) {
      const nodes = graphOf(at(path));
      if (typeof nodes === "string") {
        problems.push(`${path}: ${nodes}`);
        continue;
      }
      const id = nodeId(findType(nodes, "Organization"));
      ids.push(id);
      problems.push(id === ORGANIZATION_ID ? null : `${path}: organization @id ${JSON.stringify(id ?? null)}`);
    }
    if (problems.length === 0) {
      const equal = ids.every((id) => id === ids[0]);
      problems.push(equal ? null : `organization @id values ${JSON.stringify(ids)}`);
    }
    return verdict(problems);
  });

  probe.finish();
}

main().catch((error: unknown) => {
  probe.fail("999-setup", errorText(error));
  probe.finish();
});
