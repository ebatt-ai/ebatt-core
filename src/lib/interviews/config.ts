/**
 * Interview-capture routing config (EBATT-710 Sprint 4, PRD §7.3, §9.1). `schema/config.json`
 * `$defs.interviewCapture` is the documented source of truth; the frozen constant below mirrors it so
 * the Worker never imports the config document (the src/lib/dc-systems/match-types.ts pattern).
 * config.test.ts fails if the two disagree, so an edit to either side lands in the same commit.
 *
 * The role-and-sector table is PRD §9.1's draft under open owner ruling R-7, not the owner's final
 * mapping; amendment A1 makes it contentStatus "draft" and forbids changing a cell. How a role plus
 * sectors resolves to guides is Sprint 5's guide-resolver.ts, not this module.
 */
import type { InterviewBankGuideId } from "./content/bank-entry";
import {
  INTERVIEW_CHANNEL_ROLES, INTERVIEW_SECTORS, type InterviewChannelRole, type InterviewSector,
} from "./vocab";

type SectorRow = Readonly<Record<InterviewSector, InterviewBankGuideId>>;
type SevenGuides = readonly [
  InterviewBankGuideId, InterviewBankGuideId, InterviewBankGuideId, InterviewBankGuideId,
  InterviewBankGuideId, InterviewBankGuideId, InterviewBankGuideId,
];

/** The table's wording status (amendment A1): draft under open ruling R-7 until the owner approves it. */
export type InterviewCaptureContentStatus = "draft" | "owner_approved";
export const INTERVIEW_CAPTURE_CONTENT_STATUS = "draft" satisfies InterviewCaptureContentStatus;

/** Cells in INTERVIEW_SECTORS order: telecom, utility, data centre, industrial, solar/hybrid, off-grid, grid-scale. */
function row(guides: SevenGuides): SectorRow {
  const entries = INTERVIEW_SECTORS.map((sector, index) => [sector, guides[index]] as const);
  return Object.freeze(Object.fromEntries(entries)) as SectorRow;
}

/** Mirrors schema/config.json $defs.interviewCapture (PRD §7.3, §9.1 draft, R-7 open); config.test.ts pins both. */
export const INTERVIEW_CAPTURE_CONFIG = Object.freeze({
  sectors: INTERVIEW_SECTORS,
  channelRoles: INTERVIEW_CHANNEL_ROLES,
  roleOwnGuide: Object.freeze({
    oem_publisher: "A1", distributor: "A2", integrator: "A3", installer: "A4",
    bess_oem: "A5", specifier: "A6", buyer: "A7",
  } as const satisfies Record<InterviewChannelRole, InterviewBankGuideId>),
  roleSectorGuides: Object.freeze({
    oem_publisher: row(["A1", "A1", "A1", "A1", "A1", "A1", "A5"]),
    distributor: row(["A2", "A2", "A2", "A2", "A2", "A2", "A2"]),
    integrator: row(["A3", "A3", "A3", "A3", "A4", "A4", "A3"]),
    installer: row(["A4", "A4", "A4", "A4", "A4", "A4", "A4"]),
    bess_oem: row(["A5", "A5", "A5", "A5", "A5", "A5", "A5"]),
    specifier: row(["A6", "A6", "A6", "A6", "A6", "A6", "A6"]),
    buyer: row(["A7", "A7", "A7", "A7", "A7", "A7", "A7"]),
  } satisfies Record<InterviewChannelRole, SectorRow>),
  maxGuidesPerRespondent: 2,
  contentStatus: INTERVIEW_CAPTURE_CONTENT_STATUS,
});
