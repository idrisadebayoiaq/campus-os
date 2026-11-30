import { Ionicons } from "@expo/vector-icons";
import { useRef, type ReactNode } from "react";
import { Animated, PanResponder, StyleSheet, Vibration, View } from "react-native";
import { useTheme } from "@/src/theme/ThemeProvider";

const TRIGGER = 64;
const MAX = 90;

/** Swipe a message to the right to reply to it, like WhatsApp. */
export function SwipeToReply({ enabled = true, onReply, children }: { enabled?: boolean; onReply: () => void; children: ReactNode }) {
  const colors = useTheme();
  const dx = useRef(new Animated.Value(0)).current;
  const armed = useRef(false);
  const onReplyRef = useRef(onReply);
  onReplyRef.current = onReply;

  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dx > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onMoveShouldSetPanResponderCapture: (_, g) => g.dx > 18 && Math.abs(g.dx) > Math.abs(g.dy) * 2.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const x = Math.max(0, Math.min(MAX, g.dx * 0.7));
        dx.setValue(x);
        if (!armed.current && x >= TRIGGER) {
          armed.current = true;
          Vibration.vibrate(12);
        } else if (armed.current && x < TRIGGER) {
          armed.current = false;
        }
      },
      onPanResponderRelease: () => {
        if (armed.current) onReplyRef.current();
        armed.current = false;
        Animated.spring(dx, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
      },
      onPanResponderTerminate: () => {
        armed.current = false;
        Animated.spring(dx, { toValue: 0, useNativeDriver: true }).start();
      },
    }),
  ).current;

  if (!enabled) return <>{children}</>;

  const iconOpacity = dx.interpolate({ inputRange: [0, 24, TRIGGER], outputRange: [0, 0.4, 1], extrapolate: "clamp" });
  const iconScale = dx.interpolate({ inputRange: [0, TRIGGER], outputRange: [0.6, 1], extrapolate: "clamp" });

  return (
    <View>
      <Animated.View style={[styles.icon, { backgroundColor: colors.surface, opacity: iconOpacity, transform: [{ scale: iconScale }] }]}>
        <Ionicons name="arrow-undo" size={16} color={colors.fg} />
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: dx }] }} {...responder.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  icon: {
    position: "absolute",
    left: 4,
    top: "50%",
    marginTop: -15,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
});
