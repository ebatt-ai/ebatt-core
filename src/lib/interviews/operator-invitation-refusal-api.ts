/**
 * The add-invitations refusal phrases (EBATT-836, IT-04.5, PRD IF-4).
 *
 * A 400 from the invitations route names a row and a zod path; this module turns the path's field
 * name into a plain phrase, keeping "Line N: " because the add form is one line per invitation. It
 * has no dependencies: operator-api.ts re-exports it whole below its IC_S13 anchor, and
 * operator-invitation-refusal-api.test.ts pins that this file has no specifier and no alias.
 */

/** A8: the plain phrase for each invitation row field a 400 can name. */
const INVITATION_FIELD_SENTENCES: Readonly<Record<string, string>> = {
  email: "not a valid email address",
  personName: "not a valid name",
  organisationName: "not a valid organisation name",
  channelRole: "not a valid channel role",
};

/** A 400's row issues as "Line N: phrase", naming the field only, never the value sent.
 * Keeps "Line N: " because the add form is one line per invitation; a path with no third string
 * segment stays "row"; an unmapped third segment keeps today's raw field name. */
export function invitationIssueLines(details: Record<string, unknown>): string[] {
  const issues: unknown[] = Array.isArray(details.issues) ? details.issues : [];
  return issues.flatMap((issue) => {
    const path = typeof issue === "object" && issue !== null ? (issue as { path?: unknown }).path : null;
    if (!Array.isArray(path) || typeof path[1] !== "number") return [];
    const field = typeof path[2] === "string" ? (INVITATION_FIELD_SENTENCES[path[2]] ?? path[2]) : "row";
    return [`Line ${path[1] + 1}: ${field}`];
  });
}
