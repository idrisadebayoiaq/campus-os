import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Children, Fragment, useState, type ReactNode } from "react";
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "@/src/components/ui";
import { publicMediaUrl } from "@/src/lib/community";
import { normalizeUrl, type DayHours, type HoursRecord } from "@/src/lib/profiles";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

export type ProfileAction = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
};

export type ChipItem = {
  label: string;
  icon?: keyof typeof Ionicons.glyphMap;
  tone?: "neutral" | "accent" | "success" | "warn" | "danger";
};

export type GalleryMediaItem = {
  url: string;
  kind?: string;
  caption?: string | null;
};

const DAY_ORDER: { short: string; full: string; label: string }[] = [
  { short: "mon", full: "monday", label: "Mon" },
  { short: "tue", full: "tuesday", label: "Tue" },
  { short: "wed", full: "wednesday", label: "Wed" },
  { short: "thu", full: "thursday", label: "Thu" },
  { short: "fri", full: "friday", label: "Fri" },
  { short: "sat", full: "saturday", label: "Sat" },
  { short: "sun", full: "sunday", label: "Sun" },
];

function formatTime12(hm: string | undefined): string {
  if (!hm) return "";
  const [hh, mm] = hm.split(":").map(Number);
  if (!Number.isFinite(hh)) return hm;
  const h12 = hh % 12 || 12;
  const ampm = hh >= 12 ? "PM" : "AM";
  return `${h12}:${String(mm || 0).padStart(2, "0")} ${ampm}`;
}

function getDayHours(hours: HoursRecord | null | undefined, shortKey: string, fullKey: string): DayHours | null {
  if (!hours || typeof hours !== "object") return null;
  const val = hours[shortKey] ?? hours[fullKey];
  if (!val || typeof val !== "object") return null;
  return val;
}

export function ProfileHero({
  coverUri,
  avatarUri,
  name,
  subtitle,
  meta,
  shape = "circle",
  onBack,
  right,
  onAvatarPress,
  children,
}: {
  coverUri?: string | null;
  avatarUri?: string | null;
  name: string;
  subtitle?: string | null;
  meta?: string | null;
  shape?: "circle" | "square";
  onBack?: () => void;
  right?: ReactNode;
  onAvatarPress?: () => void;
  children?: ReactNode;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View>
      <View style={[styles.cover, { backgroundColor: colors.heroBg, height: coverUri ? 168 : 112 + insets.top }]}>
        {coverUri ? <Image source={{ uri: coverUri }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
        <View style={[styles.coverTop, { top: insets.top + 8 }]}>
          <Pressable
            onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/(tabs)")))}
            hitSlop={10}
            accessibilityLabel="Back"
            style={[styles.topCircle, { backgroundColor: "rgba(18,16,24,0.68)" }]}
          >
            <Ionicons name="arrow-back" size={19} color="#fff" />
          </Pressable>
          {right ?? <View style={{ width: 38 }} />}
        </View>
      </View>

      <View style={styles.heroBody}>
        <Pressable
          onPress={onAvatarPress}
          disabled={!onAvatarPress || !avatarUri}
          style={[
            styles.avatarWrap,
            {
              backgroundColor: colors.bg,
              borderColor: colors.bg,
              borderRadius: shape === "square" ? 22 : 42,
            },
          ]}
        >
          {avatarUri && shape === "square" ? (
            <Image source={{ uri: avatarUri }} style={{ width: 76, height: 76, borderRadius: 18, backgroundColor: colors.soft }} />
          ) : shape === "square" ? (
            <View style={{ width: 76, height: 76, borderRadius: 18, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
              <AppText size={26} weight="700" style={{ color: colors.accent }}>
                {name.trim().slice(0, 1).toUpperCase() || "C"}
              </AppText>
            </View>
          ) : (
            <Avatar label={name} size={76} uri={avatarUri} />
          )}
        </Pressable>

        <View style={{ gap: 3, marginTop: 6 }}>
          <AppText size={22} weight="700" numberOfLines={2}>
            {name}
          </AppText>
          {subtitle ? (
            <AppText size={14} weight="600" muted numberOfLines={2}>
              {subtitle}
            </AppText>
          ) : null}
          {meta ? (
            <AppText size={12} muted numberOfLines={2}>
              {meta}
            </AppText>
          ) : null}
        </View>

        {children}
      </View>
    </View>
  );
}

export function ActionRow({ items }: { items: ProfileAction[] }) {
  const colors = useTheme();
  if (!items.length) return null;
  return (
    <View style={styles.actionRow}>
      {items.map((item) => (
        <Pressable
          key={item.label}
          onPress={item.onPress}
          disabled={item.disabled}
          style={({ pressed }) => [
            styles.actionBtn,
            {
              backgroundColor: item.primary ? colors.accent : colors.surface,
              borderColor: item.primary ? colors.accent : colors.border,
              opacity: item.disabled ? 0.5 : pressed ? 0.8 : 1,
            },
          ]}
        >
          <Ionicons name={item.icon} size={18} color={item.primary ? colors.onAccent : colors.fg} />
          <AppText size={12} weight="700" numberOfLines={1} style={{ color: item.primary ? colors.onAccent : colors.fg }}>
            {item.label}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

export function CollapsibleText({ text, limit = 150, size = 14 }: { text: string; limit?: number; size?: number }) {
  const colors = useTheme();
  const [expanded, setExpanded] = useState(false);
  const clean = text.trim();
  if (!clean) return null;
  const tooLong = clean.length > limit;
  const shown = tooLong && !expanded ? `${clean.slice(0, limit).trimEnd()}…` : clean;
  return (
    <View style={{ gap: 4 }}>
      <AppText size={size}>{shown}</AppText>
      {tooLong ? (
        <Pressable onPress={() => setExpanded((v) => !v)} hitSlop={8} style={{ alignSelf: "flex-start" }}>
          <AppText size={13} weight="700" style={{ color: colors.accent }}>
            {expanded ? "Less" : "More"}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function ProfileCard({
  title,
  right,
  children,
  divided = false,
  style,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  divided?: boolean;
  style?: ViewStyle;
}) {
  const colors = useTheme();
  const items = Children.toArray(children).filter(Boolean);
  if (!items.length) return null;
  return (
    <View style={[styles.card, { backgroundColor: colors.surface }, style]}>
      {title ? (
        <View style={styles.cardHead}>
          <AppText size={14} weight="700" style={{ flex: 1 }}>
            {title}
          </AppText>
          {right}
        </View>
      ) : null}
      {divided
        ? items.map((child, idx) => (
            <Fragment key={idx}>
              {idx > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 46 }} /> : null}
              {child}
            </Fragment>
          ))
        : children}
    </View>
  );
}

export function InfoRow({
  icon,
  label,
  value,
  sub,
  onPress,
  right,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value?: string | null;
  sub?: string | null;
  onPress?: () => void;
  right?: ReactNode;
}) {
  const colors = useTheme();
  const content = (
    <View style={styles.infoRow}>
      <View style={[styles.infoIcon, { backgroundColor: colors.soft }]}>
        <Ionicons name={icon} size={17} color={colors.fg} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <AppText size={12} muted numberOfLines={1}>
          {label}
        </AppText>
        {value ? (
          <AppText size={14} weight="600" numberOfLines={2}>
            {value}
          </AppText>
        ) : null}
        {sub ? (
          <AppText size={12} muted numberOfLines={2}>
            {sub}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null)}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}>
      {content}
    </Pressable>
  ) : (
    content
  );
}

export function ChipRow({ items }: { items: ChipItem[] }) {
  const colors = useTheme();
  if (!items.length) return null;
  return (
    <View style={styles.chipsWrap}>
      {items.map((item, idx) => {
        const bg =
          item.tone === "accent"
            ? colors.accentSoft
            : item.tone === "success"
              ? "rgba(22,163,74,0.14)"
              : item.tone === "warn"
                ? "rgba(217,119,6,0.14)"
                : item.tone === "danger"
                  ? "rgba(220,38,38,0.14)"
                  : colors.soft;
        const fg =
          item.tone === "accent"
            ? colors.accent
            : item.tone === "success"
              ? colors.success
              : item.tone === "warn"
                ? colors.warn
                : item.tone === "danger"
                  ? colors.danger
                  : colors.fg;
        return (
          <View key={`${item.label}-${idx}`} style={[styles.chip, { backgroundColor: bg }]}>
            {item.icon ? <Ionicons name={item.icon} size={13} color={fg} /> : null}
            <AppText size={12} weight="600" style={{ color: fg }} numberOfLines={1}>
              {item.label}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

export function HoursCard({
  hours,
  openNow,
  acceptingOrders = true,
}: {
  hours: HoursRecord | null | undefined;
  openNow?: boolean | null;
  acceptingOrders?: boolean;
}) {
  const colors = useTheme();
  const [open, setOpen] = useState(false);

  const hasAny = DAY_ORDER.some((d) => getDayHours(hours, d.short, d.full) !== null);
  if (!hasAny && openNow == null) return null;

  const jsDay = new Date().getDay(); // 0=Sun..6=Sat
  const todayIdx = jsDay === 0 ? 6 : jsDay - 1;
  const todayDef = DAY_ORDER[todayIdx];
  const todayHours = getDayHours(hours, todayDef.short, todayDef.full);

  const todaySummary = !acceptingOrders
    ? "Paused right now"
    : !hasAny
      ? openNow
        ? "Open"
        : "Closed"
      : !todayHours || todayHours.closed || !todayHours.open || !todayHours.close
        ? "Closed today"
        : `${openNow ? "Open now" : "Closed now"} · ${formatTime12(todayHours.open)} – ${formatTime12(todayHours.close)}`;

  return (
    <View style={[styles.card, { backgroundColor: colors.surface }]}>
      <Pressable
        onPress={hasAny ? () => setOpen((v) => !v) : undefined}
        style={styles.hoursHead}
      >
        <View style={[styles.infoIcon, { backgroundColor: colors.soft }]}>
          <Ionicons name="time-outline" size={17} color={colors.fg} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText size={12} muted>
            Opening hours
          </AppText>
          <AppText size={14} weight="600">
            {todaySummary}
          </AppText>
        </View>
        {hasAny ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <AppText size={12} weight="700" style={{ color: colors.accent }}>
              {open ? "Hide" : "Week"}
            </AppText>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={15} color={colors.accent} />
          </View>
        ) : null}
      </Pressable>
      {open && hasAny ? (
        <View style={[styles.hoursBody, { borderTopColor: colors.border }]}>
          {DAY_ORDER.map((d, i) => {
            const h = getDayHours(hours, d.short, d.full);
            const isToday = i === todayIdx;
            const text = !h || h.closed || !h.open || !h.close ? "Closed" : `${formatTime12(h.open)} – ${formatTime12(h.close)}`;
            return (
              <View key={d.short} style={styles.hourRow}>
                <AppText size={13} weight={isToday ? "700" : "500"} style={isToday ? { color: colors.accent } : undefined}>
                  {d.label}
                </AppText>
                <AppText size={13} muted={!isToday} weight={isToday ? "700" : "400"}>
                  {text}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function LinkRow({
  icon = "globe-outline",
  label,
  url,
  display,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  label: string;
  url: string | null | undefined;
  display?: string;
}) {
  const colors = useTheme();
  const target = normalizeUrl(url);
  if (!target) return null;
  const shown = display || target.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return (
    <InfoRow
      icon={icon}
      label={label}
      value={shown}
      onPress={() => void Linking.openURL(target)}
      right={<Ionicons name="open-outline" size={16} color={colors.accent} />}
    />
  );
}

export function GalleryStrip({
  items,
  bucket = "listing-media",
  title = "Photos",
}: {
  items: GalleryMediaItem[];
  bucket?: string;
  title?: string;
}) {
  const colors = useTheme();
  const [preview, setPreview] = useState<string | null>(null);
  const resolved = items
    .map((m) => ({ ...m, resolvedUrl: publicMediaUrl(bucket, m.url) }))
    .filter((m): m is GalleryMediaItem & { resolvedUrl: string } => Boolean(m.resolvedUrl));
  if (!resolved.length) return null;

  return (
    <View style={{ gap: 8 }}>
      <AppText size={14} weight="700">
        {title}
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {resolved.map((m, idx) => (
          <Pressable key={`${m.resolvedUrl}-${idx}`} onPress={() => m.kind !== "video" && setPreview(m.resolvedUrl)}>
            <View style={[styles.thumbBox, { backgroundColor: colors.soft }]}>
              <Image source={{ uri: m.resolvedUrl }} style={styles.thumbImg} resizeMode="cover" />
              {m.kind === "video" ? (
                <View style={styles.videoTag}>
                  <Ionicons name="play" size={16} color="#fff" />
                </View>
              ) : null}
            </View>
          </Pressable>
        ))}
      </ScrollView>
      <Modal visible={!!preview} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <Pressable onPress={() => setPreview(null)} style={styles.modalBackdrop}>
          {preview ? <Image source={{ uri: preview }} style={{ width: "100%", height: "75%" }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { width: "100%", position: "relative" },
  coverTop: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topCircle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  heroBody: { paddingHorizontal: 20, marginTop: -38, gap: 8 },
  avatarWrap: {
    alignSelf: "flex-start",
    padding: 4,
    borderWidth: 2,
  },
  actionRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  actionBtn: {
    flex: 1,
    minWidth: 74,
    height: 44,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 10,
  },
  card: { borderRadius: radii.lg, padding: 14, gap: 10 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  infoRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
  infoIcon: { width: 34, height: 34, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.pill,
  },
  hoursHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  hoursBody: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 6 },
  hourRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  thumbBox: { width: 92, height: 92, borderRadius: 12, overflow: "hidden" },
  thumbImg: { width: "100%", height: "100%" },
  videoTag: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", alignItems: "center" },
});
