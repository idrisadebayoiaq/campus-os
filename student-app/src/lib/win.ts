export type WinKind = "task" | "assignment" | "goal" | "quiz" | "streak" | "other";
export type WinEvent = { id: number; kind: WinKind; title?: string };

type Listener = (event: WinEvent) => void;

const listeners = new Set<Listener>();
let seq = 0;
let lastAt = 0;

export function onWin(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Plays the small win animation with a wise quote (see WinHost in the root layout).
 * Call it only after the save succeeded. Calls closer than 1.5s apart are ignored.
 */
export function celebrateWin(kind: WinKind = "other", opts?: { title?: string }) {
  const now = Date.now();
  if (now - lastAt < 1500) return;
  lastAt = now;
  seq += 1;
  const event: WinEvent = { id: seq, kind, title: opts?.title };
  listeners.forEach((l) => l(event));
}
