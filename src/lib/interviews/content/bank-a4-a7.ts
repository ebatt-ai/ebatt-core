/**
 * Interview bank, guides A4–A7 (EBATT-710 Sprint 1, PRD §7.4). Every text is the numbered line of
 * docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5 at 680dd8aa0 — A4 :215-225, A5 :232-236,
 * A6 :242-244, A7 :250-254 — with the leading list number removed, and for A4.08–A4.11 also the
 * leading (H15)/(OD-38)/(OD-36) marker. Nothing is reworded, shortened or re-punctuated (A3).
 * A4.08–A4.11 entered in set A4@2 (commit 34d977147), so they carry since 2; A4.01–A4.07 are
 * A4@1 (commit 40c6ccaf1). artefact lines: A4 :226, A5 :237, A7 :255; A6 has none, so it is null.
 * bank-content.test.ts compares every text with the document and pins its sha256.
 */
import { q, type InterviewGuideMeta, type InterviewQuestionEntry } from "./bank-entry";

export const A4_A7_QUESTIONS: readonly InterviewQuestionEntry[] = [
  q("A4.01", 1, "From first call to signed quote: steps, days, unpaid hours."),
  q("A4.02", 1, "Which design and quoting tool do you use (OpenSolar, Pylon, spreadsheet)? What would you never give up in it?"),
  q("A4.03", 1, "Where do your leads come from? What does a bad lead cost you?"),
  q("A4.04", 1, "Where do you buy equipment? How do you get prices: portal, rep, price file?"),
  q("A4.05", 1, "How do you set a fixed installed price: cost-plus, per kW, per job type? What makes you re-quote?"),
  q("A4.06", 1, "Would a pre-sized design from a customer's calculator help you or annoy you?"),
  q("A4.07", 1, "Do you sell maintenance or monitoring contracts?"),
  q("A4.08", 1, "Would you publish three standard packages for your area, with a fixed parts list and an indicative installed price, if each brought you qualified quote requests? What would stop you?", 2),
  q("A4.09", 1, "When you size an off-grid system, what method do you follow: AS/NZS 4509.2, a supplier's tool, your own spreadsheet? Which month do you design for, and how many days of autonomy do you quote?", 2),
  q("A4.10", 1, "If a package carried a badge saying an independent tool had checked its claim (say \"300 W for 6 hours a day, 2 days without sun, in June\"), what would that check need to show before you would trust it or put your name beside it? Would array tilt, direction and shading have to be stated?", 2),
  q("A4.11", 1, "When a design tool gives you a battery or inverter figure, how do you check it? Has wrong catalogue data ever cost you a job or a call-out?", 2),
  q("A5.01", 1, "For your last AU C&I or utility project: who designed, who did grid studies, who commissioned, who held the warranty?"),
  q("A5.02", 1, "Which engineering work do you deliver from China, which locally, which through partners?"),
  q("A5.03", 1, "How do you find local EPC or installation partners today?"),
  q("A5.04", 1, "What compliance artefacts does an AU buyer ask you for (AS/NZS 5139, 4777.2, CEC listing, cyber)?"),
  q("A5.05", 1, "Would you bid on buyer RFQs published on a platform? What volume or project size is worth your time?"),
  q("A6.01", 1, "When you finish a design, how does it reach suppliers? Do you run the tender?"),
  q("A6.02", 1, "Would you issue an RFQ from eBatt to several primes and compare? What would stop you?"),
  q("A6.03", 1, "Do clients ask you for vendor-neutral specifications? How do you prove neutrality?"),
  q("A7.01", 1, "How do you buy a standby DC system today: panel supplier, tender, framework agreement?"),
  q("A7.02", 1, "Do you want one contract for equipment + install + commissioning + maintenance, or separate ones?"),
  q("A7.03", 1, "What makes a quote \"firm\" for you (validity, delivery, warranty holder, LDs)?"),
  q("A7.04", 1, "Would you accept a quote assembled by one prime from several suppliers' products, if every line showed its brand and authorisation status?"),
  q("A7.05", 1, "Who on your side approves, and do they need to see supplier names?"),
];

export const A4_A7_GUIDES: readonly InterviewGuideMeta[] = [
  { guideId: "A4", artefacts: "a recent proposal (redacted), a supplier price page, one off-grid sizing calculation (redacted)." },
  { guideId: "A5", artefacts: "a scope-of-supply document, a commissioning checklist." },
  { guideId: "A6", artefacts: null },
  { guideId: "A7", artefacts: "a tender template or framework schedule." },
];
