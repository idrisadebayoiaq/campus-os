import { rpc } from "@/src/lib/community";
import { supabase } from "@/src/lib/supabase";

export type StreakDay = { day: number; reward: number; done: boolean; today: boolean };

export type StreakStatus = {
  eligible: boolean;
  streak: number;
  longest: number;
  claimed_today: boolean;
  claimable: boolean;
  next_day: number;
  next_reward: number;
  next_at: string;
  freeze_will_save: boolean;
  at_risk: boolean;
  days: StreakDay[];
  balance: number;
  freezes: number;
  total_earned: number;
  moved_today: number;
  move_daily_max: number;
  reminders: boolean;
};

export type StreakClaim = {
  reward: number;
  day: number;
  streak: number;
  balance: number;
  freezes: number;
  used_freeze: boolean;
  got_freeze: boolean;
};

export type StreakEntry = {
  id: string;
  kind: "claim" | "freeze" | "convert" | "spend" | "withdraw" | "adjust";
  amount: number;
  balance_after: number;
  day_no: number | null;
  note: string | null;
  created_at: string;
};

const num = (v: unknown) => Number(v ?? 0);

export async function loadStreak(): Promise<StreakStatus | null> {
  const { data, error } = await supabase.rpc("streak_status");
  if (error || !data) return null;
  const d = data as Record<string, unknown>;
  return {
    eligible: !!d.eligible,
    streak: num(d.streak),
    longest: num(d.longest),
    claimed_today: !!d.claimed_today,
    claimable: !!d.claimable,
    next_day: num(d.next_day),
    next_reward: num(d.next_reward),
    next_at: String(d.next_at ?? ""),
    freeze_will_save: !!d.freeze_will_save,
    at_risk: !!d.at_risk,
    days: ((d.days ?? []) as Record<string, unknown>[]).map((x) => ({ day: num(x.day), reward: num(x.reward), done: !!x.done, today: !!x.today })),
    balance: num(d.balance),
    freezes: num(d.freezes),
    total_earned: num(d.total_earned),
    moved_today: num(d.moved_today),
    move_daily_max: num(d.move_daily_max),
    reminders: d.reminders !== false,
  };
}

/** Streak money the server will add on top of the wallet when a purchase is short. */
export async function streakBalance(userId: string) {
  const { data } = await supabase.from("streak_state").select("streak_balance").eq("user_id", userId).maybeSingle();
  return Number(data?.streak_balance ?? 0);
}

/** Streak money used for a payment (0 when none). */
export async function streakPaid(refType: string, refId: string) {
  const { data } = await supabase.rpc("my_streak_paid", { p_ref_type: refType, p_ref_id: refId });
  return Number(data ?? 0);
}

export const claimStreak = () => rpc<StreakClaim>("claim_streak");

export const moveStreakToWallet = (amount?: number) =>
  rpc<{ moved: number; streak_balance: number; wallet_balance: number }>("streak_move_to_wallet", amount ? { p_amount: amount } : {});

export const streakHistory = (limit = 20) => rpc<StreakEntry[]>("streak_history", { p_limit: limit });

export const setStreakReminders = (on: boolean) => rpc<boolean>("set_streak_reminders", { p_on: on });

/** "5h 12m" until the given time. */
export function countdown(iso: string, now = Date.now()) {
  const ms = Math.max(0, new Date(iso).getTime() - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (h > 0) return `${h}h ${m}m`;
  const s = Math.floor((ms % 60_000) / 1000);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
