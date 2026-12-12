"use client";

import type { UserRole } from "@/lib/auth/types";

export interface AdminUserSummary {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  role: UserRole;
  domain_type: string;
  signup_date: string;
  last_login: string | null;
  account_status: string;
}

export interface PaginationInfo {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function roleBadgeColor(role: UserRole): string {
  switch (role) {
    case "super_admin":
      return "bg-purple-500/20 text-purple-300 border-purple-500/30";
    case "admin":
      return "bg-blue-500/20 text-blue-300 border-blue-500/30";
    case "expert":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
    default:
      return "bg-slate-500/20 text-slate-300 border-slate-500/30";
  }
}

function formatDate(dateStr: string | null): string {
  if (!dateStr) return "—";
  try {
    return new Date(dateStr).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
}

interface UserTableProps {
  users: AdminUserSummary[];
  currentUserId: string;
  isSuperAdmin: boolean;
  updatingUserId: string | null;
  onRoleChange: (userId: string, newRole: UserRole) => void;
}

export default function UserTable({
  users,
  currentUserId,
  isSuperAdmin,
  updatingUserId,
  onRoleChange,
}: UserTableProps): React.ReactElement {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-700 text-left text-slate-400">
            <th className="px-4 py-2">Email</th>
            <th className="px-4 py-2">Name</th>
            <th className="px-4 py-2">Role</th>
            <th className="px-4 py-2 hidden md:table-cell">Domain Type</th>
            <th className="px-4 py-2 hidden md:table-cell">Signed Up</th>
            <th className="px-4 py-2 hidden lg:table-cell">Last Login</th>
            <th className="px-4 py-2 hidden lg:table-cell">Status</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr
              key={user.id}
              className="border-b border-slate-800 hover:bg-slate-800/50"
            >
              <td className="px-4 py-2 font-mono text-xs">{user.email}</td>
              <td className="px-4 py-2">
                {[user.first_name, user.last_name].filter(Boolean).join(" ") ||
                  "—"}
              </td>
              <td className="px-4 py-2">
                {isSuperAdmin && user.id !== currentUserId ? (
                  <select
                    value={user.role}
                    onChange={(e) =>
                      onRoleChange(user.id, e.target.value as UserRole)
                    }
                    disabled={updatingUserId === user.id}
                    className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-xs text-slate-200 min-h-[44px]"
                  >
                    <option value="user">user</option>
                    <option value="admin">admin</option>
                    <option value="super_admin">super_admin</option>
                    <option value="expert">expert</option>
                  </select>
                ) : (
                  <span
                    className={`text-xs px-2 py-1 rounded border ${roleBadgeColor(user.role)}`}
                  >
                    {user.role}
                    {user.id === currentUserId && " (you)"}
                  </span>
                )}
              </td>
              <td className="px-4 py-2 hidden md:table-cell text-slate-400">
                {user.domain_type}
              </td>
              <td className="px-4 py-2 hidden md:table-cell text-slate-400">
                {formatDate(user.signup_date)}
              </td>
              <td className="px-4 py-2 hidden lg:table-cell text-slate-400">
                {formatDate(user.last_login)}
              </td>
              <td className="px-4 py-2 hidden lg:table-cell text-slate-400">
                {user.account_status}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
