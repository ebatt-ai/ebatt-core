"use client";

/**
 * InviteMemberForm (EBATT-669 Sprint 6) — POST /api/v1/orgs/current/invitations.
 *
 * "Email sent." appears only when the server answered `emailSent: true`; the form never claims
 * a delivery the route did not report (claim ↔ effect). "Owner" is offered only to an owner.
 */
import { useState } from "react";

import { ACCESS_LABEL, ROLE_LABEL } from "./labels";
import { MEMBERSHIP_ROLES, PROJECT_ACCESS_LEVELS } from "@/lib/orgs/types";
import type { MembershipRole, ProjectAccess } from "@/lib/orgs/types";

interface InviteResponse {
  success?: boolean;
  result?: { emailSent?: boolean };
  error?: { message?: unknown };
}

interface InviteMemberFormProps {
  canGrantOwner: boolean;
  onInvited: () => void;
}

interface InviteFormState {
  email: string;
  setEmail: (value: string) => void;
  role: MembershipRole;
  setRole: (value: MembershipRole) => void;
  projectAccess: ProjectAccess;
  setProjectAccess: (value: ProjectAccess) => void;
  roles: MembershipRole[];
  busy: boolean;
  notice: string | null;
  error: string | null;
  submit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}

const FALLBACK_MESSAGE = "Could not save the invitation.";

type InviteOutcome =
  | { ok: true; emailSent: boolean }
  | { ok: false; message: string };

async function postInvitation(input: {
  email: string;
  role: MembershipRole;
  projectAccess: ProjectAccess;
}): Promise<InviteOutcome> {
  try {
    const res = await fetch("/api/v1/orgs/current/invitations", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => null)) as InviteResponse | null;
    if (res.status !== 201 || body?.success !== true) {
      const message = body?.error?.message;
      return { ok: false, message: typeof message === "string" ? message : FALLBACK_MESSAGE };
    }
    return { ok: true, emailSent: body.result?.emailSent === true };
  } catch {
    return { ok: false, message: FALLBACK_MESSAGE };
  }
}

function useInviteForm({ canGrantOwner, onInvited }: InviteMemberFormProps): InviteFormState {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MembershipRole>("member");
  const [projectAccess, setProjectAccess] = useState<ProjectAccess>("own");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const roles = MEMBERSHIP_ROLES.filter((value) => value !== "owner" || canGrantOwner);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    const outcome = await postInvitation({ email, role, projectAccess });
    if (!outcome.ok) {
      setError(outcome.message);
    } else {
      setNotice(
        outcome.emailSent
          ? "Invitation saved. Email sent."
          : `Invitation saved. The email could not be sent; ask them to sign in at ${window.location.origin}/auth/login with this address.`,
      );
      setEmail("");
      onInvited();
    }
    setBusy(false);
  }

  return {
    email,
    setEmail,
    role,
    setRole,
    projectAccess,
    setProjectAccess,
    roles,
    busy,
    notice,
    error,
    submit,
  };
}

function EmailField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor="invite-email" className="block text-sm text-slate-400">
        Email
      </label>
      <input
        id="invite-email"
        type="email"
        required
        autoComplete="off"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
      />
    </div>
  );
}

function RoleField({
  value,
  roles,
  onChange,
}: {
  value: MembershipRole;
  roles: MembershipRole[];
  onChange: (value: MembershipRole) => void;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor="invite-role" className="block text-sm text-slate-400">
        Role
      </label>
      <select
        id="invite-role"
        value={value}
        onChange={(event) => onChange(event.target.value as MembershipRole)}
        className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
      >
        {roles.map((role) => (
          <option key={role} value={role}>
            {ROLE_LABEL[role]}
          </option>
        ))}
      </select>
    </div>
  );
}

function AccessField({
  value,
  onChange,
}: {
  value: ProjectAccess;
  onChange: (value: ProjectAccess) => void;
}): React.ReactElement {
  return (
    <div>
      <label htmlFor="invite-access" className="block text-sm text-slate-400">
        Project access
      </label>
      <select
        id="invite-access"
        value={value}
        onChange={(event) => onChange(event.target.value as ProjectAccess)}
        className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
      >
        {PROJECT_ACCESS_LEVELS.map((level) => (
          <option key={level} value={level}>
            {ACCESS_LABEL[level]}
          </option>
        ))}
      </select>
    </div>
  );
}

function FormMessages({
  notice,
  error,
}: {
  notice: string | null;
  error: string | null;
}): React.ReactElement {
  return (
    <>
      {notice !== null && (
        <p role="status" className="text-sm text-emerald-300">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
    </>
  );
}

export default function InviteMemberForm(props: InviteMemberFormProps): React.ReactElement {
  const form = useInviteForm(props);

  return (
    <form onSubmit={(event) => void form.submit(event)} className="mt-8 max-w-xl space-y-4">
      <h2 className="text-xl font-medium">Invite a member</h2>
      <EmailField value={form.email} onChange={form.setEmail} />
      <RoleField value={form.role} roles={form.roles} onChange={form.setRole} />
      <AccessField value={form.projectAccess} onChange={form.setProjectAccess} />
      <button
        type="submit"
        disabled={form.busy}
        className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        Send invitation
      </button>
      <FormMessages notice={form.notice} error={form.error} />
    </form>
  );
}
