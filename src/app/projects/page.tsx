/**
 * /projects — project library route.
 * Server wrapper; dynamic rendering required (authenticated data).
 * EBATT-212 Sprint 1.
 */
export const dynamic = "force-dynamic";

import { readUiFlag } from "@/lib/flags/ui-flag";
import ProjectLibraryClient from "./ProjectLibraryClient";

export default async function ProjectsPage(): Promise<React.ReactElement> {
  const ui = await readUiFlag();
  return <ProjectLibraryClient ui={ui} />;
}
