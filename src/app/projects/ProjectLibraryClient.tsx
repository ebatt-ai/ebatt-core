"use client";

import type { UiFlag } from "@/lib/flags/ui-flag";
import LegacyProjectLibraryClient from "./LegacyProjectLibraryClient";
import CosmicProjectLibraryClient from "./CosmicProjectLibraryClient";

interface ProjectLibraryClientProps {
  ui?: UiFlag;
}

export default function ProjectLibraryClient({
  ui = "legacy",
}: ProjectLibraryClientProps): React.ReactElement {
  return ui === "cosmic" ? (
    <CosmicProjectLibraryClient />
  ) : (
    <LegacyProjectLibraryClient />
  );
}
