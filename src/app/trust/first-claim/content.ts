/**
 * The dated basis for the home-page claim, as typed data (EBATT-802, OD-W4).
 *
 * Copied byte for byte from docs/evidence/world-first-claim-2026-11-24.md, which is the source of
 * truth: Workers have no fs (CLAUDE.md Core Rule 6) and docs/ is not bundled into the worker, so the
 * page cannot read the markdown at request time. src/__tests__/app/first-claim-page.test.tsx pins
 * every paragraph, table cell and URL against the markdown at test time.
 *
 * Each exported const sits on ONE source line on purpose: the superlative guard
 * (src/__tests__/guards/no-superlative-claims.test.ts) excuses a whole trimmed line, and its one
 * entry for this module is CLAIM_PARAGRAPH. Wrapping any paragraph would change the unit it matches.
 * Pure data: no React import, no "use client", no import at all.
 */

export interface ReportLink {
  text: string;
  href: string;
}

export interface ClaimCondition {
  lead: string;
  text: string;
}

export const REPORT_LEDE = "Search completed 24 November 2026. Checked again 4 December 2026. Next review due 3 January 2027.";
export const HEADING_WHAT_THE_CLAIM_SAYS = "What the claim says";
export const CLAIM_PARAGRAPH = `The eBatt.ai home page calls the platform "the world's first AI-powered battery quote engine". A superlative is only as good as the record behind it on the day someone asks, so this page sets out that record: what the claim covers, what we searched, what came closest, and where the search stops.`;
export const BOUNDS_PARAGRAPH = `The claim holds only on a bounded reading, and we state the bounds here rather than leave a reader to guess them. To count as a prior instance, a product had to meet all four of these conditions before 5 March 2026:`;
export const CLAIM_CONDITIONS: readonly ClaimCondition[] = [
  { lead: "AI-powered.", text: "A language-model assistant takes a requirement written in prose and drives the selection and calculation. A rules engine, a form wizard or a static configurator does not count." },
  { lead: "A quote engine.", text: "The output is a priced quotation, or a request for quotation routed to suppliers who answer it. A sizing report on its own does not count." },
  { lead: "Industrial stationary batteries.", text: "The product deals in the batteries that back up switchgear, substations, telecom sites and UPS systems, sized to IEEE 485, EN 50272-2 or an equivalent standard. Electric-vehicle, consumer and grid-scale storage products fall outside it." },
  { lead: "Generally available.", text: "Anyone can use it on the open web. An internal tool, an enterprise contract or a research prototype does not count." },
];
export const HEADING_OWN_DATE = "eBatt's own date";
export const OWN_DATE_PARAGRAPH = `5 March 2026 is the date in eBatt's source history on which the assistant's quote-request tool, the supplier matching, the quotation routes and the manufacturer portal all entered the codebase, and the date on which the claim first appeared on the home page. That record is eBatt's own. We found no snapshot of ebatt.ai in the Internet Archive from the first half of 2026, so no independent archive confirms the date, and a reader is entitled to weigh it accordingly.`;
export const HEADING_SEARCH = "How we searched";
export const SEARCH_PARAGRAPH = `On 24 November 2026 three research agents ran in parallel, each built on a frontier language model and each told to look for counter-examples rather than to confirm the claim. One took battery manufacturers and distributors, one took AI sourcing and procurement platforms together with energy-storage marketplaces, and one took engineering sizing software, AI assistants in electrical design, custom chat assistants and patents. Together they ran about 45 web searches and opened the relevant product pages, press releases and Internet Archive snapshots. Each candidate below carries the earliest date we could evidence from a dated source, not the date we believe; where no dated source exists, the table says so.`;
export const HEADING_FOUND = "What we found";
export const NOT_FOUND_PARAGRAPH = `No product we examined meets all four conditions, before 5 March 2026 or since.`;
export const TABLE_COLUMNS = ["Product", "Earliest evidenced date", "What it does", "Condition it fails"] as const;
export const TABLE_ROWS: readonly (readonly string[])[] = [
  ["Alibaba Accio Agent", "14 Aug 2025 (TechTarget; Digital Commerce 360)", "Language-model sourcing agent; turns a prose request into product picks and sends inquiries or bulk RFQs to suppliers", "3: general goods, no standards-based sizing"],
  ["Alibaba Smart RFQ", "Sept 2023 (Digital Commerce 360, 16 Sept 2024)", "Model drafts the RFQ text; suppliers quote", "1 and 3: the model writes text but selects and calculates nothing; general goods"],
  ["Alchemy Industrial AI Battery System Designer", "18 May 2026 (first Internet Archive snapshot)", "Language model plus deterministic sizing; priced cart or emailed quote", "3: off-grid, marine, RV and backup systems, no stationary standard; also later than 5 March 2026"],
  ["ETAP Battery Sizing, with Electric Copilot", "Copilot 15 July 2024 (ETAP 2024 release)", "IEEE 485 sizing and reports; separate natural-language assistant for project data", "1 and 2: the assistant does not drive the sizing, and nothing is priced"],
  ["EnerSys Battery Sizing Program", "18 May 2021 (first Internet Archive snapshot)", "IEEE 485 sizing reports for switchgear, telecom and UPS", "1 and 2: a form calculator; quotes come from sales staff"],
  ["C&D Technologies Solution Portal", "No dated evidence", "Sizing and saved projects", "1 and 2: quotes come from \"quoting experts\""],
  ["Schneider Electric, ABB, Eaton (Tripp Lite) and Vertiv UPS selectors", "Tripp Lite 5 Dec 2022 (first snapshot); others no dated evidence", "Load and runtime questionnaires; quote forms routed to people", "1 and 2"],
  ["Anza Energy Storage Pro", "Sept 2022 marketplace (PR Newswire)", "Supplier price benchmarking for battery storage projects", "1 and 3: no language model evidenced; utility-scale storage"],
  ["Globality, Didero", "June 2023; Apr 2024", "Language-model procurement agents that run RFQ events", "3 and 4: general procurement, sold under enterprise contract"],
  ["Morreon Anchor", "6 Oct 2026 (pv magazine)", "Builds RFQs and compares bids for storage projects", "3: utility-scale storage; also later than 5 March 2026"],
];
export const CLOSEST_PARAGRAPH = `The closest prior product is Alibaba's Accio Agent, and it fails on one condition only. It takes a request in prose, picks products and suppliers, and sends inquiries on a marketplace that lists the lead-acid and lithium batteries used in UPS and telecom work; a buyer could have typed a telecom battery requirement into it in late 2025 and received supplier inquiries back. What it does not do is size anything. It matches listings, and no source we found shows it computing a duty cycle to IEEE 485 or a ventilation rate to EN 50272-2. That is the whole of the difference. It is also why the claim stands or falls on condition 3, because a general sourcing agent that can be asked for a telecom battery is, on any looser reading of the words, already an AI tool that turns a battery requirement into a request for quotation. Without it, the claim has a predecessor.`;
export const SECOND_CLOSEST_PARAGRAPH = `The second-closest product, Alchemy Industrial's designer, has the right shape: a language model in front, deterministic sizing behind, priced output at the end. It sizes off-grid and backup systems against an 80% depth-of-discharge rule rather than a stationary standard, and the earliest public record of it is May 2026, eleven weeks after eBatt's date.`;
export const HEADING_STOPS = "Where the search stops";
export const LIMITS_PARAGRAPH = `A search cannot prove that something does not exist anywhere; it can show only that a diligent search found no prior instance, which is the standard a substantiation request is answered against. Ours has gaps. The search tools index English-language sources, so a Chinese-language or regional distributor's assistant could escape them. We signed into nothing, so tools behind a dealer or partner login stayed unexamined. Custom chat assistants in the OpenAI GPT Store are not indexed by web search, and we found no way to check them properly, although any we missed would most likely fail condition 2 for want of prices or suppliers. No query returned a patent, and a patent or paper fails condition 4 in any case. We did not use Accio Agent ourselves, so its handling of a stationary-battery request is inferred from its published descriptions. Several dates rest on trade press rather than first-party pages.`;
export const HEADING_CURRENT = "Keeping it current";
export const REVIEW_PARAGRAPH = `But a claim of being first decays as others ship. We will repeat this search by 3 January 2027 and every quarter after that, append the result with its date, and withdraw the claim within a week if a product meets all four conditions with an earlier date than eBatt's. Two products deserve watching because they sit one condition away: Accio, should it add standards-based sizing, and Alchemy's designer, should it add UPS, telecom or substation duty.`;
export const HEADING_SOURCES = "Sources";
export const SOURCE_BULLETS: readonly (readonly (string | ReportLink)[])[] = [
  ["Alibaba Accio Agent: ", { text: "TechTarget, 14 Aug 2025", href: "https://www.techtarget.com/ai/news/366629243/Alibaba-unveils-Accio-Agent-for-global-trade" }, "; ", { text: "Digital Commerce 360, 14 Aug 2025", href: "https://www.digitalcommerce360.com/2025/08/14/alibaba-b2b-search-engine-accio-agent/" }, "; ", { text: "Okoone, 10 Oct 2025", href: "https://www.okoone.com/spark/technology-innovation/how-alibabas-new-ai-agent-is-shaking-up-global-sourcing/" }, "; Accio launch: ", { text: "Caixin, 13 Nov 2024", href: "https://www.caixinglobal.com/2024-11-13/alibaba-launches-ai-powered-search-engine-for-international-merchants-102257047.html" }],
  ["Alibaba Smart RFQ: ", { text: "Digital Commerce 360, 16 Sept 2024", href: "https://digitalcommerce360.com/2024/09/16/how-alibaba-com-is-leveraging-ai-to-simplify-sourcing-for-smes" }],
  ["Alchemy Industrial: ", { text: "product page", href: "https://alchemyindustrial.com/ai-battery-system-designer" }, "; ", { text: "Internet Archive, 18 May 2026", href: "http://web.archive.org/web/20260518011036/https://alchemyindustrial.com/ai-battery-system-designer" }],
  ["ETAP: ", { text: "ETAP 2024 release", href: "https://etap.com/company/news/product-release-news/2024/06/26/etap-2024-available-now" }, "; ", { text: "ETAP CoPilot", href: "https://etap.com/product/etap-copilot" }, "; ", { text: "battery sizing", href: "https://etap.com/product/battery-sizing-software" }],
  ["EnerSys: ", { text: "Battery Sizing Program", href: "https://www.enersys.com/en/products/services/planning--engineering/battery-sizing-program/" }],
  ["C&D Technologies: ", { text: "Solution Portal launch", href: "https://cdtechno.com/about-us/news-and-events/launch-of-cd-solution-portal" }, "; ", { text: "quote request", href: "https://cdtechno.com/quote-request/" }],
  ["UPS selectors: ", { text: "Tripp Lite Product Advisor", href: "https://tripplite.eaton.com/video/tripp-lite-product-advisor/851440" }, "; ", { text: "Schneider Electric UPS Selector", href: "https://se.com/us/en/work/products/tools/ups_selector/" }, "; ", { text: "ABB UPS Selector", href: "https://new.abb.com/news/detail/99881/ups-selector-provides-efficient-way-to-find-solutions-for-power-resilience-needs" }],
  ["Anza: ", { text: "launch, PR Newswire", href: "https://www.prnewswire.com/news-releases/borrego-transforms-large-scale-solar-and-energy-storage-procurement-with-official-launch-of-anza-301622660.html" }],
  ["Globality: ", { text: "SiliconANGLE, June 2023", href: "https://siliconangle.com/?p=619183" }, "; Didero: ", { text: "TechCrunch, 12 Feb 2026", href: "https://techcrunch.com/2026/02/12/didero-lands-30m-to-put-manufacturing-procurement-on-agentic-autopilot/" }],
  ["Morreon: ", { text: "pv magazine, 6 Oct 2026", href: "https://www.pv-magazine.com/2026/10/06/german-startup-offers-ai-platform-to-accelerate-battery-storage-engineering/" }],
];
export const HEADING_CHECKED_AGAIN = "Checked again, 4 December 2026";
export const CHECKED_AGAIN_PARAGRAPH = `On 2 and 4 December 2026 we re-read the makers' own pages for the two products in the table that sit closest to eBatt's engineering work: C&D Technologies' Solution Portal on the 2nd and EnerSys's Battery Sizing Program on the 4th. This was a check of two listed products and not a repeat of the search, which is still due by 3 January 2027.`;
export const CHECKED_AGAIN_DETAIL = `Neither page describes a language-model assistant and neither issues a priced quotation, so both products still fail conditions 1 and 2. EnerSys's page lists IEEE 485 sizing reports, rack and cabinet reports and a bill of materials, names no price and leads to a logon screen. C&D's launch notice lists a hydrogen-evolution calculation beside battery sizing, for C&D's own products, which the table above did not record; its quote page connects the engineer with a stocking partner.`;
