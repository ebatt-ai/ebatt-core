/**
 * Display labels for organisation membership roles and project access levels (EBATT-669 Sprint 6).
 *
 * Shared by OrgMembersClient and InviteMemberForm so the read-only table and the invite form
 * cannot drift apart.
 */
import type { MembershipRole, ProjectAccess } from "@/lib/orgs/types";

export const ROLE_LABEL: Record<MembershipRole, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
};

export const ACCESS_LABEL: Record<ProjectAccess, string> = {
  own: "Own",
  team: "Team",
  all: "All",
};
