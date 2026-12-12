/**
 * Interview bank, guides A1–A3 (EBATT-710 Sprint 1, PRD §7.4). Every text is the numbered line of
 * docs/multi-tenancy/01-TENANT-ARCHETYPES.md §5 at 680dd8aa0 — A1 :178-184, A2 :191-196, A3 :203-208 —
 * with the leading list number removed. The list number is not part of the text. Nothing is
 * reworded, shortened or re-punctuated (amendment A3). A3.03 is rev 2: the owner reworded the line on
 * 2026-12-12 so that the public code names no customer; an answer to rev 1 keeps question_rev 1. artefact lines: A1 :185, A2 :197, A3 :209.
 * bank-content.test.ts compares every text with the document and pins its sha256.
 */
import { q, type InterviewGuideMeta, type InterviewQuestionEntry } from "./bank-entry";

export const A1_A3_QUESTIONS: readonly InterviewQuestionEntry[] = [
  q("A1.01", 1, "Where does your product data live today (PIM, PDFs, distributor portals)? Who updates it and how often?"),
  q("A1.02", 1, "Would you maintain your products on a third-party platform if every configurator and RFQ on it used your data? What would make you stop?"),
  q("A1.03", 1, "Show us your current AU/NZ line card. Which distributors are authorised, for which product families, in which regions? Any exclusivity?"),
  q("A1.04", 1, "When a buyer's enquiry could go to you or to your distributor, who should get it? Does project size change that?"),
  q("A1.05", 1, "Who sees your discharge tables and test data today? Any you would not publish?"),
  q("A1.06", 1, "Do you run your own partner portal? What does it do that we could not?"),
  q("A1.07", 1, "Would your engineers or agents query a catalogue API directly? For what?"),
  q("A2.01", 1, "Which brands do you hold, own or have exclusive rights to? Which of those are standby or renewable?"),
  q("A2.02", 1, "How do trade customers get a price today (login, branch, price file)? How many price tiers?"),
  q("A2.03", 1, "Would you publish stock and lead time on products others have listed? Price to everyone, to approved accounts, or never?"),
  q("A2.04", 1, "When an installer sends you a BOM, how do you quote it now, and how long does it take?"),
  q("A2.05", 1, "Do you install, configure, or test? Would you quote services?"),
  q("A2.06", 1, "Which territories do you cover? Do you ship to the Pacific?"),
  q("A3.01", 1, "Walk us through your last standby DC quote: inputs, tools, who priced which part, time taken."),
  q("A3.02", 1, "How often does a system include batteries or parts from a brand you do not distribute? How do you price those today?"),
  q("A3.03", 2, "Would you quote through eBatt if the buyer saw one quote under your name, with your margin hidden from them and your suppliers' prices hidden from your sales staff?"),
  q("A3.04", 1, "Do you include installation, commissioning or battery testing? Who does it?"),
  q("A3.05", 1, "Would you need the configurator to run on your own infrastructure? Would your catalogue still need to reach ebatt.ai buyers?"),
  q("A3.06", 1, "Who on your side should be able to change catalogue rows, prices, and quotes?"),
];

export const A1_A3_GUIDES: readonly InterviewGuideMeta[] = [
  { guideId: "A1", artefacts: "line card, a datasheet set, distributor agreement clause on territory (redacted)." },
  { guideId: "A2", artefacts: "a price-list extract, an RFQ you received and your quote." },
  { guideId: "A3", artefacts: "a real BOM and quote (redacted), a test report." },
];
