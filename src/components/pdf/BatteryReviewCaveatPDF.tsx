import React from "react";
import { View, Text } from "@react-pdf/renderer";
import { reportStyles } from "@/lib/reports/styles";
import { batteryReviewCaveat, type BatteryReviewState } from "@/lib/batteries/review-caveat";

/**
 * EBATT-719 Sprint 2 (spec §4.5): the DV-8 caveat in the warning box the SDS report
 * already uses. Renders nothing for a verified battery, and nothing when the caller
 * supplies no state (a legacy caller that never set the key).
 */
export function BatteryReviewCaveatPDF({
  state,
}: {
  state?: BatteryReviewState | null;
}): React.ReactElement | null {
  const caveat = batteryReviewCaveat(state);
  if (!caveat) return null;
  return (
    <View style={reportStyles.warningBox} wrap={false}>
      <Text style={[reportStyles.text, { fontSize: 9 }]}>{caveat}</Text>
    </View>
  );
}
