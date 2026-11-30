import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useAuth } from "@/src/lib/auth";
import { supabase } from "@/src/lib/supabase";

export type PremiumInfo = {
  active: boolean;
  price: number;
  /** True until the first answer arrives */
  loading: boolean;
  /** True once the server has answered at least once (false while offline), so a failed read never locks a feature */
  known: boolean;
  refresh: () => Promise<void>;
};

const lastKnown = new Map<string, { active: boolean; price: number }>();

/** Whether the signed-in student has active Premium, and what it costs them. Re-reads on screen focus. */
export function usePremium(): PremiumInfo {
  const { user } = useAuth();
  const cached = user ? lastKnown.get(user.id) : undefined;
  const [active, setActive] = useState(cached?.active ?? false);
  const [price, setPrice] = useState(cached?.price ?? 2000);
  const [loading, setLoading] = useState(!cached);
  const [known, setKnown] = useState(Boolean(cached));

  const refresh = useCallback(async () => {
    if (!user) {
      setActive(false);
      setLoading(false);
      return;
    }
    try {
      const { data } = await supabase.rpc("my_premium_state");
      if (data) {
        const s = data as { active?: boolean; price?: number };
        const prev = lastKnown.get(user.id);
        const next = { active: Boolean(s.active), price: typeof s.price === "number" ? s.price : (prev?.price ?? 2000) };
        lastKnown.set(user.id, next);
        setActive(next.active);
        setPrice(next.price);
        setKnown(true);
      }
    } catch {
      /* offline: keep the last answer */
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  return { active, price, loading, known, refresh };
}
