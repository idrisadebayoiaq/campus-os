import type { Ionicons } from "@expo/vector-icons";
import { rpc } from "@/src/lib/community";

export type CelebrationKind =
  | "matriculation"
  | "graduation"
  | "birthday"
  | "convocation"
  | "custom"
  | "exam_day"
  | "results_day"
  | "admission";
export type CelebrationTheme = "confetti" | "fireworks" | "gown" | "stars";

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

export const fetchTodayCelebrations = () => rpc<TodayCelebration[]>("todays_celebrations");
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
