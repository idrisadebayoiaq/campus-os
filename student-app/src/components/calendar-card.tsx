import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/src/components/ui";
import { CACHE_KEYS, getCached, scopedKey } from "@/src/lib/offline";
import { useAuth } from "@/src/lib/auth";
import { supabase } from "@/src/lib/supabase";
import { useNow } from "@/src/lib/use-now";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type CalendarEvent = { id: string; title: string; starts_at: string; ends_at?: string | null };

const MS_DAY = 86_400_000;
const WEEK_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

/** Whole days since the epoch for a "YYYY-MM-DD" string (no time zone involved). */
function dayNumber(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return NaN;
  return Date.UTC(y, m - 1, d) / MS_DAY;
}

/** Whole days since the epoch for the device-local calendar day of `d`. */
const localDayNumber = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / MS_DAY;

const fromDayNumber = (n: number) => new Date(n * MS_DAY);
const shortDate = (n: number) =>
  fromDayNumber(n).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function whenLabel(start: number, end: number, today: number) {
  if (start <= today && today <= end) return start === today ? "Today" : `Ongoing \u00B7 until ${shortDate(end)}`;
  const diff = start - today;
  const rel = diff === 1 ? "Tomorrow" : `In ${diff} days`;
  return `${rel} \u00B7 ${shortDate(start)}`;
}

/** The signed-in student's own calendar events, refreshed whenever the screen gains focus. */
function useCalendarEvents(refreshKey: number) {
  const { user } = useAuth();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const userId = user?.id ?? null;

  const load = useCallback(async () => {
    if (!userId) {
      setEvents([]);
      return;
    }
    const { data, error } = await supabase
      .from("academic_calendar_events")
      .select("id, title, starts_at, ends_at")
      .eq("user_id", userId)
      .order("starts_at", { ascending: true })
      .limit(300);
    if (error) {
      // Offline: fall back to what the Events screen last saved. Never when the server answered.
      const cached = await getCached<CalendarEvent[]>(scopedKey(CACHE_KEYS.calendar, userId), []);
      setEvents(cached);
      return;
    }
    setEvents((data as CalendarEvent[]) ?? []);
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    void load();
  }, [refreshKey, load]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void load();
    });
    return () => sub.remove();
  }, [load]);

  return events;
}

/**
 * Home calendar card: the real date and live time, this week with today highlighted,
 * and the next upcoming event (events that already ended are never shown).
 */
export function CalendarCard({ assignmentCount = 0, refreshKey = 0 }: { assignmentCount?: number; refreshKey?: number }) {
  const colors = useTheme();
  const now = useNow();
  const events = useCalendarEvents(refreshKey);
  const today = localDayNumber(now);

  const ranges = useMemo(
    () =>
      events
        .map((e) => {
          const start = dayNumber(e.starts_at);
          const end = e.ends_at ? Math.max(start, dayNumber(e.ends_at)) : start;
          return { e, start, end };
        })
        .filter((r) => !Number.isNaN(r.start) && !Number.isNaN(r.end)),
    [events],
  );

  const next = useMemo(
    () => ranges.filter((r) => r.end >= today).sort((a, b) => a.start - b.start || a.end - b.end)[0] ?? null,
    [ranges, today],
  );

  const week = useMemo(() => {
    const dow = (now.getDay() + 6) % 7; // Monday = 0
    return Array.from({ length: 7 }, (_, i) => {
      const n = today - dow + i;
      const d = fromDayNumber(n);
      return {
        n,
        letter: WEEK_LETTERS[i],
        day: d.getUTCDate(),
        isToday: n === today,
        hasEvent: ranges.some((r) => r.start <= n && n <= r.end),
      };
    });
  }, [now, today, ranges]);

  const time = now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const dateText = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const ink = colors.onAccent;

  return (
    <Pressable
      onPress={() => router.push("/study/calendar")}
      style={[styles.card, { backgroundColor: colors.accent }]}
      accessibilityLabel="Open calendar"
    >
      <View style={styles.top}>
        <View style={styles.badge}>
          <Ionicons name="calendar" size={14} color={ink} />
          <AppText size={11} weight="700" style={{ color: ink }}>
            CALENDAR
          </AppText>
        </View>
        <View style={styles.right}>
          {assignmentCount > 0 ? (
            <View style={styles.badge}>
              <AppText size={11} weight="700" style={{ color: ink }}>
                {assignmentCount} due
              </AppText>
            </View>
          ) : null}
          <Ionicons name="chevron-forward" size={18} color={ink} />
        </View>
      </View>

      <View style={styles.clockRow}>
        <AppText size={32} weight="700" style={{ color: ink, lineHeight: 38 }}>
          {time}
        </AppText>
        <AppText size={13} weight="600" style={{ color: ink, opacity: 0.85, flex: 1, textAlign: "right" }} numberOfLines={2}>
          {dateText}
        </AppText>
      </View>

      <View style={styles.week}>
        {week.map((w) => (
          <View key={w.n} style={[styles.dayCell, w.isToday && { backgroundColor: ink }]}>
            <AppText size={10} weight="700" style={{ color: w.isToday ? colors.accent : ink, opacity: w.isToday ? 1 : 0.65 }}>
              {w.letter}
            </AppText>
            <AppText size={14} weight="700" style={{ color: w.isToday ? colors.accent : ink }}>
              {w.day}
            </AppText>
            <View style={[styles.dot, { backgroundColor: w.hasEvent ? (w.isToday ? colors.accent : ink) : "transparent" }]} />
          </View>
        ))}
      </View>

      <View style={styles.nextRow}>
        <Ionicons name="sparkles-outline" size={15} color={ink} />
        {next ? (
          <>
            <AppText size={14} weight="700" style={{ color: ink, flex: 1 }} numberOfLines={1}>
              {next.e.title}
            </AppText>
            <AppText size={12} weight="600" style={{ color: ink, opacity: 0.85 }} numberOfLines={1}>
              {whenLabel(next.start, next.end, today)}
            </AppText>
          </>
        ) : (
          <AppText size={13} weight="600" style={{ color: ink, opacity: 0.85, flex: 1 }} numberOfLines={1}>
            Nothing coming up {"\u00B7"} tap to add
          </AppText>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 20, borderRadius: radii.lg, padding: 16, gap: 10 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  right: { flexDirection: "row", alignItems: "center", gap: 6 },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
    backgroundColor: "rgba(60,49,91,0.14)",
  },
  clockRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  week: { flexDirection: "row", justifyContent: "space-between" },
  dayCell: { width: 40, alignItems: "center", gap: 1, paddingVertical: 6, borderRadius: 14 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  nextRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radii.md,
    backgroundColor: "rgba(60,49,91,0.12)",
  },
});
