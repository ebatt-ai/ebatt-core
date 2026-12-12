/**
 * EBATT-534 Sprint 3 — /projects/[id] segment layout. Runs the sign-in and
 * ownership gate ABOVE this segment's loading.tsx / error.tsx boundaries, so an
 * unknown id is a real HTTP 404 and a signed-out open a real 307, decided
 * before any byte streams. See ./load-owned-project.ts.
 */
import { loadOwnedProject } from "./load-owned-project";

export default async function ProjectLayout(props: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}): Promise<React.ReactElement> {
  const { id } = await props.params;
  await loadOwnedProject(id);
  return <>{props.children}</>;
}
