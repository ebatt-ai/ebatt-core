"use client";

import type { UiFlag } from "@/lib/flags/ui-flag";
import LegacyBatteryAssistant from "./LegacyBatteryAssistant";
import CosmicBatteryAssistant from "./CosmicBatteryAssistant";

interface BatteryAssistantProps {
  ui?: UiFlag;
}

export default function BatteryAssistant({ ui = "legacy" }: BatteryAssistantProps): React.ReactElement {
  return ui === "cosmic" ? <CosmicBatteryAssistant /> : <LegacyBatteryAssistant />;
}
