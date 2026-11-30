import type { Ionicons } from "@expo/vector-icons";
import { supabase } from "@/src/lib/supabase";

export type FeedKind = "tip" | "topic" | "question";

export type FeedCard = {
  id: string;
  kind: FeedKind;
  title: string;
  summary: string;
  scope_label: string;
  created_at: string;
  has_detail: boolean;
  saved: boolean;
};

export type FeedItem = {
  id: string;
  kind: FeedKind;
  title: string;
  summary: string;
  answer: string | null;
  detail_md: string | null;
  scope_label: string;
  created_at: string;
  note_id: string | null;
};

export const KIND_META: Record<FeedKind, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  tip: { label: "Tip", icon: "bulb-outline" },
  topic: { label: "Topic", icon: "book-outline" },
  question: { label: "Q&A", icon: "help-circle-outline" },
};

export async function listStudyFeed(limit = 6): Promise<FeedCard[]> {
  const { data, error } = await supabase.rpc("my_study_feed", { p_limit: limit });
  if (error) throw new Error(error.message);
  return (data as FeedCard[] | null) ?? [];
}

export async function getStudyFeedItem(id: string): Promise<FeedItem> {
  const { data, error } = await supabase.rpc("study_feed_item", { p_id: id });
  if (error) throw new Error(error.message || "Not found");
  return data as FeedItem;
}

/** Asks the AI for the full guide (written once, then stored for everyone). */
export async function loadStudyFeedDetail(id: string): Promise<FeedItem> {
  const { data, error } = await supabase.functions.invoke("study-feed", { body: { action: "detail", id } });
  if (error) {
    let message = "AI is busy. Try again in a moment.";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const j = await ctx.json();
        if (j?.error) message = String(j.error);
      }
    } catch {
      // keep default
    }
    throw new Error(message);
  }
  return (data as { item: FeedItem }).item;
}

/** Saves the item as a study note and returns the note id. */
export async function saveStudyFeedItem(id: string): Promise<string> {
  const { data, error } = await supabase.rpc("save_study_feed_item", { p_id: id });
  if (error) throw new Error(error.message || "Couldn't save");
  return data as string;
}
