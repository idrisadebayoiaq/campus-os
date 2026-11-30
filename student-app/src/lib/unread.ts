import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useAuth } from "@/src/lib/auth";
import { liveChannel, supabase } from "@/src/lib/supabase";

/** Live count of unread chat messages (muted and archived chats excluded). */
export function useUnreadMessageCount(refreshKey?: unknown) {
  const { user } = useAuth();
  const [count, setCount] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!user) {
      setCount(0);
      return;
    }
    const { data, error } = await supabase.rpc("my_unread_message_count");
    if (!error) setCount(typeof data === "number" ? data : Number(data) || 0);
  }, [user]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 400);
  }, [load]);

  useEffect(() => {
    schedule();
  }, [schedule, refreshKey]);

  useEffect(() => {
    if (!user) return;
    const channel = liveChannel(`unread-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, schedule)
      .subscribe();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") schedule();
    });
    return () => {
      sub.remove();
      void supabase.removeChannel(channel);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [user, schedule]);

  return count;
}
