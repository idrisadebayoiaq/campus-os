import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, Vibration, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Burst, ConfettiRain } from "@/src/components/fx";
import { pickQuote } from "@/src/lib/quotes";
import { onWin, type WinEvent, type WinKind } from "@/src/lib/win";

const SHOW_MS = 2700;
const STORE = "campusos.wins.v1";
const XP_PER_WIN = 10;
const WINS_PER_LEVEL = 5;

const HEAD: Record<WinKind, string> = {
  task: "Task done",
  assignment: "Assignment in",
  goal: "Goal reached",
  quiz: "Quiz complete",
  streak: "Streak alive",
  other: "Nice work",
};

type Shown = { event: WinEvent; quote: { text: string; author?: string }; xp: number; level: number; levelUp: boolean };

/** Counts wins on this phone so the pop can show a little XP and level. */
async function bump() {
  let count = 0;
  try {
    count = Number(JSON.parse((await AsyncStorage.getItem(STORE)) ?? "{}").count) || 0;
  } catch {
    count = 0;
  }
  count += 1;
  AsyncStorage.setItem(STORE, JSON.stringify({ count })).catch(() => undefined);
  return { xp: count * XP_PER_WIN, level: Math.floor(count / WINS_PER_LEVEL) + 1, levelUp: count % WINS_PER_LEVEL === 0 };
}

/**
 * Short (about 2.5s) animation after finishing something: check-mark burst, stars,
 * confetti, a tiny XP pop and a wise quote. It never blocks touches.
 */
export function WinHost() {
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const off = onWin((event) => {
      void bump().then((stats) => {
        if (timer.current) clearTimeout(timer.current);
        Vibration.vibrate([0, 35, 70, 35, 70, 90]);
        setShown({ event, quote: pickQuote(event.kind), ...stats });
        timer.current = setTimeout(() => setShown(null), SHOW_MS);
      });
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {shown ? <WinCard key={shown.event.id} shown={shown} top={insets.top} /> : null}
    </View>
  );
}

function WinCard({ shown, top }: { shown: Shown; top: number }) {
  const { event, quote, level, levelUp } = shown;
  return (
      <Animated.View pointerEvents="none" entering={FadeIn.duration(160)} exiting={FadeOut.duration(380)} style={StyleSheet.absoluteFill}>
        <ConfettiRain count={22} loop={false} />
        <View style={[styles.wrap, { paddingTop: top + 70 }]}>
          <Animated.View entering={ZoomIn.springify().damping(12)} style={styles.card}>
            <View style={styles.burstWrap}>
              <Burst x={0} y={0} count={14} radius={78} duration={900} />
              <Burst x={0} y={0} count={8} radius={46} duration={700} delay={160} />
            </View>
            <Animated.View entering={ZoomIn.springify().damping(9).delay(120)} style={styles.check}>
              <Ionicons name="checkmark" size={38} color="#FFFFFF" />
            </Animated.View>
            <Animated.Text entering={FadeInDown.delay(260).duration(350)} style={styles.title} numberOfLines={2}>
              {event.title?.trim() || HEAD[event.kind]}
            </Animated.Text>
            <Animated.View entering={FadeInDown.delay(380).duration(350)} style={[styles.xp, levelUp && styles.xpUp]}>
              <Text style={styles.xpText}>
                {levelUp ? `Level up! Level ${level}` : `+${XP_PER_WIN} XP \u00B7 Level ${level}`}
              </Text>
            </Animated.View>
            <Animated.View entering={FadeInDown.delay(520).duration(450)} style={{ gap: 4 }}>
              <Text style={styles.quote}>{`\u201C${quote.text}\u201D`}</Text>
              {quote.author ? <Text style={styles.author}>{quote.author}</Text> : null}
            </Animated.View>
          </Animated.View>
        </View>
      </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", paddingHorizontal: 28 },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#2A2140",
    borderRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 54,
    paddingBottom: 22,
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: "rgba(171,159,242,0.5)",
    shadowColor: "#AB9FF2",
    shadowOpacity: 0.55,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    elevation: 18,
    marginTop: 18,
  },
  burstWrap: { position: "absolute", top: 0, left: "50%", width: 0, height: 0 },
  check: {
    position: "absolute",
    top: -34,
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#06B27A",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    borderColor: "#2A2140",
  },
  title: { color: "#FFFFFF", fontSize: 22, fontWeight: "800", textAlign: "center" },
  xp: { backgroundColor: "rgba(255,209,102,0.16)", paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  xpUp: { backgroundColor: "rgba(255,209,102,0.38)" },
  xpText: { color: "#FFD166", fontSize: 13, fontWeight: "700" },
  quote: { color: "rgba(255,255,255,0.9)", fontSize: 14, lineHeight: 20, textAlign: "center", fontStyle: "italic" },
  author: { color: "rgba(255,255,255,0.55)", fontSize: 12, textAlign: "center" },
});
