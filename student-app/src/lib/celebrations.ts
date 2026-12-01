import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Ionicons } from "@expo/vector-icons";
import { rpc } from "@/src/lib/community";
import { supabase } from "@/src/lib/supabase";

export type CelebrationKind =
  | "matriculation"
  | "graduation"
  | "birthday"
  | "convocation"
  | "custom"
  | "exam_day"
  | "results_day"
  | "admission"
  | "festival";
/** crescent / christmas / easter belong to the automatic festival greetings. */
export type CelebrationTheme = "confetti" | "fireworks" | "gown" | "stars" | "crescent" | "christmas" | "easter";

export const KINDS: { value: CelebrationKind; label: string; emoji: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: "matriculation", label: "Matriculation", emoji: "\u{1F31F}", icon: "ribbon-outline" },
  { value: "graduation", label: "Graduation", emoji: "\u{1F393}", icon: "school-outline" },
  { value: "convocation", label: "Convocation", emoji: "\u{1F393}", icon: "trophy-outline" },
  { value: "birthday", label: "Birthday", emoji: "\u{1F382}", icon: "gift-outline" },
  { value: "exam_day", label: "Exam day", emoji: "\u{1F4DD}", icon: "create-outline" },
  { value: "results_day", label: "Results day", emoji: "\u{1F3C6}", icon: "trophy-outline" },
  { value: "admission", label: "Admission", emoji: "\u{1F3EB}", icon: "school-outline" },
  { value: "custom", label: "Other event", emoji: "\u{1F389}", icon: "sparkles-outline" },
];

/** What an exam candidate can celebrate before they are admitted. */
export const PREP_KINDS: CelebrationKind[] = ["exam_day", "results_day", "admission", "birthday", "custom"];

export const kindMeta = (kind: string) => KINDS.find((k) => k.value === kind) ?? KINDS[KINDS.length - 1];

export const THEMES: { value: CelebrationTheme; label: string }[] = [
  { value: "confetti", label: "Confetti and balloons" },
  { value: "fireworks", label: "Fireworks" },
  { value: "gown", label: "Caps and gowns" },
  { value: "stars", label: "Stars" },
];

export type TodayCelebration = {
  id: string;
  kind: CelebrationKind;
  title: string;
  message: string | null;
  theme: CelebrationTheme;
  event_date: string;
  from_school: boolean;
  school_name: string | null;
  first_name: string;
  avatar_url: string | null;
  years: number;
  /** Set for automatic festival greetings ("Eid Mubarak, Aisha!"). */
  headline?: string | null;
  emoji?: string | null;
};

export type MyCelebration = {
  id: string;
  kind: CelebrationKind;
  title: string;
  message: string | null;
  theme: CelebrationTheme;
  event_date: string;
  mine: boolean;
  from_school: boolean;
  school_name: string | null;
  days_until: number;
};

/**
 * Today's popups. Festival greetings (New Year, Eid, Christmas...) are created for the signed-in
 * student by the server, so ask it to make sure today's exist first; failing there never blocks the rest.
 */
export async function fetchTodayCelebrations() {
  try {
    await rpc("my_festivals_today");
  } catch {
    // Older server or offline: the normal list still loads below.
  }
  return rpc<TodayCelebration[]>("todays_celebrations");
}
export const markCelebrationSeen = (id: string) => rpc("mark_celebration_seen", { p_id: id });
export const fetchMyCelebrations = () => rpc<MyCelebration[]>("my_celebrations");

export function headlineFor(kind: string, name: string) {
  switch (kind) {
    case "matriculation":
      return `Welcome to campus, ${name}!`;
    case "birthday":
      return `Happy birthday, ${name}!`;
    case "exam_day":
      return `Good luck today, ${name}!`;
    case "results_day":
      return `Results day, ${name}!`;
    case "custom":
      return `Today is yours, ${name}!`;
    default:
      return `Congratulations, ${name}!`;
  }
}

export function defaultMessage(kind: string) {
  switch (kind) {
    case "matriculation":
      return "Welcome to the family. Your story starts today.";
    case "graduation":
      return "You did it. Every late night was worth it.";
    case "convocation":
      return "A big day for you. Wear that gown with pride.";
    case "birthday":
      return "Another year of you. Make it a good one.";
    case "exam_day":
      return "You prepared for this. Read every question twice. You've got this.";
    case "results_day":
      return "Whatever the score says, you showed up and did the work.";
    case "admission":
      return "You got in. A new chapter starts now.";
    default:
      return "Today is yours. Enjoy every minute.";
  }
}

export function daysLabel(days: number) {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1) return `In ${days} days`;
  return `${-days} days ago`;
}

// ------------------------------------------------------------------ sounds and preferences

/** Trimmed clips (about 8 s and 6 s, fading out). Metro bundles only what is required here. */
/* eslint-disable @typescript-eslint/no-require-imports */
export const BIRTHDAY_SOUND = require("../../assets/sounds/birthday-short.mp3");
export const CELEBRATION_SOUND = require("../../assets/sounds/celebration-short.mp3");
/* eslint-enable @typescript-eslint/no-require-imports */

/** Birthdays have their own tune; every other celebration shares one. */
export const soundFor = (kind: string) => (kind === "birthday" ? BIRTHDAY_SOUND : CELEBRATION_SOUND);

const SOUND_KEY = "celebrations:sound";

export async function getCelebrationSounds() {
  try {
    return (await AsyncStorage.getItem(SOUND_KEY)) !== "off";
  } catch {
    return true;
  }
}

export async function setCelebrationSounds(on: boolean) {
  try {
    await AsyncStorage.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    // best effort
  }
}

/** Festival greetings switch (server side, so the daily push honours it too). Defaults to on. */
export async function getFestivalGreetings(userId: string) {
  const { data } = await supabase
    .from("notification_preferences")
    .select("festival_greetings")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as { festival_greetings?: boolean | null } | null)?.festival_greetings !== false;
}

export const setFestivalGreetings = (on: boolean) => rpc("set_festival_greetings", { p_on: on });
