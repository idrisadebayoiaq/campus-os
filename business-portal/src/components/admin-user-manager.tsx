"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type AdminUserRow = {
  id: string;
  email: string;
  full_name: string | null;
  created_at: string;
  roles: string[];
};

const ASSIGNABLE = ["admin", "moderator", "support", "provider", "vendor", "lecturer", "school_admin"] as const;

export function AdminUserManager({
  users,
  currentUserId,
  canManage,
}: {
  users: AdminUserRow[];
  currentUserId: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function setRole(userId: string, role: string, grant: boolean) {
    setBusy(`${userId}:${role}`);
    setError(null);
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("admin_set_user_role", {
      target: userId,
      new_role: role,
      grant_role: grant,
    });
    setBusy(null);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    if (grant) {
      setSelected((prev) => ({ ...prev, [userId]: "" }));
    }
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p className="rounded-2xl border border-danger/30 bg-surface px-4 py-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
        {users.map((u) => {
          const available = ASSIGNABLE.filter((r) => !u.roles.includes(r));
          const pick = selected[u.id] ?? available[0] ?? "";
          return (
            <div key={u.id} className="space-y-3 px-4 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {u.full_name || u.email}
                    {u.id === currentUserId ? (
                      <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold">
                        You
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-muted">{u.email}</p>
                </div>
                <p className="text-xs text-muted">
                  Joined {new Date(u.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {u.roles.length ? (
                  u.roles.map((role) => {
                    const locked = !canManage || (role === "admin" && u.id === currentUserId);
                    return (
                      <span
                        key={role}
                        className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold"
                      >
                        <span className="capitalize">{role.replace("_", " ")}</span>
                        {!locked ? (
                          <button
                            type="button"
                            aria-label={`Remove ${role}`}
                            disabled={busy === `${u.id}:${role}`}
                            onClick={() => void setRole(u.id, role, false)}
                            className="text-muted hover:text-danger disabled:opacity-50"
                          >
                            ×
                          </button>
                        ) : null}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-xs text-muted">No roles</span>
                )}
                {canManage && available.length ? (
                  <div className="ml-auto flex items-center gap-2">
                    <select
                      aria-label={`Add role for ${u.email}`}
                      value={pick}
                      onChange={(e) => setSelected((prev) => ({ ...prev, [u.id]: e.target.value }))}
                      className="h-9 rounded-2xl border border-border bg-bg px-3 text-xs"
                    >
                      {available.map((role) => (
                        <option key={role} value={role}>
                          {role.replace("_", " ")}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="secondary"
                      className="!h-9 !px-3 text-xs"
                      disabled={!pick || busy === `${u.id}:${pick}`}
                      onClick={() => pick && void setRole(u.id, pick, true)}
                    >
                      {busy === `${u.id}:${pick}` ? "Adding…" : "Add role"}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
