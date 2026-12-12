/**
 * Role-plus-sectors → guides (EBATT-710 Sprint 5, PRD §7.5 step 4, §9.1). Reads the frozen mirror of
 * schema/config.json $defs.interviewCapture (R-7 draft, amendment A1); no route calls this yet — the
 * respondent route is IC_S5. "The role's own guide is listed first only when a picked sector maps to
 * it; it is not added otherwise" is the spec author's reading of PRD §7.5 step 4 and is provisional
 * under open owner ruling R-7 (amendment A2).
 */
import { INTERVIEW_CAPTURE_CONFIG } from "./config";
import type { InterviewBankGuideId } from "./content/bank-entry";
import { INTERVIEW_SECTORS, type InterviewChannelRole, type InterviewSector } from "./vocab";

/**
 * PRD §7.5 step 4, §9.1: the distinct guides over the picked sectors, the role's own guide first
 * when it is among them, at most maxGuidesPerRespondent. "Other" alone → the role's own guide.
 * No sector and no other → [] (IC_S5 refuses that body before calling this).
 */
export function resolveGuides(
  role: InterviewChannelRole,
  sectors: readonly InterviewSector[],
  hasOther: boolean,
): InterviewBankGuideId[] {
  const own = INTERVIEW_CAPTURE_CONFIG.roleOwnGuide[role];
  const picked = INTERVIEW_SECTORS.filter((sector) => sectors.includes(sector));
  if (picked.length === 0) return hasOther ? [own] : [];
  const distinct = [...new Set(picked.map((sector) => INTERVIEW_CAPTURE_CONFIG.roleSectorGuides[role][sector]))];
  const ordered = distinct.includes(own) ? [own, ...distinct.filter((guide) => guide !== own)] : distinct;
  return ordered.slice(0, INTERVIEW_CAPTURE_CONFIG.maxGuidesPerRespondent);
}
