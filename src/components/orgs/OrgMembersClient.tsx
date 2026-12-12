"use client";

/**
 * OrgMembersClient (EBATT-669 Sprint 6) — the /org page's read-only view of the acting business
 * organisation: its members, its pending invitations, and the invite form. The section and its
 * heading render on every state, including the server pass before the fetch (RA-669s).
 *
 * There are no per-row controls: member role/access changes, removal and invitation revocation
 * are deferred to MT_P1B_S1B (sprint A6). The API still enforces every rule server-side.
 */
import { useCallback, useEffect, useState } from "react";

import InviteMemberForm from "./InviteMemberForm";
import { ACCESS_LABEL, ROLE_LABEL } from "./labels";
import type {
  MembershipRole,
  OrgInvitationView,
  OrgMemberView,
  OrgSummary,
} from "@/lib/orgs/types";

interface MembersBody {
  success?: boolean;
  result?: { org?: OrgSummary; members?: OrgMemberView[]; invitations?: OrgInvitationView[] };
  error?: { message?: unknown };
}

interface CurrentBody {
  success?: boolean;
  result?: { membershipRole?: MembershipRole | null };
}

type PageState =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | {
      kind: "ready";
      org: OrgSummary;
      members: OrgMemberView[];
      invitations: OrgInvitationView[];
      viewerRole: MembershipRole | null;
    };

const FALLBACK_MESSAGE = "Could not load the members list.";

function messageOf(body: { error?: { message?: unknown } } | null): string | null {
  const message = body?.error?.message;
  return typeof message === "string" ? message : null;
}

/** The display name, falling back to the email when both name parts are null/blank. */
function displayName(member: OrgMemberView): string {
  const name = [member.firstName, member.lastName].filter(Boolean).join(" ").trim();
  return name.length > 0 ? name : member.email;
}

function MemberRow({ member }: { member: OrgMemberView }): React.ReactElement {
  return (
    <tr className="border-t border-slate-700">
      <td className="px-3 py-2">{displayName(member)}</td>
      <td className="px-3 py-2">{member.email}</td>
      <td className="px-3 py-2">{ROLE_LABEL[member.role]}</td>
      <td className="px-3 py-2">{ACCESS_LABEL[member.projectAccess]}</td>
      <td className="px-3 py-2">{member.joinedAt.slice(0, 10)}</td>
    </tr>
  );
}

function InvitationRow({ invitation }: { invitation: OrgInvitationView }): React.ReactElement {
  return (
    <tr className="border-t border-slate-700">
      <td className="px-3 py-2">{invitation.email}</td>
      <td className="px-3 py-2">{ROLE_LABEL[invitation.role]}</td>
      <td className="px-3 py-2">{ACCESS_LABEL[invitation.projectAccess]}</td>
      <td className="px-3 py-2">
        {invitation.expired ? "Expired" : invitation.expiresAt.slice(0, 10)}
      </td>
    </tr>
  );
}

async function fetchMembersPage(): Promise<PageState> {
  try {
    const [membersRes, currentRes] = await Promise.all([
      fetch("/api/v1/orgs/current/members", { credentials: "include", cache: "no-store" }),
      fetch("/api/v1/orgs/current", { credentials: "include", cache: "no-store" }),
    ]);
    const membersBody = (await membersRes.json().catch(() => null)) as MembersBody | null;
    const result = membersBody?.result;
    if (!membersRes.ok || membersBody?.success !== true || !result?.org) {
      return { kind: "denied", message: messageOf(membersBody) ?? FALLBACK_MESSAGE };
    }
    let viewerRole: MembershipRole | null = null;
    if (currentRes.ok) {
      const currentBody = (await currentRes.json().catch(() => null)) as CurrentBody | null;
      viewerRole = currentBody?.result?.membershipRole ?? null;
    }
    return {
      kind: "ready",
      org: result.org,
      members: result.members ?? [],
      invitations: result.invitations ?? [],
      viewerRole,
    };
  } catch {
    return { kind: "denied", message: FALLBACK_MESSAGE };
  }
}

function MembersTable({
  org,
  members,
}: {
  org: OrgSummary;
  members: OrgMemberView[];
}): React.ReactElement {
  return (
    <table className="mt-4 w-full text-left text-sm">
      <caption className="pb-2 text-left text-slate-400">Members of {org.name}</caption>
      <thead>
        <tr className="text-slate-400">
          <th scope="col" className="px-3 py-2">Name</th>
          <th scope="col" className="px-3 py-2">Email</th>
          <th scope="col" className="px-3 py-2">Role</th>
          <th scope="col" className="px-3 py-2">Project access</th>
          <th scope="col" className="px-3 py-2">Joined</th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => (
          <MemberRow key={member.userId} member={member} />
        ))}
      </tbody>
    </table>
  );
}

function InvitationsSection({
  invitations,
}: {
  invitations: OrgInvitationView[];
}): React.ReactElement {
  if (invitations.length === 0) {
    return <p className="mt-4 text-slate-400">No pending invitations.</p>;
  }
  return (
    <table className="mt-4 w-full text-left text-sm">
      <caption className="pb-2 text-left text-slate-400">Pending invitations</caption>
      <thead>
        <tr className="text-slate-400">
          <th scope="col" className="px-3 py-2">Email</th>
          <th scope="col" className="px-3 py-2">Role</th>
          <th scope="col" className="px-3 py-2">Project access</th>
          <th scope="col" className="px-3 py-2">Expires</th>
        </tr>
      </thead>
      <tbody>
        {invitations.map((invitation) => (
          <InvitationRow key={invitation.id} invitation={invitation} />
        ))}
      </tbody>
    </table>
  );
}

function ReadyPanel({
  org,
  members,
  invitations,
  viewerRole,
  onInvited,
}: {
  org: OrgSummary;
  members: OrgMemberView[];
  invitations: OrgInvitationView[];
  viewerRole: MembershipRole | null;
  onInvited: () => void;
}): React.ReactElement {
  return (
    <>
      <h2 className="mt-4 text-xl font-medium">{org.name}</h2>
      <MembersTable org={org} members={members} />
      <InvitationsSection invitations={invitations} />
      <InviteMemberForm canGrantOwner={viewerRole === "owner"} onInvited={onInvited} />
    </>
  );
}

export default function OrgMembersClient(): React.ReactElement {
  const [state, setState] = useState<PageState>({ kind: "loading" });

  const load = useCallback(async (): Promise<void> => {
    setState(await fetchMembersPage());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section
      data-testid="org-members-page"
      aria-labelledby="org-members-heading"
      className="mx-auto max-w-5xl px-4 py-8 text-slate-200"
    >
      <h1 id="org-members-heading" className="text-2xl font-semibold">
        Members
      </h1>
      {state.kind === "loading" && <p className="mt-4 text-slate-400">Loading…</p>}
      {state.kind === "denied" && (
        <p role="alert" className="mt-4 text-red-300">
          {state.message}
        </p>
      )}
      {state.kind === "ready" && (
        <ReadyPanel
          org={state.org}
          members={state.members}
          invitations={state.invitations}
          viewerRole={state.viewerRole}
          onInvited={() => void load()}
        />
      )}
    </section>
  );
}
