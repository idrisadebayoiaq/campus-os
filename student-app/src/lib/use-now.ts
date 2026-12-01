import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

const minuteOf = () => Math.floor(Date.now() / 60_000);

/**
 * The real current date and time (device-local time zone), refreshed every minute and the
 * moment the app comes back to the foreground. Re-renders only when the minute changes.
 */
export function useNow() {
  const [stamp, setStamp] = useState(minuteOf);
  useEffect(() => {
    const tick = () => setStamp(minuteOf());
    tick();
    const id = setInterval(tick, 10_000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") tick();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, []);
  return useMemo(() => new Date(stamp * 60_000), [stamp]);
}
