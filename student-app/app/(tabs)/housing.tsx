import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  AppText,
  Chip,
  EmptyState,
  Screen,
  SearchBar,
  TAB_BAR_CLEARANCE,
} from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import {
  formatNaira,
  getStudentCampus,
  unitTotal,
  type StudentCampus,
} from "@/src/lib/campus";
import {
  distanceKm,
  formatDistance,
  loadSavedLocation,
  type SavedLocation,
} from "@/src/lib/location";
import { recall, remember, useRestoreScreen } from "@/src/lib/screen-cache";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { levelLabel, loadBizMeta, loadFeatured, metaLine, trackEvent, type BizMeta } from "@/src/lib/trust";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type HousingUnit = {
  id: string;
  title: string;
  unit_type: string;
  rent_base: number | null;
  fee_agent: number | null;
  fee_agreement: number | null;
  fee_caution: number | null;
  fee_service: number | null;
  rent_period?: string | null;
  coverUrl?: string | null;
  saved?: boolean;
  properties:
    | {
        id?: string;
        business_id?: string | null;
        title: string;
        campus_id: string;
        verification_label: string | null;
        lat?: number | null;
        lng?: number | null;
        campus_areas:
          | { name?: string | null }
          | { name?: string | null }[]
          | null;
      }
    | {
        id?: string;
        business_id?: string | null;
        title: string;
        campus_id: string;
        verification_label: string | null;
        lat?: number | null;
        lng?: number | null;
        campus_areas:
          | { name?: string | null }
          | { name?: string | null }[]
          | null;
      }[]
    | null;
};

type Snapshot = {
  campus: StudentCampus | null;
  home: SavedLocation | null;
  units: HousingUnit[];
  meta: Record<string, BizMeta>;
  featured: string[];
};

function areaName(property: HousingUnit["properties"]) {
  const p = Array.isArray(property) ? property[0] : property;
  const areas = p?.campus_areas;
  if (Array.isArray(areas)) return areas[0]?.name || "Nearby";
  return areas?.name || "Nearby";
}

export default function HousingScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const { isExamPrep, goals } = useStudentKind();
  const examCampusId = goals.campusId;
  const cacheKey = user ? `housing:${user.id}:${examCampusId ?? ""}` : null;
  const cached = recall<Snapshot>(cacheKey);
  const [campus, setCampus] = useState<StudentCampus | null>(cached?.campus ?? null);
  const [units, setUnits] = useState<HousingUnit[]>(cached?.units ?? []);
  const [loading, setLoading] = useState(!cached);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [home, setHome] = useState<SavedLocation | null>(cached?.home ?? null);
  const [meta, setMeta] = useState<Record<string, BizMeta>>(cached?.meta ?? {});
  const [featured, setFeatured] = useState<Set<string>>(new Set(cached?.featured ?? []));
  const [onlyApproved, setOnlyApproved] = useState(false);

  const applySnapshot = useCallback((s: Snapshot) => {
    setCampus(s.campus);
    setHome(s.home);
    setUnits(s.units);
    setMeta(s.meta);
    setFeatured(new Set(s.featured));
    setLoading(false);
  }, []);
  useRestoreScreen<Snapshot>(cacheKey, loading, applySnapshot);

  const load = useCallback(async () => {
    if (!user) return;
    const key = `housing:${user.id}:${examCampusId ?? ""}`;
    setError(null);
    try {
      const [campusRow, homeRow] = await Promise.all([
        getStudentCampus(supabase, user.id),
        loadSavedLocation(supabase, user.id),
      ]);
      setCampus(campusRow);
      setHome(homeRow);
      if (!campusRow) {
        setUnits([]);
        remember(key, { campus: null, home: homeRow, units: [], meta: {}, featured: [] } satisfies Snapshot, true);
        return;
      }

      const { data, error: queryError } = await supabase
        .from("property_units")
        .select(
          "id, title, unit_type, rent_base, fee_agent, fee_agreement, fee_caution, fee_service, rent_period, properties!inner(id, business_id, title, campus_id, verification_label, is_published, lat, lng, campus_areas(name))",
        )
        .eq("is_published", true)
        .eq("status", "available")
        .eq("properties.is_published", true)
        .eq("properties.campus_id", campusRow.campusId)
        .order("created_at", { ascending: false })
        .limit(40);

      if (queryError) {
        setError(queryError.message);
        if (!recall(key)) setUnits([]);
        return;
      }

      const filtered = ((data as HousingUnit[]) || []).filter((unit) => {
        const property = Array.isArray(unit.properties)
          ? unit.properties[0]
          : unit.properties;
        return property?.verification_label !== "unverified";
      });

      const bizIds = filtered
        .map((u) => (Array.isArray(u.properties) ? u.properties[0]?.business_id : u.properties?.business_id))
        .filter((v): v is string => Boolean(v));
      const [feat, bizMeta] = await Promise.all([loadFeatured(supabase), loadBizMeta(supabase, bizIds)]);
      setFeatured(feat);
      setMeta(bizMeta);

      const ids = filtered.map((u) => u.id);
      const coverByUnit: Record<string, string> = {};
      const savedSet = new Set<string>();
      const propertyIds = Array.from(
        new Set(
          filtered
            .map((u) => (Array.isArray(u.properties) ? u.properties[0]?.id : u.properties?.id))
            .filter((v): v is string => Boolean(v)),
        ),
      );

      if (ids.length) {
        const [{ data: mediaRows }, { data: savedRows }] = await Promise.all([
          supabase
            .from("listing_media")
            .select("unit_id, property_id, url, kind, is_cover, sort_order")
            .or(
              `unit_id.in.(${ids.join(",")})${propertyIds.length ? `,property_id.in.(${propertyIds.join(",")})` : ""}`,
            )
            .eq("kind", "image")
            .order("is_cover", { ascending: false })
            .order("sort_order", { ascending: true }),
          supabase
            .from("saved_units")
            .select("unit_id")
            .eq("user_id", user.id)
            .in("unit_id", ids),
        ]);
        const coverByProperty: Record<string, string> = {};
        for (const row of mediaRows || []) {
          if (!row.url) continue;
          if (row.unit_id && !coverByUnit[row.unit_id]) coverByUnit[row.unit_id] = row.url;
          if (row.property_id && !row.unit_id && !coverByProperty[row.property_id]) {
            coverByProperty[row.property_id] = row.url;
          }
        }
        // Rooms without their own photo use the property cover.
        for (const u of filtered) {
          const pid = Array.isArray(u.properties) ? u.properties[0]?.id : u.properties?.id;
          if (!coverByUnit[u.id] && pid && coverByProperty[pid]) {
            coverByUnit[u.id] = coverByProperty[pid];
          }
        }
        for (const row of savedRows || []) {
          if (row.unit_id) savedSet.add(row.unit_id);
        }
      }

      const nextUnits = filtered.map((u) => ({
        ...u,
        coverUrl: coverByUnit[u.id] || null,
        saved: savedSet.has(u.id),
      }));
      setUnits(nextUnits);
      remember(
        key,
        { campus: campusRow, home: homeRow, units: nextUnits, meta: bizMeta, featured: Array.from(feat) } satisfies Snapshot,
        true,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load housing.");
      if (!recall(key)) setUnits([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // examCampusId: reload when an exam candidate picks a different school
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, examCampusId]);

  useEffect(() => {
    if (!recall(cacheKey)) setLoading(true);
    void load();
    // cacheKey follows load's own deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function toggleSave(unitId: string, currentlySaved: boolean) {
    if (!user) {
      router.push("/(auth)/login");
      return;
    }
    setUnits((prev) =>
      prev.map((u) =>
        u.id === unitId ? { ...u, saved: !currentlySaved } : u,
      ),
    );
    if (currentlySaved) {
      await supabase
        .from("saved_units")
        .delete()
        .eq("user_id", user.id)
        .eq("unit_id", unitId);
    } else {
      await supabase
        .from("saved_units")
        .upsert({ user_id: user.id, unit_id: unitId });
      trackEvent(supabase, user.id, "save", "property_unit", unitId);
    }
  }

  const types = useMemo(() => {
    const set = new Set(
      units.map((u) => (u.unit_type || "room").replaceAll("_", " ")),
    );
    return ["All", ...Array.from(set).slice(0, 5)];
  }, [units]);

  const distanceOf = useCallback(
    (unit: HousingUnit) => {
      const p = Array.isArray(unit.properties) ? unit.properties[0] : unit.properties;
      if (!home || p?.lat == null || p?.lng == null) return null;
      return distanceKm(home, { lat: p.lat, lng: p.lng });
    },
    [home],
  );

  const metaOf = useCallback(
    (unit: HousingUnit) => {
      const p = Array.isArray(unit.properties) ? unit.properties[0] : unit.properties;
      return p?.business_id ? meta[p.business_id] : undefined;
    },
    [meta],
  );

  const visible = useMemo(() => {
    const list = units.filter((unit) => {
      if (onlyApproved && !metaOf(unit)?.endorsed) return false;
      const type = (unit.unit_type || "room").replaceAll("_", " ");
      const matchesType = filter === "All" || type === filter;
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        unit.title.toLowerCase().includes(q) ||
        areaName(unit.properties).toLowerCase().includes(q);
      return matchesType && matchesQuery;
    });
    const isFeat = (u: HousingUnit) => (featured.has(`property_unit:${u.id}`) ? 0 : metaOf(u)?.premium ? 1 : 2);
    return [...list].sort(
      (a, b) =>
        isFeat(a) - isFeat(b) ||
        (home ? (distanceOf(a) ?? Infinity) - (distanceOf(b) ?? Infinity) : 0),
    );
  }, [units, filter, query, home, distanceOf, onlyApproved, metaOf, featured]);

  return (
    <Screen padded={false} tabClearance>
      <View style={styles.top}>
        <AppText size={28} weight="700">
          Housing
        </AppText>
        <AppText muted size={14}>
          {campus
            ? `${campus.institutionName} · ${campus.campusName}`
            : "Campus not selected"}
          {home ? " · nearest first" : ""}
        </AppText>
        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder="Search rooms or areas…"
        />
      </View>

      <FlatList
        horizontal
        data={types}
        keyExtractor={(item) => item}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={{ flexGrow: 0, marginBottom: 8 }}
        ListHeaderComponent={
          <Chip label="School-approved" active={onlyApproved} onPress={() => setOnlyApproved((v) => !v)} />
        }
        renderItem={({ item }) => (
          <Chip
            label={item}
            active={filter === item}
            onPress={() => setFilter(item)}
          />
        )}
      />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.fg} />
        </View>
      ) : !campus ? (
        <View style={{ padding: 20 }}>
          <EmptyState
            title={isExamPrep ? "Choose the school you want" : "Choose your campus first"}
            description={
              isExamPrep
                ? "Pick the school you plan to attend in Exam goals and we will show houses around it."
                : "Pick your school in Campus settings, then refresh here."
            }
          />
          <Pressable
            onPress={() => router.push(isExamPrep ? "/exam-goals" : "/onboarding")}
            style={[styles.cta, { backgroundColor: colors.accent }]}
          >
            <AppText weight="700" style={{ color: colors.onAccent }}>
              {isExamPrep ? "Choose school" : "Set campus"}
            </AppText>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingBottom: TAB_BAR_CLEARANCE,
            gap: 12,
            flexGrow: 1,
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
              tintColor={colors.fg}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="No rooms for this campus yet"
              description={
                error || "Widen filters or check back soon."
              }
            />
          }
          renderItem={({ item }) => {
            const property = Array.isArray(item.properties)
              ? item.properties[0]
              : item.properties;
            const total = unitTotal(item);
            const period = item.rent_period || "term";
            return (
              <Pressable
                onPress={() => router.push(`/housing/${item.id}`)}
                style={({ pressed }) => [
                  styles.card,
                  {
                    backgroundColor: colors.surface,
                    opacity: pressed ? 0.94 : 1,
                  },
                ]}
              >
                <View style={styles.thumbWrap}>
                  {item.coverUrl ? (
                    <Image
                      source={{ uri: item.coverUrl }}
                      style={styles.thumb}
                    />
                  ) : (
                    <View
                      style={[
                        styles.thumb,
                        {
                          backgroundColor: colors.heroBg,
                          alignItems: "center",
                          justifyContent: "center",
                        },
                      ]}
                    >
                      <Ionicons
                        name="home-outline"
                        size={28}
                        color={colors.heroMuted}
                      />
                    </View>
                  )}
                  <View style={styles.badge}>
                    <Ionicons name="star" size={11} color="#F5B301" />
                    <AppText size={11} weight="700">
                      {(property?.verification_label || "listed")
                        .replaceAll("_", " ")
                        .slice(0, 10)}
                    </AppText>
                  </View>
                </View>

                <View style={styles.info}>
                  <AppText weight="700" size={15} numberOfLines={1}>
                    {item.title}
                    {featured.has(`property_unit:${item.id}`) ? "  · Featured" : ""}
                  </AppText>
                  {(() => {
                    const m = metaOf(item);
                    const line = [metaLine(m), m ? levelLabel(m.level) : null, m?.endorsed ? "School-approved" : null]
                      .filter(Boolean)
                      .join(" · ");
                    return line || m?.premium ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        {line ? (
                          <AppText size={11} weight="600" numberOfLines={1} style={{ flexShrink: 1 }}>
                            {line}
                          </AppText>
                        ) : null}
                      </View>
                    ) : null;
                  })()}
                  <View style={styles.locRow}>
                    <Ionicons
                      name="location-outline"
                      size={13}
                      color={colors.muted}
                    />
                    <AppText muted size={12} numberOfLines={1}>
                      {(() => {
                        const km = distanceOf(item);
                        return km != null ? `${formatDistance(km)} · ` : "";
                      })()}
                      {areaName(item.properties)}
                      {property?.title ? ` · ${property.title}` : ""}
                    </AppText>
                  </View>
                  <AppText weight="700" size={14} style={{ marginTop: 4 }}>
                    {formatNaira(total)}
                    <AppText muted size={12}>
                      {" "}
                      /{period}
                    </AppText>
                  </AppText>
                </View>

                <Pressable
                  onPress={(e) => {
                    e.stopPropagation?.();
                    void toggleSave(item.id, Boolean(item.saved));
                  }}
                  hitSlop={10}
                  style={styles.heartBtn}
                >
                  <Ionicons
                    name={item.saved ? "heart" : "heart-outline"}
                    size={22}
                    color={item.saved ? colors.danger : colors.muted}
                  />
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 20, paddingTop: 8, gap: 12, marginBottom: 8 },
  chips: { paddingHorizontal: 20, gap: 8 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  cta: {
    marginTop: 16,
    height: 48,
    borderRadius: radii.md,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderRadius: radii.lg,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 108,
  },
  thumbWrap: {
    width: 88,
    height: 88,
    borderRadius: 18,
    overflow: "hidden",
  },
  thumb: {
    width: "100%",
    height: "100%",
  },
  badge: {
    position: "absolute",
    top: 6,
    left: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "rgba(255,255,255,0.92)",
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 8,
  },
  info: {
    flex: 1,
    gap: 3,
    paddingRight: 4,
  },
  locRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  heartBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
});
