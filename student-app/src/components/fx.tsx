import { useEffect, useMemo } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

/** Small particle effects (confetti, emoji rain, balloons, fireworks) shared by the celebration and win popups. */

export const CONFETTI_COLORS = ["#AB9FF2", "#FFD166", "#EF476F", "#06D6A0", "#4CC9F0", "#F72585", "#FFFFFF"];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

/** 0 -> 1 progress, optionally looping forever. */
function useProgress(duration: number, delay: number, loop: boolean, easing = Easing.linear) {
  const p = useSharedValue(0);
  useEffect(() => {
    const run = withTiming(1, { duration, easing });
    p.value = withDelay(delay, loop ? withRepeat(run, -1, false) : run);
    return () => cancelAnimation(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return p;
}

type Piece = {
  x: number;
  size: number;
  duration: number;
  delay: number;
  sway: number;
  spin: number;
  color: string;
  glyph: string;
};

function Faller({ piece, height, rise, loop }: { piece: Piece; height: number; rise: boolean; loop: boolean }) {
  const p = useProgress(piece.duration, piece.delay, loop);
  const style = useAnimatedStyle(() => {
    const y = rise
      ? interpolate(p.value, [0, 1], [height + 60, -90])
      : interpolate(p.value, [0, 1], [-60, height + 60]);
    const x = interpolate(p.value, [0, 0.25, 0.5, 0.75, 1], [0, piece.sway, 0, -piece.sway, 0]);
    return {
      opacity: p.value === 0 ? 0 : 1,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${p.value * piece.spin}deg` }],
    };
  });
  return (
    <Animated.View style={[styles.piece, { left: piece.x }, style]}>
      {piece.glyph ? (
        <Text style={{ fontSize: piece.size }}>{piece.glyph}</Text>
      ) : (
        <View
          style={{
            width: piece.size * 0.6,
            height: piece.size,
            backgroundColor: piece.color,
            borderRadius: 2,
          }}
        />
      )}
    </Animated.View>
  );
}

function useFall(count: number, glyphs: readonly string[] | null, size: [number, number], duration: [number, number]) {
  const { width } = useWindowDimensions();
  return useMemo<Piece[]>(
    () =>
      Array.from({ length: count }, () => ({
        x: rnd(0, width - 20),
        size: rnd(size[0], size[1]),
        duration: rnd(duration[0], duration[1]),
        delay: rnd(0, 2200),
        sway: rnd(8, 34),
        spin: rnd(180, 900) * (Math.random() > 0.5 ? 1 : -1),
        color: pick(CONFETTI_COLORS),
        glyph: glyphs ? pick(glyphs) : "",
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [count, width],
  );
}

/** Coloured paper falling from the top. */
export function ConfettiRain({ count = 36, loop = true }: { count?: number; loop?: boolean }) {
  const { height } = useWindowDimensions();
  const pieces = useFall(count, null, [10, 18], [2600, 4200]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {pieces.map((piece, i) => (
        <Faller key={i} piece={piece} height={height} rise={false} loop={loop} />
      ))}
    </View>
  );
}

/** Emojis falling (or rising, like balloons). */
export function EmojiRain({
  glyphs,
  count = 14,
  rise = false,
  loop = true,
}: {
  glyphs: readonly string[];
  count?: number;
  rise?: boolean;
  loop?: boolean;
}) {
  const { height } = useWindowDimensions();
  const pieces = useFall(count, glyphs, rise ? [30, 44] : [20, 34], rise ? [4200, 6400] : [3200, 5200]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {pieces.map((piece, i) => (
        <Faller key={i} piece={piece} height={height} rise={rise} loop={loop} />
      ))}
    </View>
  );
}

type Spark = { angle: number; dist: number; size: number; color: string };

function SparkDot({ spark, delay, loop, duration }: { spark: Spark; delay: number; loop: boolean; duration: number }) {
  const p = useProgress(duration, delay, loop, Easing.out(Easing.cubic));
  const style = useAnimatedStyle(() => ({
    opacity: p.value === 0 ? 0 : interpolate(p.value, [0, 0.1, 0.65, 1], [0, 1, 1, 0]),
    transform: [
      { translateX: Math.cos(spark.angle) * spark.dist * p.value },
      { translateY: Math.sin(spark.angle) * spark.dist * p.value + 40 * p.value * p.value },
      { scale: interpolate(p.value, [0, 1], [1, 0.3]) },
    ],
  }));
  return (
    <Animated.View
      style={[
        styles.spark,
        { width: spark.size, height: spark.size, borderRadius: spark.size / 2, backgroundColor: spark.color },
        style,
      ]}
    />
  );
}

/** One radial burst of sparks around a point. */
export function Burst({
  x,
  y,
  count = 16,
  radius = 110,
  delay = 0,
  loop = false,
  duration = 1300,
  colors = CONFETTI_COLORS,
}: {
  x: number;
  y: number;
  count?: number;
  radius?: number;
  delay?: number;
  loop?: boolean;
  duration?: number;
  colors?: readonly string[];
}) {
  const sparks = useMemo<Spark[]>(() => {
    const base = pick(colors);
    return Array.from({ length: count }, (_, i) => ({
      angle: (i / count) * Math.PI * 2 + rnd(-0.1, 0.1),
      dist: radius * rnd(0.6, 1.1),
      size: rnd(5, 9),
      color: Math.random() > 0.3 ? base : pick(colors),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <View style={[styles.burst, { left: x, top: y }]} pointerEvents="none">
      {sparks.map((s, i) => (
        <SparkDot key={i} spark={s} delay={delay} loop={loop} duration={duration} />
      ))}
    </View>
  );
}

/** Fireworks going off at several spots, again and again. */
export function Fireworks({ loop = true }: { loop?: boolean }) {
  const { width, height } = useWindowDimensions();
  const spots = useMemo(
    () => [
      { x: width * 0.22, y: height * 0.2, delay: 0, r: 100 },
      { x: width * 0.78, y: height * 0.16, delay: 700, r: 110 },
      { x: width * 0.5, y: height * 0.1, delay: 1400, r: 130 },
      { x: width * 0.15, y: height * 0.62, delay: 2100, r: 90 },
      { x: width * 0.85, y: height * 0.68, delay: 2800, r: 95 },
    ],
    [width, height],
  );
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {spots.map((s, i) => (
        <Burst key={i} x={s.x} y={s.y} radius={s.r} delay={s.delay} loop={loop} duration={1800} count={18} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  piece: { position: "absolute", top: 0 },
  burst: { position: "absolute", width: 0, height: 0 },
  spark: { position: "absolute" },
});
