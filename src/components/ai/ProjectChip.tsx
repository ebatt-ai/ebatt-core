"use client";

/**
 * ProjectChip — chat-header chip. Thin wrapper around ProjectSwitcher.
 * Variant `chat` preserves legacy behaviour (Clear active project footer,
 * data-testids `project-chip` and `project-chip-empty`). Original
 * single-file implementation lived here; moved to ProjectSwitcher as
 * part of EBATT-212 Sprint 2 so the same dropdown can power the new
 * global top-nav chip.
 */

import ProjectSwitcher from "@/components/project-library/ProjectSwitcher";

export default function ProjectChip(): React.ReactElement {
  return <ProjectSwitcher variant="chat" />;
}
