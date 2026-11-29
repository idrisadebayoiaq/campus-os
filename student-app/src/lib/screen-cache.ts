import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef } from "react";
import { onBeforeSignOut } from "@/src/lib/auth";

/**
 * What each screen showed last time, so reopening it draws at once while fresh data loads
 * in the background. Memory lasts for the app session; `persist` also keeps it across launches.
 * Keys must include the user id so accounts never see each other's data.
 */
const memory = new Map<string, unknown>();
const PREFIX = "campusos.screen.v1.";

export function recall<T>(key: string | null | undefined): T | undefined {
  return key ? (memory.get(key) as T | undefined) : undefined;
}

export function remember<T>(key: string | null | undefined, value: T, persist = false) {
  if (!key) return;
  memory.set(key, value);
  if (persist) void AsyncStorage.setItem(PREFIX + key, JSON.stringify(value)).catch(() => undefined);
}

export function forget(key: string | null | undefined) {
  if (!key) return;
  memory.delete(key);
  void AsyncStorage.removeItem(PREFIX + key).catch(() => undefined);
}

/** Drops every saved screen. */
export async function forgetAllScreens() {
  memory.clear();
  await AsyncStorage.getAllKeys()
    .then((keys) => AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(PREFIX))))
    .catch(() => undefined);
}

onBeforeSignOut(forgetAllScreens);

/**
 * After a cold start the memory copy is empty: this reads the saved copy once and hands it to
 * `apply` (only if the network hasn't answered first, which the caller signals with `stillLoading`).
 */
export function useRestoreScreen<T>(key: string | null | undefined, stillLoading: boolean, apply: (saved: T) => void) {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const loadingRef = useRef(stillLoading);
  loadingRef.current = stillLoading;
  useEffect(() => {
    if (!key || memory.has(key) || !loadingRef.current) return;
    let cancelled = false;
    void AsyncStorage.getItem(PREFIX + key)
      .then((raw) => {
        if (cancelled || !raw || !loadingRef.current) return;
        const saved = JSON.parse(raw) as T;
        memory.set(key, saved);
        applyRef.current(saved);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);
}
