import { schoolOnly } from "@/src/components/school-only";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Select } from "@/src/components/picker-sheet";
import {
  AppText,
  EmptyState,
  Screen,
  SearchBar,
  TAB_BAR_CLEARANCE,
} from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira, getStudentCampus } from "@/src/lib/campus";
import {
  BUSINESS_CHIPS,
  MARKETPLACE_CHIPS,
  filterBusinesses,
  filterListings,
  inferBusinessChipFromQuery,
  inferMarketplaceChipFromQuery,
  businessTypeLabel,
  type BusinessChip,
  type MarketMode,
  type MarketplaceChip,
} from "@/src/lib/market-discovery";
import { recall, remember, useRestoreScreen } from "@/src/lib/screen-cache";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { levelLabel, loadBizMeta, loadFeatured, metaLine, type BizMeta } from "@/src/lib/trust";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type BusinessRow = {
  id: string;
  display_name: string;
  business_type: string | null;
  bio: string | null;
  logo_url: string | null;
  cover_url: string | null;
  discovery_tags: string[] | null;
  verification_label: string | null;
};

type ListingRow = {
  id: string;
  title: string;
  kind: string | null;
  category: string | null;
  price: number | null;
  image_url: string | null;
  condition: string | null;
};

type Snapshot = {
  hasCampus: boolean;
  businesses: BusinessRow[];
  listings: ListingRow[];
  meta: Record<string, BizMeta>;
  featured: string[];
};

type BizTrustFilter = "all" | "approved" | "verified" | "open";
type BizSort = "recommended" | "name";
type ConditionFilter = "all" | "new" | "like_new" | "good" | "fair";
type ListingSort = "featured" | "price_asc" | "price_desc";

export default schoolOnly(MarketHubScreen, { redirect: "/(tabs)/housing" });

function MarketHubScreen() {
  const { user } = useAuth();
  const colors = useTheme();
  const params = useLocalSearchParams<{ mode?: string; chip?: string }>();
  const { isExamPrep, goals } = useStudentKind();
  const examCampusId = goals.campusId;
  const snapKey = user ? `marketplace:${user.id}:${isExamPrep ? "exam" : "campus"}` : null;
  const snap = recall<Snapshot>(snapKey);
  const [hasCampus, setHasCampus] = useState(snap?.hasCampus ?? true);
  const bizOptions = useMemo(
    () =>
      (isExamPrep ? BUSINESS_CHIPS.filter((c) => c.key !== "food") : BUSINESS_CHIPS).map((c) => ({
        value: c.key,
        label: c.label,
      })),
    [isExamPrep],
  );
  const mktOptions = useMemo(
    () => MARKETPLACE_CHIPS.map((c) => ({ value: c.key, label: c.label })),
    [],
  );

  const [mode, setMode] = useState<MarketMode>(
    params.mode === "marketplace" ? "marketplace" : "business",
  );
  const [query, setQuery] = useState("");
  const [bizChip, setBizChip] = useState<BusinessChip>(
    (params.chip as BusinessChip) || "all",
  );
  const [bizTrust, setBizTrust] = useState<BizTrustFilter>("all");
  const [bizSort, setBizSort] = useState<BizSort>("recommended");
  const [mktChip, setMktChip] = useState<MarketplaceChip>("all");
  const [condFilter, setCondFilter] = useState<ConditionFilter>("all");
  const [mktSort, setMktSort] = useState<ListingSort>("featured");

  const [businesses, setBusinesses] = useState<BusinessRow[]>(snap?.businesses ?? []);
  const [listings, setListings] = useState<ListingRow[]>(snap?.listings ?? []);
  const [loading, setLoading] = useState(!snap);
  const [refreshing, setRefreshing] = useState(false);
  const [meta, setMeta] = useState<Record<string, BizMeta>>(snap?.meta ?? {});
  const [featured, setFeatured] = useState<Set<string>>(new Set(snap?.featured ?? []));

  useRestoreScreen<Snapshot>(snapKey, loading, (saved) => {
    setHasCampus(saved.hasCampus);
    setBusinesses(saved.businesses);
    setListings(saved.listings);
    setMeta(saved.meta);
    setFeatured(new Set(saved.featured));
    setLoading(false);
  });

  useEffect(() => {
    if (params.mode === "business" && params.chip) {
      setMode("business");
      const next = (isExamPrep && params.chip === "food" ? "all" : params.chip) as BusinessChip;
      setBizChip(next);
    }
  }, [params.mode, params.chip, isExamPrep]);

  useEffect(() => {
    if (isExamPrep && bizChip === "food") setBizChip("all");
    if (isExamPrep && bizTrust === "open") setBizTrust("all");
  }, [isExamPrep, bizChip, bizTrust]);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const campus = await getStudentCampus(supabase, user.id);
      setHasCampus(Boolean(campus));
      if (!campus) {
        setBusinesses([]);
        setListings([]);
        remember<Snapshot>(snapKey, { hasCampus: false, businesses: [], listings: [], meta: {}, featured: [] }, true);
        return;
      }

      const nowIso = new Date().toISOString();
      const [bizRes, listRes] = await Promise.all([
        supabase
          .from("business_profiles")
          .select(
            "id, display_name, business_type, bio, logo_url, cover_url, discovery_tags, verification_label",
          )
          .eq("campus_id", campus.campusId)
          .eq("is_active", true)
          .eq("setup_complete", true)
          .in(
            "business_type",
            isExamPrep
              ? ["campus_service", "marketplace_seller"]
              : ["food_vendor", "campus_service", "marketplace_seller"],
          )
          .order("display_name", { ascending: true })
          .limit(80),
        supabase
          .from("marketplace_listings")
          .select("id, title, kind, category, price, image_url, condition")
          .eq("campus_id", campus.campusId)
          .eq("status", "active")
          .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
          .order("created_at", { ascending: false })
          .limit(60),
      ]);

      const [feat, bizMeta] = await Promise.all([
        loadFeatured(supabase),
        loadBizMeta(
          supabase,
          ((bizRes.data as BusinessRow[]) || []).map((b) => b.id),
          { checkOpen: ((bizRes.data as BusinessRow[]) || []).filter((b) => b.business_type === "food_vendor").map((b) => b.id) },
        ),
      ]);
      setFeatured(feat);
      setMeta(bizMeta);
      const prev = recall<Snapshot>(snapKey);
      const nextBiz = bizRes.error ? (prev?.businesses ?? []) : ((bizRes.data as BusinessRow[]) || []);
      const nextList = listRes.error ? (prev?.listings ?? []) : ((listRes.data as ListingRow[]) || []);
      if (!bizRes.error) setBusinesses(nextBiz);
      if (!listRes.error) setListings(nextList);
      remember<Snapshot>(
        snapKey,
        { hasCampus: true, businesses: nextBiz, listings: nextList, meta: bizMeta, featured: Array.from(feat) },
        true,
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, snapKey, isExamPrep, examCampusId]);

  useFocusEffect(
    useCallback(() => {
      if (!recall(snapKey)) setLoading(true);
      void load();
    }, [load, snapKey]),
  );

  useEffect(() => {
    if (mode === "business") {
      const intent = inferBusinessChipFromQuery(query);
      if (intent) setBizChip(intent);
    } else {
      const intent = inferMarketplaceChipFromQuery(query);
      if (intent) setMktChip(intent);
    }
  }, [query, mode]);

  const visibleBusinesses = useMemo(() => {
    const base = filterBusinesses(businesses, bizChip, query).filter((b) => {
      const m = meta[b.id];
      if (bizTrust === "approved" && !m?.endorsed) return false;
      if (bizTrust === "verified" && (!m || m.level === "basic")) return false;
      if (bizTrust === "open" && m?.open !== true) return false;
      return true;
    });
    if (bizSort === "name") {
      return [...base].sort((a, b) => a.display_name.localeCompare(b.display_name));
    }
    const rank = (b: BusinessRow) =>
      (featured.has(`business:${b.id}`) ? 0 : meta[b.id]?.premium ? 1 : 2) + (meta[b.id]?.open === false ? 3 : 0);
    return [...base].sort((a, b) => rank(a) - rank(b));
  }, [businesses, bizChip, query, meta, featured, bizTrust, bizSort]);

  const visibleListings = useMemo(() => {
    const base = filterListings(listings, mktChip, query).filter((l) => {
      if (condFilter === "all") return true;
      return (l.condition || "").toLowerCase() === condFilter;
    });
    if (mktSort === "price_asc") {
      return [...base].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    }
    if (mktSort === "price_desc") {
      return [...base].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    }
    return [...base].sort(
      (a, b) => Number(featured.has(`marketplace_listing:${b.id}`)) - Number(featured.has(`marketplace_listing:${a.id}`)),
    );
  }, [listings, mktChip, query, featured, condFilter, mktSort]);

  return (
    <Screen padded={false} tabClearance>
      <View style={styles.top}>
        <View style={styles.topRow}>
          <View style={[styles.segment, { backgroundColor: colors.surface, flex: 1 }]}>
            <Pressable
              onPress={() => setMode("business")}
              style={[
                styles.segmentBtn,
                mode === "business" && { backgroundColor: colors.inverseBg },
              ]}
            >
              <AppText
                size={13}
                weight="700"
                style={{ color: mode === "business" ? colors.inverseFg : colors.muted }}
              >
                Business
              </AppText>
            </Pressable>
            <Pressable
              onPress={() => setMode("marketplace")}
              style={[
                styles.segmentBtn,
                mode === "marketplace" && { backgroundColor: colors.inverseBg },
              ]}
            >
              <AppText
                size={13}
                weight="700"
                style={{ color: mode === "marketplace" ? colors.inverseFg : colors.muted }}
              >
                Marketplace
              </AppText>
            </Pressable>
          </View>
          <Pressable
            onPress={() => router.push("/sell")}
            style={[styles.sellBtn, { backgroundColor: colors.accentSoft }]}
            accessibilityLabel="Sell an item"
          >
            <Ionicons name="add" size={18} color={colors.accent} />
            <AppText size={13} weight="700" style={{ color: colors.accent }}>
              Sell
            </AppText>
          </Pressable>
        </View>

        <SearchBar
          value={query}
          onChangeText={setQuery}
          placeholder={mode === "business" ? "Search businesses…" : "Search items…"}
        />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dropdownRow}>
          {mode === "business" ? (
            <>
              <Select
                compact
                label="Category"
                title="Business category"
                value={bizChip}
                options={bizOptions}
                onChange={(v) => setBizChip(v)}
              />
              <Select
                compact
                label="Filter"
                title="Filter businesses"
                value={bizTrust}
                options={
                  isExamPrep
                    ? [
                        { value: "all", label: "All businesses" },
                        { value: "approved", label: "School-approved" },
                        { value: "verified", label: "Verified" },
                      ]
                    : [
                        { value: "all", label: "All businesses" },
                        { value: "approved", label: "School-approved" },
                        { value: "verified", label: "Verified" },
                        { value: "open", label: "Open now" },
                      ]
                }
                onChange={setBizTrust}
              />
              <Select
                compact
                label="Sort"
                title="Sort businesses"
                value={bizSort}
                options={[
                  { value: "recommended", label: "Recommended" },
                  { value: "name", label: "Name A–Z" },
                ]}
                onChange={setBizSort}
              />
            </>
          ) : (
            <>
              <Select
                compact
                label="Category"
                title="Category"
                value={mktChip}
                options={mktOptions}
                onChange={(v) => setMktChip(v)}
              />
              <Select
                compact
                label="Condition"
                title="Condition"
                value={condFilter}
                options={[
                  { value: "all", label: "Any condition" },
                  { value: "new", label: "New" },
                  { value: "like_new", label: "Like new" },
                  { value: "good", label: "Good" },
                  { value: "fair", label: "Fair" },
                ]}
                onChange={setCondFilter}
              />
              <Select
                compact
                label="Sort"
                title="Sort listings"
                value={mktSort}
                options={[
                  { value: "featured", label: "Newest" },
                  { value: "price_asc", label: "Lowest price" },
                  { value: "price_desc", label: "Highest price" },
                ]}
                onChange={setMktSort}
              />
            </>
          )}
        </ScrollView>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.fg} />
        </View>
      ) : !hasCampus ? (
        <View style={{ padding: 20, gap: 14 }}>
          <EmptyState
            title={isExamPrep ? "Choose a school" : "Choose your campus"}
            description={isExamPrep ? "Pick a target school in Exam goals to browse listings nearby." : "Set your campus to browse listings near you."}
          />
          <Pressable
            onPress={() => router.push(isExamPrep ? "/exam-goals" : "/onboarding")}
            style={{ backgroundColor: colors.accent, borderRadius: radii.pill, paddingVertical: 14, alignItems: "center" }}
          >
            <AppText weight="700" style={{ color: colors.onAccent }}>
              {isExamPrep ? "Choose school" : "Set campus"}
            </AppText>
          </Pressable>
        </View>
      ) : mode === "business" ? (
        <FlatList
          key="business"
          data={visibleBusinesses}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingBottom: TAB_BAR_CLEARANCE,
            gap: 10,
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
          ListEmptyComponent={<EmptyState title="No businesses" description="Try another filter." />}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push(`/explore/business/${item.id}`)}
              style={({ pressed }) => [
                styles.bizCard,
                {
                  backgroundColor: colors.surface,
                  opacity: pressed ? 0.92 : 1,
                },
              ]}
            >
              <View style={styles.thumbWrap}>
                {item.logo_url || item.cover_url ? (
                  <Image source={{ uri: (item.logo_url || item.cover_url)! }} style={styles.thumb} />
                ) : (
                  <View
                    style={[
                      styles.thumb,
                      {
                        backgroundColor: colors.accentSoft,
                        alignItems: "center",
                        justifyContent: "center",
                      },
                    ]}
                  >
                    <AppText weight="700" size={18}>
                      {item.display_name.slice(0, 1).toUpperCase()}
                    </AppText>
                  </View>
                )}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AppText weight="700" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>
                    {item.display_name}
                  </AppText>
                  {featured.has(`business:${item.id}`) ? (
                    <View style={[styles.tag, { backgroundColor: colors.accentSoft }]}>
                      <AppText size={10} weight="700">
                        Featured
                      </AppText>
                    </View>
                  ) : null}
                  {meta[item.id]?.open === true || meta[item.id]?.open === false ? (
                    <View style={[styles.tag, { backgroundColor: meta[item.id]?.open ? colors.accentSoft : colors.bg }]}>
                      <AppText size={10} weight="700" style={{ color: meta[item.id]?.open ? colors.success : colors.danger }}>
                        {meta[item.id]?.open ? "Open" : "Closed"}
                      </AppText>
                    </View>
                  ) : null}
                </View>
                <AppText muted size={12} numberOfLines={1}>
                  {businessTypeLabel(item.business_type)}
                  {item.verification_label ? ` · ${item.verification_label.replaceAll("_", " ")}` : ""}
                  {levelLabel(meta[item.id]?.level ?? "basic") ? ` · ${levelLabel(meta[item.id].level)}` : ""}
                  {meta[item.id]?.endorsed ? " · School-approved" : ""}
                </AppText>
                {metaLine(meta[item.id]) ? (
                  <AppText size={12} weight="600" numberOfLines={1}>
                    {metaLine(meta[item.id])}
                  </AppText>
                ) : null}
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          key="marketplace"
          data={visibleListings}
          keyExtractor={(item) => item.id}
          numColumns={2}
          columnWrapperStyle={{ gap: 10, paddingHorizontal: 16 }}
          contentContainerStyle={{
            paddingBottom: TAB_BAR_CLEARANCE,
            gap: 10,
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
          ListEmptyComponent={<EmptyState title="No listings" description="Try another filter." />}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push(`/explore/marketplace/${item.id}`)}
              style={({ pressed }) => [
                styles.mktTile,
                {
                  backgroundColor: colors.surface,
                  opacity: pressed ? 0.92 : 1,
                },
              ]}
            >
              {item.image_url ? (
                <Image source={{ uri: item.image_url }} style={styles.mktImage} />
              ) : (
                <View
                  style={[
                    styles.mktImage,
                    {
                      backgroundColor: colors.heroBg,
                      alignItems: "center",
                      justifyContent: "center",
                    },
                  ]}
                >
                  <Ionicons name="image-outline" size={28} color={colors.heroMuted} />
                </View>
              )}
              <View style={styles.mktMeta}>
                <AppText weight="700" size={14} numberOfLines={1}>
                  {item.price != null ? formatNaira(item.price) : "Ask price"}
                </AppText>
                <AppText size={12} numberOfLines={1}>
                  {item.title}
                </AppText>
                {featured.has(`marketplace_listing:${item.id}`) ? (
                  <AppText size={10} weight="700" muted>
                    Featured
                  </AppText>
                ) : item.condition ? (
                  <AppText size={10} muted numberOfLines={1}>
                    {item.condition.replaceAll("_", " ")}
                  </AppText>
                ) : null}
              </View>
            </Pressable>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 16, paddingTop: 8, gap: 10, marginBottom: 8 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  segment: {
    flexDirection: "row",
    borderRadius: radii.pill,
    padding: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 38,
    borderRadius: radii.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  sellBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
  },
  dropdownRow: { gap: 8, paddingRight: 8 },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radii.pill },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  bizCard: {
    borderRadius: radii.lg,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 88,
  },
  thumbWrap: {
    width: 68,
    height: 68,
    borderRadius: 16,
    overflow: "hidden",
  },
  thumb: { width: "100%", height: "100%" },
  mktTile: {
    flex: 1,
    borderRadius: radii.md,
    overflow: "hidden",
    maxWidth: "50%",
  },
  mktImage: {
    width: "100%",
    aspectRatio: 1,
  },
  mktMeta: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
});
