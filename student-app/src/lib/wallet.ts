import { supabase } from "@/src/lib/supabase";

export const OS_BANK = "OS Wallet";

export type WalletAccount = {
  verified: boolean;
  account_number: string | null;
  account_name: string;
  bank_name: string;
  min: number;
  max: number;
  daily_max: number;
  sent_today: number;
};

export type Beneficiary = { account_number: string; account_name: string; last_sent?: string };

export async function loadWalletAccount(): Promise<WalletAccount | null> {
  const { data } = await supabase.rpc("my_wallet_account");
  if (!data) return null;
  const d = data as Record<string, unknown>;
  return {
    verified: !!d.verified,
    account_number: (d.account_number as string | null) ?? null,
    account_name: String(d.account_name ?? ""),
    bank_name: String(d.bank_name ?? OS_BANK),
    min: Number(d.min ?? 50),
    max: Number(d.max ?? 100000),
    daily_max: Number(d.daily_max ?? 200000),
    sent_today: Number(d.sent_today ?? 0),
  };
}

export async function walletBalance(userId: string) {
  const { data } = await supabase.from("wallets").select("balance").eq("user_id", userId).maybeSingle();
  return Number(data?.balance ?? 0);
}

/** 1234567890 → "123 456 7890" */
export function formatAccount(n: string | null | undefined) {
  const d = (n ?? "").replace(/\D/g, "");
  if (d.length !== 10) return d;
  return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
}

export function titleName(name: string) {
  return name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
