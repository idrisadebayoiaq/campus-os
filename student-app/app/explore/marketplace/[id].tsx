import { schoolOnly } from "@/src/components/school-only";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MediaGallery, type GalleryItem } from "@/src/components/media-gallery";
import { AppText, EmptyState, Screen } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira } from "@/src/lib/campus";
import { notify } from "@/src/lib/feedback";
import { distanceKm, formatDistance, loadSavedLocation } from "@/src/lib/location";
import { startBusinessChat, startDirectChat } from "@/src/lib/messaging";
import { usePayAuth } from "@/src/lib/pay-auth";
import { loadPremiumIds } from "@/src/lib/premium";
import { forget, recall, remember } from "@/src/lib/screen-cache";
import { supabase } from "@/src/lib/supabase";
import { levelLabel, loadBizMeta, metaLine, trackEvent, type BizMeta } from "@/src/lib/trust";
import { isStudentVerified, verificationGateMessage } from "@/src/lib/verification";
import { walletBalance } from "@/src/lib/wallet";
import { streakBalance } from "@/src/lib/streak";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Listing = {
  id: string;
  title: string;
  description: string | null;
  kind: string | null;
  category: string | null;
  condition: string | null;
  price: number | null;
  image_url: string | null;
  status: string | null;
  expires_at: string | null;
  seller_user_id: string | null;
  business_id: string | null;
  pickup_point_id: string | null;
};

type Snapshot = {
  item: Listing;
  media: GalleryItem[];
  sellerName: string;
  pickup: string | null;
  bizMeta: BizMeta | null;
  sellerPremium: boolean;
};

export default schoolOnly(MarketplaceDetailScreen);

function MarketplaceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { confirm } = usePayAuth();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const snapKey = user && id ? `listing:${user.id}:${id}` : null;
  const snap = recall<Snapshot>(snapKey);
  const [item, setItem] = useState<Listing | null>(snap?.item ?? null);
  const [media, setMedia] = useState<GalleryItem[]>(snap?.media ?? []);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [sellerName, setSellerName] = useState(snap?.sellerName ?? "Seller");
  const [loading, setLoading] = useState(!snap);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [pickup, setPickup] = useState<string | null>(snap?.pickup ?? null);
  const [bizMeta, setBizMeta] = useState<BizMeta | null>(snap?.bizMeta ?? null);
  const [sellerPremium, setSellerPremium] = useState(snap?.sellerPremium ?? false);

  useEffect(() => {
    if (id && user) trackEvent(supabase, user.id, "view", "marketplace_listing", id);
  }, [id, user]);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      const { data, error } = await supabase
        .from("marketplace_listings")
        .select(
          "id, title, description, kind, category, condition, price, image_url, status, expires_at, seller_user_id, business_id, pickup_point_id",
        )
        .eq("id", id)
        .maybeSingle();
      if (cancelled) return;
      if (error || !data) {
        setItem(null);
        setLoading(false);
        forget(snapKey);
        return;
      }
      const row = data as Listing;
      setItem(row);
      setLoading(false);
      const next: Snapshot = { item: row, media: [], sellerName: "Seller", pickup: null, bizMeta: null, sellerPremium: false };

      const loadMedia = async () => {
        const { data: mediaRows } = await supabase
          .from("listing_media")
          .select("url, kind, is_cover, sort_order")
          .eq("market_listing_id", data.id)
          .order("is_cover", { ascending: false })
          .order("sort_order", { ascending: true });
        const gallery: GalleryItem[] = (mediaRows || [])
          .filter((m) => Boolean(m.url))
          .map((m) => ({ url: m.url as string, kind: m.kind === "video" ? "video" : "image" }));
        if (!gallery.length && data.image_url) gallery.push({ url: data.image_url, kind: "image" });
        next.media = gallery;
        if (!cancelled) setMedia(gallery);
      };
      const loadPickup = async () => {
        if (!data.pickup_point_id) return;
        const { data: pp } = await supabase.from("pickup_points").select("name, lat, lng").eq("id", data.pickup_point_id).maybeSingle();
        let walk = "";
        if (pp?.lat != null && pp?.lng != null && user) {
          const home = await loadSavedLocation(supabase, user.id);
          if (home) {
            const km = distanceKm(home, { lat: Number(pp.lat), lng: Number(pp.lng) });
            walk = ` · ${formatDistance(km)} (${Math.max(1, Math.round(km * 12))} min walk)`;
          }
        }
        next.pickup = pp?.name ? `${pp.name}${walk}` : null;
        if (!cancelled) setPickup(next.pickup);
      };
      const loadMeta = async () => {
        if (!data.business_id) return;
        const m = await loadBizMeta(supabase, [data.business_id]);
        next.bizMeta = m[data.business_id] ?? null;
        if (!cancelled) setBizMeta(next.bizMeta);
      };
      const loadSeller = async () => {
        if (data.business_id) {
          const { data: biz } = await supabase.from("business_profiles").select("display_name").eq("id", data.business_id).maybeSingle();
          if (biz?.display_name) {
            next.sellerName = biz.display_name;
            if (!cancelled) setSellerName(biz.display_name);
          }
        } else if (data.seller_user_id) {
          const sellerId = data.seller_user_id as string;
          const [premium, { data: prof }] = await Promise.all([
            loadPremiumIds(supabase, [sellerId]),
            supabase.from("profiles").select("preferred_name, first_name, full_name").eq("id", sellerId).maybeSingle(),
          ]);
          next.sellerPremium = premium.has(sellerId);
          next.sellerName = prof?.preferred_name || prof?.first_name || prof?.full_name || "Seller";
          if (!cancelled) {
            setSellerPremium(next.sellerPremium);
            setSellerName(next.sellerName);
          }
        }
      };
      await Promise.all([loadMedia(), loadPickup(), loadMeta(), loadSeller()]);
      if (!cancelled) remember(snapKey, next);
    }
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const expired = Boolean(item?.expires_at && new Date(item.expires_at) <= new Date());
  const unavailable = item ? item.status !== "active" || expired : false;

  async function onBuy() {
    if (!user || !item) {
      router.push("/(auth)/login");
      return;
    }
    if (unavailable) {
      setStatus(expired ? "This listing expired." : "This item is no longer available.");
      return;
    }
    const verified = await isStudentVerified(supabase, user.id);
    if (!verified) {
      setStatus(verificationGateMessage());
      router.push("/verify");
      return;
    }
    const [bal, streak] = await Promise.all([walletBalance(user.id), streakBalance(user.id).catch(() => 0)]);
    const price = Number(item.price);
    const fromStreak = bal < price && bal + streak >= price ? price - bal : 0;
    notify(
      "Buy with wallet?",
      `Hold ${formatNaira(item.price)} in CampusOS escrow until handover.\nBalance: ${formatNaira(bal)} → ${bal + streak >= price ? formatNaira(Math.max(0, bal - price)) : "Top up needed"}${fromStreak > 0 ? `\nFrom streak: ${formatNaira(fromStreak)}` : ""}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Pay & hold",
          onPress: async () => {
            if (!(await confirm(`Pay ${formatNaira(item.price)} from your wallet`))) return;
            setBusy(true);
            setStatus(null);
            const { data: placed, error } = await supabase.rpc("market_place_order", { p_listing: item.id });
            setBusy(false);
            if (error) {
              if (error.message.includes("Not enough wallet")) {
                notify("Not enough in wallet", "Add funds to continue.", [
                  { text: "Later", style: "cancel" },
                  { text: "Top up", onPress: () => router.push("/wallet") },
                ]);
              } else {
                setStatus(error.message);
              }
              return;
            }
            router.push("/market-orders");
            const orderId = (Array.isArray(placed) ? placed[0] : placed)?.id as string | undefined;
            if (orderId) router.push({ pathname: "/receipt", params: { kind: "market", id: orderId, fresh: "1" } });
          },
        },
      ],
    );
  }

  async function onMessage() {
    if (!user || !item) {
      router.push("/(auth)/login");
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      const verified = await isStudentVerified(supabase, user.id);
      if (!verified) {
        setStatus(verificationGateMessage());
        router.push("/verify");
        return;
      }
      trackEvent(supabase, user.id, "start_chat", "marketplace_listing", item.id);

      let conversationId: string;
      if (item.business_id) {
        conversationId = await startBusinessChat(supabase, {
          studentId: user.id,
          businessId: item.business_id,
          listingId: item.id,
          subject: item.title,
          message: `Hi — interested in ${item.title}. Is it still available?`,
        });
      } else if (item.seller_user_id) {
        conversationId = await startDirectChat(supabase, {
          userId: user.id,
          peerId: item.seller_user_id,
          firstMessage: `Hi — interested in ${item.title}. Is it still available?`,
        });
      } else {
        throw new Error("No seller to message");
      }
      router.push(`/inbox/${conversationId}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not message seller");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.fg} />
        </View>
      </Screen>
    );
  }

  if (!item) {
    return (
      <Screen>
        <EmptyState title="Not found" description="Listing unavailable." />
      </Screen>
    );
  }

  const unavailableLabel = item.status === "sold" ? "Sold" : expired ? "Expired" : item.status === "removed" ? "Unavailable" : null;

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <View style={styles.hero}>
          {media.length ? (
            <MediaGallery items={media} height={300} index={mediaIndex} onIndexChange={setMediaIndex} placeholderColor={colors.heroBg} />
          ) : (
            <View style={[styles.heroImg, { backgroundColor: colors.heroBg, alignItems: "center", justifyContent: "center" }]}>
              <Ionicons name="image-outline" size={40} color={colors.heroMuted} />
            </View>
          )}
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/marketplace"))} style={[styles.back, { top: insets.top + 8 }]}>
            <Ionicons name="arrow-back" size={18} color="#111" />
          </Pressable>
        </View>

        <View style={styles.body}>
          <AppText weight="700" size={22}>
            {formatNaira(item.price)}
          </AppText>
          <AppText size={18} weight="700">
            {item.title}
          </AppText>
          <View style={styles.chips}>
            {unavailableLabel ? (
              <View style={[styles.chip, { backgroundColor: colors.danger }]}>
                <AppText size={12} weight="700" style={{ color: "#fff" }}>
                  {unavailableLabel}
                </AppText>
              </View>
            ) : null}
            {item.condition ? (
              <View style={[styles.chip, { backgroundColor: colors.surface }]}>
                <AppText size={12} weight="600">
                  {item.condition.replaceAll("_", " ")}
                </AppText>
              </View>
            ) : null}
            {item.category ? (
              <View style={[styles.chip, { backgroundColor: colors.surface }]}>
                <AppText size={12} weight="600">
                  {item.category}
                </AppText>
              </View>
            ) : null}
            {item.kind ? (
              <View style={[styles.chip, { backgroundColor: colors.surface }]}>
                <AppText size={12} weight="600">
                  {item.kind}
                </AppText>
              </View>
            ) : null}
          </View>
          <Pressable
            onPress={() => {
              if (item.business_id) router.push(`/explore/business/${item.business_id}` as never);
              else if (item.seller_user_id) router.push(`/people/${item.seller_user_id}` as never);
            }}
            disabled={!item.business_id && !item.seller_user_id}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", paddingVertical: 2 }}
          >
            <Ionicons name={item.business_id ? "storefront-outline" : "person-outline"} size={15} color={colors.accent} />
            <AppText size={13} weight="700" style={{ color: colors.accent }}>
              {sellerName}
              {sellerPremium ? " · Verified" : ""}
              {bizMeta && levelLabel(bizMeta.level) ? ` · ${levelLabel(bizMeta.level)}` : ""}
              {bizMeta?.endorsed ? " · School-approved" : ""}
            </AppText>
            {item.business_id || item.seller_user_id ? <Ionicons name="chevron-forward" size={14} color={colors.accent} /> : null}
          </Pressable>
          {bizMeta && metaLine(bizMeta) ? (
            <AppText size={12} weight="600">
              {metaLine(bizMeta)}
            </AppText>
          ) : null}
          {pickup ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name="location-outline" size={15} color={colors.fg} />
              <AppText size={13} weight="600">
                Pickup: {pickup}
              </AppText>
            </View>
          ) : null}
          {item.description ? (
            <AppText size={14} style={{ marginTop: 4 }}>
              {item.description}
            </AppText>
          ) : null}
          {status ? (
            <AppText size={13} style={{ color: colors.danger }}>
              {status}
            </AppText>
          ) : null}
          <Pressable
            onPress={() => router.push({ pathname: "/report", params: { type: "marketplace_listing", id: item.id, title: item.title } })}
            hitSlop={8}
            style={{ marginTop: 12 }}
          >
            <AppText size={13} muted>
              Report listing
            </AppText>
          </Pressable>
        </View>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(insets.bottom, 14), backgroundColor: colors.bg, borderTopColor: colors.border },
        ]}
      >
        <View style={{ flexDirection: "row", gap: 10 }}>
          {item.seller_user_id !== user?.id ? (
            <Pressable
              onPress={() => void onMessage()}
              disabled={busy}
              style={[
                styles.msgBtn,
                {
                  flex: 1,
                  backgroundColor: Number(item.price) > 0 && !unavailable ? colors.surface : colors.inverseBg,
                  opacity: busy ? 0.6 : 1,
                },
              ]}
            >
              <AppText weight="700" style={{ color: Number(item.price) > 0 && !unavailable ? colors.fg : colors.inverseFg }}>
                {busy ? "…" : "Message seller"}
              </AppText>
            </Pressable>
          ) : null}
          {Number(item.price) > 0 && item.seller_user_id !== user?.id && !unavailable ? (
            <Pressable
              onPress={() => void onBuy()}
              disabled={busy}
              style={[styles.msgBtn, { flex: 1, backgroundColor: colors.inverseBg, opacity: busy ? 0.6 : 1 }]}
            >
              <AppText weight="700" style={{ color: colors.inverseFg }}>
                {busy ? "…" : "Buy with wallet"}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  hero: { height: 320 },
  heroImg: { width: "100%", height: "100%" },
  back: {
    position: "absolute",
    left: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.92)",
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: 20, gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radii.pill },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  msgBtn: { height: 52, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
});
