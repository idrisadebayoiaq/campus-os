import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { rpc, timeAgo } from "@/src/lib/community";

/** Colour labels for notes; keys match the check constraint on study_notes.color. */
export const NOTE_COLORS = [
  { key: "violet", label: "Violet", hex: "#8B7CF6" },
  { key: "blue", label: "Blue", hex: "#5B8DEF" },
  { key: "green", label: "Green", hex: "#3FB68B" },
  { key: "amber", label: "Amber", hex: "#E0A33A" },
  { key: "rose", label: "Rose", hex: "#E0607E" },
  { key: "slate", label: "Slate", hex: "#8A8FA3" },
] as const;

export type NoteColor = (typeof NOTE_COLORS)[number]["key"];

export const noteHex = (key?: string | null) => NOTE_COLORS.find((c) => c.key === key)?.hex ?? null;

export type NoteListRow = {
  id: string;
  title: string;
  source_kind: string;
  extracted: boolean;
  char_count: number;
  created_at: string;
  updated_at: string;
  outputs: Record<string, number>;
  pinned: boolean;
  color: string | null;
  preview: string;
  from_feed: boolean;
};

export const isPlain = (kind?: string | null) => kind === "plain";

/** "just now", "5m ago", "2h ago", "3d ago", or a date. */
export function editedAgo(iso?: string | null) {
  const t = timeAgo(iso);
  if (!t) return "";
  return t === "now" ? "just now" : /^\d+[mhd]$/.test(t) ? `${t} ago` : t;
}

/** Untitled plain notes are shown by their first line, like a phone notes app. */
export function noteTitle(n: { title?: string | null; preview?: string | null; body?: string | null }) {
  const title = n.title?.trim();
  if (title) return title;
  const first = (n.body ?? n.preview ?? "")
    .split("\n")
    .map((l) => l.replace(/^\s*[-*] \[[ xX]\]\s*/, "").trim())
    .find(Boolean);
  return first ? first.slice(0, 80) : "Untitled note";
}

export const listNotes = (query?: string) => rpc<NoteListRow[]>("list_study_notes", query?.trim() ? { p_query: query.trim() } : {});

export const savePlainNote = (id: string | null, title: string, body: string) =>
  rpc<{ id: string; updated_at: string; char_count: number }>("save_plain_note", { p_note: id, p_title: title, p_body: body });

export const setNotePinned = (id: string, pinned: boolean) => rpc("set_study_note_pinned", { p_note: id, p_pinned: pinned });

export const setNoteColor = (id: string, color: string | null) => rpc("set_study_note_color", { p_note: id, p_color: color });

export const deleteNote = (id: string) => rpc("delete_study_note", { p_note: id });

/* ------------------------------ checklists ------------------------------ */

const CHECK_LINE = /^(\s*)[-*] \[( |x|X)\] ?(.*)$/;

export type ChecklistItem = { line: number; checked: boolean; text: string };

export function checklistItems(body: string): ChecklistItem[] {
  return body.split("\n").flatMap((l, line) => {
    const m = l.match(CHECK_LINE);
    return m ? [{ line, checked: m[2].toLowerCase() === "x", text: m[3] }] : [];
  });
}

export function toggleChecklistLine(body: string, line: number) {
  const lines = body.split("\n");
  const m = lines[line]?.match(CHECK_LINE);
  if (!m) return body;
  lines[line] = `${m[1]}- [${m[2].toLowerCase() === "x" ? " " : "x"}] ${m[3]}`;
  return lines.join("\n");
}

/** Turns the line under the cursor into a checklist item (or adds a new one at the end). */
export function insertChecklistItem(body: string, cursor: number | null) {
  if (cursor == null || cursor > body.length) {
    const sep = body && !body.endsWith("\n") ? "\n" : "";
    const next = `${body}${sep}- [ ] `;
    return { body: next, cursor: next.length };
  }
  const start = body.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
  const end = body.indexOf("\n", start);
  const line = body.slice(start, end === -1 ? undefined : end);
  if (CHECK_LINE.test(line)) {
    const insertAt = end === -1 ? body.length : end;
    const next = `${body.slice(0, insertAt)}\n- [ ] ${body.slice(insertAt)}`;
    return { body: next, cursor: insertAt + 7 };
  }
  const next = `${body.slice(0, start)}- [ ] ${body.slice(start)}`;
  return { body: next, cursor: cursor + 6 };
}

/* ------------------------------ autosave ------------------------------ */

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/**
 * Draft of one plain note that saves itself: shortly after typing stops, when a field loses focus,
 * when the app goes to the background and when the screen closes. A new note is created on the
 * first save that has some text; a note left completely empty is deleted on close.
 */
export function usePlainNoteDraft(initial: { id: string | null; title: string; body: string }) {
  const [id, setId] = useState(initial.id);
  const [title, setTitleState] = useState(initial.title);
  const [body, setBodyState] = useState(initial.body);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const latest = useRef({ id: initial.id, title: initial.title, body: initial.body });
  const saved = useRef({ title: initial.title, body: initial.body });
  const inflight = useRef<Promise<unknown> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useRef(false);

  const flush = useCallback(async (): Promise<string | null> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    while (inflight.current) await inflight.current.catch(() => undefined);
    const cur = { ...latest.current };
    if (closed.current) return cur.id;
    if (cur.title === saved.current.title && cur.body === saved.current.body) return cur.id;
    if (!cur.id && !cur.title.trim() && !cur.body.trim()) return null;
    setStatus("saving");
    const run = savePlainNote(cur.id, cur.title, cur.body);
    inflight.current = run;
    try {
      const r = await run;
      latest.current.id = r.id;
      saved.current = { title: cur.title, body: cur.body };
      setId(r.id);
      setSavedAt(r.updated_at);
      const dirty = latest.current.title !== cur.title || latest.current.body !== cur.body;
      setStatus(dirty ? "idle" : "saved");
      return r.id;
    } catch {
      setStatus("error");
      if (!closed.current && !timer.current) timer.current = setTimeout(() => void flush(), 5000);
      return cur.id;
    } finally {
      inflight.current = null;
    }
  }, []);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setStatus("idle");
    timer.current = setTimeout(() => void flush(), 900);
  }, [flush]);

  const setTitle = useCallback(
    (v: string) => {
      latest.current.title = v;
      setTitleState(v);
      schedule();
    },
    [schedule],
  );

  const setBody = useCallback(
    (v: string) => {
      latest.current.body = v;
      setBodyState(v);
      schedule();
    },
    [schedule],
  );

  /** Stops saving (the note is being deleted). */
  const discard = useCallback(() => {
    closed.current = true;
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") void flush();
    });
    return () => {
      sub.remove();
      if (closed.current) return;
      const cur = latest.current;
      if (cur.id && !cur.title.trim() && !cur.body.trim()) {
        closed.current = true;
        if (timer.current) clearTimeout(timer.current);
        void deleteNote(cur.id).catch(() => undefined);
      } else {
        void flush();
      }
    };
  }, [flush]);

  return { id, title, body, setTitle, setBody, status, savedAt, flush, discard };
}
