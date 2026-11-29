import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

/** Building blocks for WhatsApp-style contact and group info screens. */

export function InfoScreen({
  title,
  right,
  children,
  onBack,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  onBack?: () => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.top}>
        <Pressable
          onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/(tabs)")))}
          hitSlop={8}
          style={[styles.topBtn, { backgroundColor: colors.surface }]}
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={21} color={colors.fg} />
        </Pressable>
        <AppText size={17} weight="700" numberOfLines={1} style={{ flex: 1, textAlign: "center" }}>
          {title ?? ""}
        </AppText>
        <View style={[styles.topBtn, { backgroundColor: right ? colors.surface : "transparent" }]}>{right}</View>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        {children}
      </ScrollView>
    </View>
  );
}

export function Hero({
  uri,
  label,
  title,
  subtitle,
  note,
  size = 128,
  onAvatarPress,
  children,
}: {
  uri?: string | null;
  label: string;
  title: string;
  subtitle?: string;
  note?: string;
  size?: number;
  onAvatarPress?: () => void;
  children?: ReactNode;
}) {
  return (
    <View style={styles.hero}>
      <Pressable onPress={onAvatarPress} disabled={!onAvatarPress || !uri} accessibilityLabel="Photo">
        <Avatar label={label} size={size} uri={uri} />
      </Pressable>
      <AppText size={24} weight="700" numberOfLines={2} style={{ textAlign: "center", marginTop: 6 }}>
        {title}
      </AppText>
      {subtitle ? (
        <AppText size={15} muted style={{ textAlign: "center" }}>
          {subtitle}
        </AppText>
      ) : null}
      {note ? (
        <AppText size={13} muted style={{ textAlign: "center" }}>
          {note}
        </AppText>
      ) : null}
      {children}
    </View>
  );
}

export type Tile = { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean };

/** The row of round-cornered shortcuts under the name (Audio, Video, Add, Search...). */
export function ActionTiles({ items }: { items: Tile[] }) {
  const colors = useTheme();
  return (
    <View style={styles.tiles}>
      {items.map((t) => (
        <Pressable
          key={t.label}
          onPress={t.onPress}
          disabled={t.disabled}
          accessibilityLabel={t.label}
          style={({ pressed }) => [
            styles.tile,
            { backgroundColor: colors.surface, borderColor: colors.border, opacity: t.disabled ? 0.45 : pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name={t.icon} size={22} color={colors.fg} />
          <AppText size={12} weight="600">
            {t.label}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

export function Card({
  title,
  action,
  children,
  style,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  style?: ViewStyle;
}) {
  const colors = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }, style]}>
      {title ? (
        <View style={styles.cardHead}>
          <AppText size={14} weight="700" muted style={{ flex: 1 }}>
            {title}
          </AppText>
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function Row({
  icon,
  title,
  subtitle,
  right,
  onPress,
  danger,
  left,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  left?: ReactNode;
}) {
  const colors = useTheme();
  const tone = danger ? colors.danger : colors.fg;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.row, pressed && onPress ? { opacity: 0.7 } : null]}
    >
      {left ?? (icon ? <Ionicons name={icon} size={22} color={danger ? colors.danger : colors.muted} style={{ width: 26 }} /> : null)}
      <View style={{ flex: 1 }}>
        <AppText size={16} weight="500" numberOfLines={2} style={{ color: tone }}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText size={13} muted numberOfLines={3}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress && !danger ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null)}
    </Pressable>
  );
}

export function Divider() {
  const colors = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 54 }} />;
}

/** A strip of recent shared photos, like WhatsApp's "Media, links and docs". */
export function MediaStrip({ uris, onPress }: { uris: (string | undefined)[]; onPress: () => void }) {
  const colors = useTheme();
  const shown = uris.filter((u): u is string => !!u);
  if (!shown.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 14 }}>
      {shown.map((u, i) => (
        <Pressable key={`${u}-${i}`} onPress={onPress}>
          <Image source={{ uri: u }} style={{ width: 76, height: 76, borderRadius: radii.sm - 4, backgroundColor: colors.soft }} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, gap: 10 },
  topBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  hero: { alignItems: "center", gap: 4, paddingHorizontal: 24, paddingTop: 8, paddingBottom: 12 },
  tiles: { flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  tile: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 14,
    borderRadius: radii.md - 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  card: { marginHorizontal: 16, marginTop: 12, borderRadius: radii.md - 4, overflow: "hidden" },
  cardHead: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 13, minHeight: 54 },
});
