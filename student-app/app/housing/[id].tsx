import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, EmptyState, Screen } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira, unitTotal } from "@/src/lib/campus";
import { distanceKm, formatDistance, loadSavedLocation } from "@/src/lib/location";
import { startHousingChat } from "@/src/lib/messaging";
import { forget, recall, remember } from "@/src/lib/screen-cache";
import { supabase } from "@/src/lib/supabase";
import { levelLabel, loadBizMeta, metaLine, trackEvent, type BizMeta } from "@/src/lib/trust";
import { isStudentVerified, verificationGateMessage } from "@/src/lib/verification";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";
import { MediaGallery, type GalleryItem } from "@/src/components/media-gallery";

type DetailUnit = {
  id: string;
  title: string;
  unit_type: string;
  rent_base: number | null;
  fee_agent: number | null;
  fee_agreement: number | null;
  fee_caution: number | null;
  fee_service: number | null;
  rent_period: string | null;
  capacity: number | null;
  furnished: boolean | null;
  amenities: string[] | null;
  status?: string | null;
  properties: PropertyRow | PropertyRow[] | null;
};

type Slot = {
  id: string;
  starts_at: string;
  ends_at: string;
  note: string | null;
  spots_left: number;
};

function slotDay(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function slotTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function preferredWindowOptions() {
  const now = new Date();
  const make = (daysAhead: number, hour: number, label: string) => {
    const d = new Date(now);
    d.setDate(d.getDate() + daysAhead);
    d.setHours(hour, 0, 0, 0);
    return {
      value: d.toISOString(),
      label,
      sub: `${slotDay(d.toISOString())} · ${slotTime(d.toISOString())}`,
    };
  };
  const daysToSat = ((6 - now.getDay() + 7) % 7) || 7;
  return [
    make(1, 10, "Tomorrow morning"),
    make(1, 14, "Tomorrow afternoon"),
    make(2, 10, "In 2 days · morning"),
    make(2, 14, "In 2 days · afternoon"),
    make(daysToSat, 11, "This Saturday"),
  ];
}

type PropertyRow = {
  id?: string;
  title: string;
  description: string | null;
  address_public?: string | null;
  lat?: number | null;
  lng?: number | null;
  verification_label: string | null;
  business_id?: string | null;
  campus_areas: { name?: string | null } | { name?: string | null }[] | null;
};

const SELECT_WITH_BUSINESS =
  "id, title, unit_type, rent_base, fee_agent, fee_agreement, fee_caution, fee_service, rent_period, capacity, furnished, amenities, status, properties(id, title, description, address_public, lat, lng, verification_label, business_id, campus_areas(name))";
const SELECT_NO_BUSINESS =
  "id, title, unit_type, rent_base, fee_agent, fee_agreement, fee_caution, fee_service, rent_period, capacity, furnished, amenities, status, properties(id, title, description, address_public, lat, lng, verification_label, campus_areas(name))";

const { width: SCREEN_W } = Dimensions.get("window");

function areaName(property: DetailUnit["properties"]) {
  const p = Array.isArray(property) ? property[0] : property;
  const areas = p?.campus_areas;
  if (Array.isArray(areas)) return areas[0]?.name || "Nearby";
  return areas?.name || "Nearby";
}

export default function HousingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const cached = recall<{ unit: DetailUnit; media: GalleryItem[] }>(id ? `housing-unit:${id}` : null);
  const [unit, setUnit] = useState<DetailUnit | null>(cached?.unit ?? null);
  const [media, setMedia] = useState<GalleryItem[]>(cached?.media ?? []);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [bizMeta, setBizMeta] = useState<BizMeta | null>(null);
  const [agency, setAgency] = useState<{ name: string; logo_url: string | null } | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotId, setSlotId] = useState<string>("");
  const fallbackWindows = useMemo(() => preferredWindowOptions(), []);
  const [preferredWindow, setPreferredWindow] = useState<string>(fallbackWindows[0].value);
  const [distanceLabel, setDistanceLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void supabase.rpc("inspection_slots_for_unit", { p_unit: id }).then(({ data }) => {
      if (!cancelled) {
        const open = ((data as Slot[]) ?? []).filter((s) => s.spots_left > 0);
        setSlots(open);
        if (open.length) setSlotId(open[0].id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!id) {
        setError("Listing not found.");
        setLoading(false);
        return;
      }
      let res = await supabase.from("property_units").select(SELECT_WITH_BUSINESS).eq("id", id).maybeSingle();
      if (res.error) {
        res = await supabase.from("property_units").select(SELECT_NO_BUSINESS).eq("id", id).maybeSingle();
      }
      if (cancelled) return;
      if (res.error) setError(res.error.message);
      const row = (res.data as unknown as DetailUnit) || null;
      if (res.error && recall(`housing-unit:${id}`)) {
        setLoading(false);
        return;
      }
      setUnit(row);
      setLoading(false);
      if (row) {
        const p0 = Array.isArray(row.properties) ? row.properties[0] : row.properties;
        if (p0?.business_id) {
          void loadBizMeta(supabase, [p0.business_id]).then((m) => {
            if (!cancelled) setBizMeta(m[p0.business_id as string] ?? null);
          });
          void supabase
            .from("business_profiles")
            .select("display_name, logo_url")
            .eq("id", p0.business_id)
            .maybeSingle()
            .then(({ data: b }) => {
              if (!cancelled && b?.display_name) setAgency({ name: b.display_name as string, logo_url: (b.logo_url as string | null) ?? null });
            });
        }
        if (p0?.lat != null && p0?.lng != null && user) {
          void loadSavedLocation(supabase, user.id).then((loc) => {
            if (!cancelled && loc) {
              const km = distanceKm(loc, { lat: Number(p0.lat), lng: Number(p0.lng) });
              setDistanceLabel(`${formatDistance(km)} from you`);
            }
          });
        }
      }

      if (row) {
        const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
        const { data: mediaRows } = await supabase
          .from("listing_media")
          .select("url, kind, is_cover, unit_id, property_id, sort_order")
          .or(`unit_id.eq.${row.id}${property?.id ? `,property_id.eq.${property.id}` : ""}`)
          .order("sort_order", { ascending: true });
        const ordered = [...(mediaRows || [])]
          .filter((m) => Boolean(m.url))
          .sort((a, b) => {
            const aUnit = a.unit_id === row.id ? 0 : 1;
            const bUnit = b.unit_id === row.id ? 0 : 1;
            if (aUnit !== bUnit) return aUnit - bUnit;
            if (Boolean(a.is_cover) !== Boolean(b.is_cover)) return a.is_cover ? -1 : 1;
            return (a.sort_order ?? 0) - (b.sort_order ?? 0);
          });
        const urls: GalleryItem[] = ordered.map((m) => ({
          url: m.url as string,
          kind: m.kind === "video" ? "video" : "image",
        }));
        if (!cancelled) setMedia(urls);
        remember(`housing-unit:${id}`, { unit: row, media: urls });
      } else {
        forget(`housing-unit:${id}`);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [id, user]);

  useEffect(() => {
    if (id && user) trackEvent(supabase, user.id, "view", "property_unit", id);
  }, [id, user]);

  useEffect(() => {
    if (!id || !user) {
      setSaved(false);
      return;
    }
    let cancelled = false;
    async function loadSaved() {
      const { data } = await supabase.from("saved_units").select("unit_id").eq("user_id", user!.id).eq("unit_id", id).maybeSingle();
      if (!cancelled) setSaved(Boolean(data));
    }
    void loadSaved();
    return () => {
      cancelled = true;
    };
  }, [id, user]);

  function requireAuth() {
    if (user) return true;
    router.push("/(auth)/login");
    return false;
  }

  function finish(err: { message: string } | null, okText: string) {
    setBusy(null);
    setActionStatus(err ? { kind: "error", text: err.message } : { kind: "ok", text: okText });
    return !err;
  }

  async function toggleSave() {
    if (!requireAuth() || !user || !unit) return;
    setBusy("save");
    setActionStatus(null);
    if (saved) {
      const { error: e } = await supabase.from("saved_units").delete().eq("user_id", user.id).eq("unit_id", unit.id);
      if (finish(e, "Removed from saved.")) setSaved(false);
      return;
    }
    const { error: e } = await supabase.from("saved_units").upsert({ user_id: user.id, unit_id: unit.id });
    if (finish(e, "Saved.")) {
      setSaved(true);
      trackEvent(supabase, user.id, "save", "property_unit", unit.id);
    }
  }

  async function onBook() {
    if (!requireAuth() || !user || !unit) return;
    if (unit.status && unit.status !== "available") {
      setActionStatus({ kind: "error", text: "Unavailable right now." });
      return;
    }
    if (slots.length && !slotId) {
      setActionStatus({ kind: "error", text: "Select a viewing time." });
      return;
    }
    setBusy("book");
    setActionStatus(null);
    const chosen = slots.find((s) => s.id === slotId);
    const { error: e } = await supabase.from("inspection_requests").insert({
      unit_id: unit.id,
      student_id: user.id,
      slot_id: chosen?.id ?? null,
      message: "Viewing request",
      preferred_at: chosen?.starts_at ?? preferredWindow,
    });
    if (
      finish(
        e,
        chosen ? `Requested for ${slotDay(chosen.starts_at)}, ${slotTime(chosen.starts_at)}.` : "Viewing requested.",
      ) &&
      chosen
    ) {
      const remaining = slots.filter((s) => s.id !== chosen.id);
      setSlots(remaining);
      setSlotId(remaining[0]?.id ?? "");
    }
    if (!e) router.push("/viewings");
  }

  async function onMessage() {
    if (!requireAuth() || !user || !unit) return;
    const verified = await isStudentVerified(supabase, user.id);
    if (!verified) {
      setActionStatus({ kind: "error", text: verificationGateMessage() });
      router.push("/verify");
      return;
    }
    const property = Array.isArray(unit.properties) ? unit.properties[0] : unit.properties;
    if (!property?.business_id) {
      setActionStatus({ kind: "error", text: "No agent linked to this listing." });
      return;
    }
    setBusy("message");
    setActionStatus(null);
    try {
      const conversationId = await startHousingChat(supabase, {
        studentId: user.id,
        unitId: unit.id,
        businessId: property.business_id,
        subject: `Housing: ${unit.title}`,
        message: `Hi — I'm interested in ${unit.title}. Is it available?`,
      });
      trackEvent(supabase, user.id, "start_chat", "property_unit", unit.id);
      setBusy(null);
      router.push(`/inbox/${conversationId}`);
    } catch (e) {
      finish({ message: e instanceof Error ? e.message : "Could not start chat." }, "");
    }
  }

  const chips = useMemo(() => {
    if (!unit) return [];
    const list: { icon: keyof typeof Ionicons.glyphMap; label: string }[] = [];
    list.push({ icon: "home-outline", label: (unit.unit_type || "room").replaceAll("_", " ") });
    if (unit.capacity) {
      list.push({ icon: "people-outline", label: unit.capacity === 1 ? "1 person" : `${unit.capacity} people` });
    }
    if (unit.furnished != null) {
      list.push({ icon: "bed-outline", label: unit.furnished ? "Furnished" : "Unfurnished" });
    }
    for (const a of (unit.amenities || []).slice(0, 4)) {
      list.push({ icon: "checkmark-circle-outline", label: a });
    }
    return list;
  }, [unit]);

  if (loading) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.fg} />
        </View>
      </Screen>
    );
  }

  if (!unit) {
    return (
      <Screen>
        <EmptyState title="Listing not found" description={error || "Unavailable."} />
      </Screen>
    );
  }

  const property = Array.isArray(unit.properties) ? unit.properties[0] : unit.properties;
  const total = unitTotal(unit);
  const description = property?.description || "";
  const shortDesc = description.length > 160 && !descExpanded ? `${description.slice(0, 160).trim()}…` : description;

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <MediaGallery items={media} height={320} index={heroIndex} onIndexChange={setHeroIndex} placeholderColor={colors.heroBg} />
          <View style={[styles.heroActions, { paddingTop: insets.top + 8 }]}>
            <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/housing"))} style={styles.round}>
              <Ionicons name="arrow-back" size={18} color="#111" />
            </Pressable>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable onPress={toggleSave} style={styles.round}>
                <Ionicons name={saved ? "heart" : "heart-outline"} size={18} color={saved ? colors.danger : "#111"} />
              </Pressable>
              <Pressable
                onPress={() => void Share.share({ message: `CampusOS housing: ${unit.title} — ${formatNaira(total)}` })}
                style={styles.round}
              >
                <Ionicons name="share-outline" size={18} color="#111" />
              </Pressable>
            </View>
          </View>
          {media.length > 1 ? (
            <View style={styles.dots}>
              {media.slice(0, 5).map((_, i) => (
                <Pressable
                  key={i}
                  onPress={() => setHeroIndex(i)}
                  style={[styles.dot, { backgroundColor: i === heroIndex ? "#fff" : "rgba(255,255,255,0.45)", width: i === heroIndex ? 18 : 6 }]}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View style={[styles.sheet, { backgroundColor: colors.bg, marginTop: -28 }]}>
          <View style={styles.titleRow}>
            <View style={{ flex: 1, gap: 4, paddingRight: 8 }}>
              <AppText size={22} weight="700">
                {unit.title}
              </AppText>
              {property?.title && property.title !== unit.title ? (
                <AppText size={14} weight="600" muted>
                  {property.title}
                </AppText>
              ) : null}
              {property?.business_id ? (
                <Pressable
                  onPress={() => router.push(`/explore/business/${property.business_id}` as never)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
                >
                  <Ionicons name="storefront-outline" size={14} color={colors.accent} />
                  <AppText size={13} weight="700" style={{ color: colors.accent }}>
                    {agency?.name ? `${agency.name} · View profile` : "View landlord / agent profile"}
                  </AppText>
                  <Ionicons name="chevron-forward" size={14} color={colors.accent} />
                </Pressable>
              ) : null}
              {bizMeta && (metaLine(bizMeta) || levelLabel(bizMeta.level) || bizMeta.endorsed) ? (
                <AppText size={12} weight="600">
                  {[metaLine(bizMeta), levelLabel(bizMeta.level), bizMeta.endorsed ? "School-approved" : null].filter(Boolean).join(" · ")}
                </AppText>
              ) : null}
              <AppText muted size={13}>
                {[
                  areaName(unit.properties),
                  property?.address_public,
                  distanceLabel,
                  property?.verification_label?.replaceAll("_", " "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </AppText>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <AppText weight="700" size={16}>
                {formatNaira(unit.rent_base)}
              </AppText>
              <AppText muted size={12}>
                /{unit.rent_period || "year"}
              </AppText>
            </View>
          </View>

          {media.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {media.slice(0, 8).map((item, i) => (
                <Pressable key={`${item.url}-${i}`} onPress={() => setHeroIndex(i)}>
                  <View>
                    <Image source={{ uri: item.kind === "video" ? undefined : item.url }} style={[styles.thumb, item.kind === "video" && { backgroundColor: "#1a1428" }]} />
                    {item.kind === "video" ? (
                      <View style={styles.thumbPlay}>
                        <Ionicons name="play" size={22} color="#fff" />
                      </View>
                    ) : null}
                  </View>
                  {i === 7 && media.length > 8 ? (
                    <View style={styles.moreOverlay}>
                      <AppText size={12} weight="700" style={{ color: "#fff" }}>
                        +{media.length - 7}
                      </AppText>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {chips.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {chips.map((c) => (
                <View key={c.label} style={[styles.chip, { borderColor: colors.border }]}>
                  <Ionicons name={c.icon} size={14} color={colors.muted} />
                  <AppText size={12} muted>
                    {c.label}
                  </AppText>
                </View>
              ))}
            </ScrollView>
          ) : null}

          {description ? (
            <View style={{ gap: 6 }}>
              <AppText weight="700" size={16}>
                About
              </AppText>
              <AppText muted size={14}>
                {shortDesc}
              </AppText>
              {description.length > 160 ? (
                <Pressable onPress={() => setDescExpanded((v) => !v)}>
                  <AppText size={14} weight="600" style={{ color: colors.accent }}>
                    {descExpanded ? "Show less" : "Read more"}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <View style={[styles.panel, { backgroundColor: colors.surface }]}>
            <AppText weight="700" size={16}>
              Move-in breakdown
            </AppText>
            <FeeRow label="Base rent" value={`${formatNaira(unit.rent_base)} / ${unit.rent_period || "year"}`} />
            <FeeRow label="Agent" value={formatNaira(unit.fee_agent)} />
            <FeeRow label="Agreement" value={formatNaira(unit.fee_agreement)} />
            <FeeRow label="Caution" value={formatNaira(unit.fee_caution)} />
            <FeeRow label="Service" value={formatNaira(unit.fee_service)} />
            <FeeRow label="Total" value={formatNaira(total)} bold />
            <AppText muted size={12} style={{ marginTop: 4 }}>
              Inspect first; pay the agent&apos;s offer in CampusOS wallet.
            </AppText>
          </View>

          {unit.status && unit.status !== "available" ? (
            <View style={[styles.panel, { backgroundColor: colors.surface }]}>
              <AppText weight="700" size={15}>
                {unit.status === "reserved" ? "Reserved" : "Unavailable"}
              </AppText>
              <AppText muted size={13}>
                {unit.status === "reserved" ? "Currently held for another student." : "Not taking viewings right now."}
              </AppText>
            </View>
          ) : slots.length ? (
            <Select
              label="Viewing time"
              placeholder="Choose a slot"
              value={slotId}
              options={slots.slice(0, 20).map((s) => ({
                value: s.id,
                label: `${slotDay(s.starts_at)} · ${slotTime(s.starts_at)}`,
                sub: `${s.spots_left} spot${s.spots_left === 1 ? "" : "s"} left${s.note ? ` · ${s.note}` : ""}`,
              }))}
              onChange={setSlotId}
            />
          ) : (
            <Select
              label="Preferred viewing window"
              value={preferredWindow}
              options={fallbackWindows}
              onChange={setPreferredWindow}
            />
          )}

          {actionStatus ? (
            <AppText size={13} style={{ color: actionStatus.kind === "ok" ? colors.success : colors.danger }}>
              {actionStatus.text}
            </AppText>
          ) : null}

          <Button
            title="Report listing"
            variant="ghost"
            onPress={() => {
              if (requireAuth()) router.push({ pathname: "/report", params: { type: "property_unit", id: unit.id, title: unit.title } });
            }}
          />
        </View>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(insets.bottom, 14), backgroundColor: colors.bg, borderTopColor: colors.border },
        ]}
      >
        <View style={{ flex: 1 }}>
          <AppText weight="700" size={16}>
            {formatNaira(total)} total
          </AppText>
          <AppText muted size={12}>
            {formatNaira(unit.rent_base)}/{unit.rent_period || "year"}
          </AppText>
        </View>
        <Pressable
          onPress={() => void onMessage()}
          disabled={busy === "message"}
          style={[styles.msgBtn, { borderColor: colors.border, opacity: busy === "message" ? 0.6 : 1 }]}
        >
          <Ionicons name="chatbubble-outline" size={16} color={colors.fg} />
          <AppText weight="600" size={13}>
            Message
          </AppText>
        </Pressable>
        <Pressable
          onPress={() => void onBook()}
          disabled={busy === "book" || (unit.status != null && unit.status !== "available")}
          style={[
            styles.bookBtn,
            {
              backgroundColor: colors.inverseBg,
              opacity: busy === "book" || (unit.status != null && unit.status !== "available") ? 0.5 : 1,
            },
          ]}
        >
          <AppText weight="700" size={14} style={{ color: colors.inverseFg }}>
            {busy === "book" ? "…" : "Book"}
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

function FeeRow({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={styles.feeRow}>
      <AppText muted size={13}>
        {label}
      </AppText>
      <AppText weight={bold ? "700" : "500"} size={14}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  hero: { width: SCREEN_W, height: 320 },
  heroActions: { position: "absolute", left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center" },
  dots: { position: "absolute", bottom: 40, left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: 5 },
  dot: { height: 6, borderRadius: 3 },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 22, gap: 16 },
  titleRow: { flexDirection: "row", alignItems: "flex-start" },
  thumb: { width: 72, height: 72, borderRadius: 14 },
  thumbPlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" },
  moreOverlay: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.45)", borderRadius: 14, alignItems: "center", justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.pill, paddingHorizontal: 12, paddingVertical: 8 },
  panel: { borderRadius: radii.lg, padding: 16, gap: 10 },
  feeRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", gap: 8 },
  msgBtn: { height: 48, paddingHorizontal: 14, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", gap: 6 },
  bookBtn: { height: 48, paddingHorizontal: 22, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
});
