import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, Share, StyleSheet, Text, Vibration, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  FadeInUp,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  ZoomIn,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfettiRain, EmojiRain, Fireworks } from "@/src/components/fx";
import { Avatar } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import {
  defaultMessage,
  fetchTodayCelebrations,
  getCelebrationSounds,
  headlineFor,
  kindMeta,
  markCelebrationSeen,
  soundFor,
  type TodayCelebration,
} from "@/src/lib/celebrations";

const GOLD = "#FFD166";
const BG = "#1A1030";
const MIN_GAP_MS = 30_000;

const CROWN: Record<string, string> = {
  graduation: "\u{1F393}",
  convocation: "\u{1F393}",
  matriculation: "\u{1F451}",
  birthday: "\u{1F451}",
  custom: "\u{1F451}",
  exam_day: "\u{1F4DD}",
  results_day: "\u{1F3C6}",
  admission: "\u{1F393}",
};

function Effects({ theme }: { theme: string }) {
  switch (theme) {
    case "fireworks":
      return (
        <>
          <Fireworks />
          <ConfettiRain count={18} />
        </>
      );
    case "gown":
      return (
        <>
          <EmojiRain glyphs={["\u{1F393}", "\u{1F389}", "\u2728"]} count={16} />
          <ConfettiRain count={22} />
        </>
      );
    case "stars":
      return (
        <>
          <EmojiRain glyphs={["\u2B50", "\u2728", "\u{1F31F}"]} count={20} />
          <ConfettiRain count={14} />
        </>
      );
    case "crescent":
      return (
        <>
          <EmojiRain glyphs={["\u{1F319}", "\u2B50", "\u2728", "\u{1FA94}"]} count={18} />
          <ConfettiRain count={12} />
        </>
      );
    case "christmas":
      return (
        <>
          <EmojiRain glyphs={["\u2744\uFE0F", "\u2B50", "\u{1F384}", "\u{1F381}"]} count={20} />
          <ConfettiRain count={14} />
        </>
      );
    case "easter":
      return (
        <>
          <EmojiRain glyphs={["\u{1F337}", "\u{1F54A}\uFE0F", "\u{1F338}", "\u2728"]} count={16} />
          <ConfettiRain count={8} />
        </>
      );
    default:
      return (
        <>
          <ConfettiRain count={34} />
          <EmojiRain glyphs={["\u{1F388}"]} count={8} rise />
        </>
      );
  }
}

/** Avatar in a gold ring that glows and pulses, with a crown or cap above it. */
function HeroPhoto({ name, uri, crown }: { name: string; uri: string | null; crown: string }) {
  const halo = useSharedValue(0);
  const bob = useSharedValue(0);
  useEffect(() => {
    halo.value = withRepeat(withTiming(1, { duration: 1700, easing: Easing.out(Easing.ease) }), -1, false);
    bob.value = withRepeat(withSequence(withTiming(-8, { duration: 700 }), withTiming(0, { duration: 700 })), -1, false);
    return () => {
      cancelAnimation(halo);
      cancelAnimation(bob);
    };
  }, [halo, bob]);
  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - halo.value),
    transform: [{ scale: 1 + halo.value * 0.55 }],
  }));
  const crownStyle = useAnimatedStyle(() => ({ transform: [{ translateY: bob.value }, { rotate: "-8deg" }] }));
  return (
    <Animated.View entering={ZoomIn.springify().damping(11).delay(150)} style={styles.photoWrap}>
      <Animated.View style={[styles.halo, haloStyle]} />
      <View style={styles.ring}>
        <Avatar label={name} uri={uri} size={128} />
      </View>
      <Animated.View style={[styles.crown, crownStyle]}>
        <Text style={{ fontSize: 46 }}>{crown}</Text>
      </Animated.View>
    </Animated.View>
  );
}

function Card({ item, onClose }: { item: TodayCelebration; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const meta = kindMeta(item.kind);
  const name = item.first_name || "Friend";
  const message = item.message?.trim() || defaultMessage(item.kind);
  const emoji = item.emoji || meta.emoji;
  const headline = item.headline?.trim() || headlineFor(item.kind, name);

  const share = () =>
    Share.share({ message: `${headline} ${emoji}\n${item.title}\n#CampusOS` }).catch(() => undefined);

  return (
    <View style={[styles.root, { paddingTop: insets.top + 12, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
      <View style={styles.glowTop} pointerEvents="none" />
      <View style={styles.glowBottom} pointerEvents="none" />
      <Effects theme={item.theme} />

      <Pressable onPress={onClose} hitSlop={12} style={[styles.close, { top: insets.top + 10 }]} accessibilityLabel="Close">
        <Ionicons name="close" size={22} color="#FFFFFF" />
      </Pressable>

      <View style={styles.center}>
        <HeroPhoto name={name} uri={item.avatar_url} crown={item.emoji || (CROWN[item.kind] ?? "\u{1F451}")} />

        <Animated.Text entering={FadeInDown.delay(450).duration(550)} style={styles.headline}>
          {headline}
        </Animated.Text>

        <Animated.View entering={FadeInDown.delay(650).duration(550)} style={styles.pill}>
          <Text style={styles.pillText} numberOfLines={1}>
            {emoji} {item.title}
            {item.kind === "birthday" && item.years > 0 ? `  \u00B7  ${item.years}` : ""}
          </Text>
        </Animated.View>

        <Animated.Text entering={FadeInDown.delay(850).duration(550)} style={styles.message}>
          {message}
        </Animated.Text>

        {item.from_school ? (
          <Animated.Text entering={FadeInDown.delay(1000).duration(550)} style={styles.from}>
            With love from {item.school_name || "your school"} {"\u2764\uFE0F"}
          </Animated.Text>
        ) : null}
      </View>

      <Animated.View entering={FadeInUp.delay(1100).duration(500)} style={styles.actions}>
        <Pressable onPress={share} style={styles.shareBtn} accessibilityLabel="Share">
          <Ionicons name="share-social-outline" size={20} color="#FFFFFF" />
        </Pressable>
        <Pressable onPress={onClose} style={styles.thanksBtn}>
          <Text style={styles.thanksText}>Thank you {"\u{1F389}"}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

/**
 * Full-screen celebration popup. Mounted once at the root: on the day of a matriculation,
 * graduation, birthday or any event the student (or their school) set, it opens once.
 */
export function CelebrationHost() {
  const { user } = useAuth();
  const [queue, setQueue] = useState<TodayCelebration[]>([]);
  const lastFetch = useRef(0);
  const known = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const player = useRef<AudioPlayer | null>(null);
  const preloaded = useRef<{ src: unknown; player: AudioPlayer } | null>(null);
  const current = queue[0] ?? null;

  const releasePreload = useCallback(() => {
    try {
      preloaded.current?.player.remove();
    } catch {
      // already released
    }
    preloaded.current = null;
  }, []);

  // Load the first tune while the launch splash is still fading so it starts with the animation.
  const preload = useCallback(
    async (kind: string) => {
      try {
        if (!(await getCelebrationSounds())) return;
        releasePreload();
        const src = soundFor(kind);
        preloaded.current = { src, player: createAudioPlayer(src) };
      } catch {
        // No sound is fine.
      }
    },
    [releasePreload],
  );

  const check = useCallback(
    async (delay: number) => {
      if (!user) return;
      const now = Date.now();
      if (now - lastFetch.current < MIN_GAP_MS) return;
      lastFetch.current = now;
      try {
        const rows = await fetchTodayCelebrations();
        const fresh = (rows ?? []).filter((r) => !known.current.has(r.id));
        if (!fresh.length) return;
        fresh.forEach((r) => known.current.add(r.id));
        void preload(fresh[0].kind);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setQueue((q) => [...q, ...fresh]), delay);
      } catch {
        // Offline or signed out: try again next time the app opens.
      }
    },
    [user, preload],
  );

  useEffect(() => {
    known.current = new Set();
    lastFetch.current = 0;
    setQueue([]);
    if (!user) return;
    // The launch splash is still fading out for the first moment.
    void check(2200);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void check(600);
    });
    return () => {
      sub.remove();
      if (timer.current) clearTimeout(timer.current);
      releasePreload();
    };
  }, [user, check, releasePreload]);

  // Each one counts as seen the moment it opens, so it never repeats today.
  const currentId = current?.id;
  const currentKind = current?.kind;
  useEffect(() => {
    if (!currentId) return;
    void markCelebrationSeen(currentId).catch(() => undefined);
    Vibration.vibrate([0, 60, 90, 60, 90, 220]);
    // One short tune per popup: the birthday tune for birthdays, the shared one for everything else.
    let cancelled = false;
    void (async () => {
      try {
        if (!(await getCelebrationSounds()) || cancelled) return;
        const src = soundFor(currentKind ?? "custom");
        let p: AudioPlayer;
        if (preloaded.current && preloaded.current.src === src) {
          p = preloaded.current.player;
          preloaded.current = null;
        } else {
          p = createAudioPlayer(src);
        }
        if (cancelled) {
          p.remove();
          return;
        }
        player.current = p;
        p.play();
      } catch {
        // No sound is fine.
      }
    })();
    return () => {
      cancelled = true;
      try {
        player.current?.remove();
      } catch {
        // already released
      }
      player.current = null;
    };
  }, [currentId, currentKind]);

  const close = useCallback(() => setQueue((q) => q.slice(1)), []);

  if (!current) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={close}>
      <Card key={current.id} item={current} onClose={close} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG, paddingHorizontal: 24, overflow: "hidden" },
  glowTop: {
    position: "absolute",
    top: -120,
    left: -80,
    width: 360,
    height: 360,
    borderRadius: 180,
    backgroundColor: "#AB9FF2",
    opacity: 0.28,
  },
  glowBottom: {
    position: "absolute",
    bottom: -140,
    right: -100,
    width: 380,
    height: 380,
    borderRadius: 190,
    backgroundColor: "#F72585",
    opacity: 0.16,
  },
  close: {
    position: "absolute",
    right: 18,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.14)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 5,
  },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16 },
  photoWrap: { width: 190, height: 210, alignItems: "center", justifyContent: "flex-end" },
  halo: {
    position: "absolute",
    bottom: 11,
    width: 168,
    height: 168,
    borderRadius: 84,
    backgroundColor: GOLD,
  },
  ring: {
    width: 156,
    height: 156,
    borderRadius: 78,
    borderWidth: 4,
    borderColor: GOLD,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: BG,
    shadowColor: GOLD,
    shadowOpacity: 0.9,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 16,
    marginBottom: 12,
  },
  crown: { position: "absolute", top: -4, right: 18 },
  headline: { color: "#FFFFFF", fontSize: 30, fontWeight: "800", textAlign: "center", lineHeight: 38 },
  pill: {
    backgroundColor: "rgba(255,209,102,0.16)",
    borderColor: GOLD,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    maxWidth: "100%",
  },
  pillText: { color: GOLD, fontSize: 15, fontWeight: "700" },
  message: { color: "rgba(255,255,255,0.88)", fontSize: 16, textAlign: "center", lineHeight: 23, paddingHorizontal: 8 },
  from: { color: "rgba(255,255,255,0.6)", fontSize: 13, textAlign: "center" },
  actions: { flexDirection: "row", gap: 12, alignItems: "center" },
  shareBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  thanksBtn: {
    flex: 1,
    height: 54,
    borderRadius: 27,
    backgroundColor: "#AB9FF2",
    alignItems: "center",
    justifyContent: "center",
  },
  thanksText: { color: "#2A1B4D", fontSize: 16, fontWeight: "700" },
});
