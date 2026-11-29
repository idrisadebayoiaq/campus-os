"use client";

import { useRouter } from "next/navigation";

export function RangeSelect({ days }: { days: number }) {
  const router = useRouter();
  return (
    <select
      value={days}
      onChange={(e) => router.push(`/insights?days=${e.target.value}`)}
      aria-label="Time range"
      className="h-10 rounded-full border border-border bg-bg px-4 text-sm"
    >
      <option value={7}>Last 7 days</option>
      <option value={30}>Last 30 days</option>
      <option value={90}>Last 90 days</option>
    </select>
  );
}
