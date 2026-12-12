/**
 * Project type → selection-engine application type (EBATT-936).
 *
 * A pure leaf module so the held-input wrapper and the recommendation tool can
 * share it without the wrapper importing `recommendation-tools.ts` (which now
 * reaches the EBATT-923 readiness chain and, through it, `server-only`).
 *
 * NO `import "server-only"` here: `project-held-inputs.ts` deliberately stays
 * free of server-only chains so the §8.A probes can import it under tsx
 * (EBATT-542 plan F2).
 */

/** Map a project type to the selection engine's application type. */
export function mapProjectTypeToApplication(projectType: string): string | undefined {
  const mapping: Record<string, string> = {
    substation: "substation",
    telecom: "telecom",
    ups: "ups",
    data_center: "ups",
    industrial: "industrial",
    renewable: "renewable",
  };
  return mapping[projectType];
}
