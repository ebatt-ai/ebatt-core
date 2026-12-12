/**
 * EBATT-719 Sprint 5 (spec §4.4): the catalogue review notes the S-02 schedules
 * sheet and the E-01 cabinet/rack elevations print. The rack note moved here
 * verbatim from sheet-composer.ts; the battery caveat is appended from the one
 * wording module (review-caveat.ts). Pure: no I/O, no clock, no randomness.
 */
import { batteryReviewCaveat, type BatteryReviewState } from '../batteries/review-caveat';
import type { RackDrawingInputs } from './project-rack';

/** The catalogue review notes the S-02 and cabinet/rack E-01 sheets print: the rack note
 *  (moved verbatim from sheet-composer.ts:212-219), then the battery caveat. */
export function catalogueReviewNotes(
  rack: RackDrawingInputs | undefined,
  batteryReviewStatus: BatteryReviewState | undefined,
): string[] {
  // Liability gate (PRD §5/§10): a deliverable derived from unreviewed catalog data must
  // say so on the printed E-01 and S-02 sheets, not only in the app.
  const notes =
    rack && rack.reviewStatus !== 'verified'
      ? [
          `Rack catalog data review status: ${rack.reviewStatus} — verify against manufacturer datasheet before construction.`,
        ]
      : [];
  const battery = batteryReviewCaveat(batteryReviewStatus);
  return battery ? [...notes, battery] : notes;
}
