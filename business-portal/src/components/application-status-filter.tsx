"use client";

import { useRouter } from "next/navigation";

export function ApplicationStatusFilter({ value }: { value: string }) {
  const router = useRouter();
  return (
    <select
      value={value}
      onChange={(e) => router.push(e.target.value === "all" ? "/admin/applications" : `/admin/applications?status=${e.target.value}`)}
      aria-label="Filter applications by status"
      className="h-10 rounded-2xl border border-border bg-bg px-3 text-sm"
    >
      <option value="all">All statuses</option>
      <option value="pending">Needs review</option>
      <option value="needs_changes">Needs changes</option>
      <option value="approved">Approved</option>
      <option value="rejected">Rejected</option>
    </select>
  );
}
