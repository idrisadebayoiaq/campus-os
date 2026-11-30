import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Select } from "@/src/components/picker-sheet";
import {
  ActionRow,
  ChipRow,
  CollapsibleText,
  GalleryStrip,
  HoursCard,
  InfoRow,
  LinkRow,
  ProfileCard,
  ProfileHero,
  type ChipItem,
  type ProfileAction,
} from "@/src/components/profile-parts";
import { AppText, EmptyState, Screen } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira, unitTotal } from "@/src/lib/campus";
import {
  addToCart,
  cartCount,
  cartSubtotal,
  getCart,
  setLineQuantity,
  useCart,
  type CartOption,
} from "@/src/lib/cart";
import { publicMediaUrl } from "@/src/lib/community";
import { businessTypeLabel } from "@/src/lib/market-discovery";
import { startBusinessChat } from "@/src/lib/messaging";
import {
  formatMemberSince,
  loadBusinessProfile,
  normalizeUrl,
  socialLinkUrl,
  type BusinessPublicProfile,
} from "@/src/lib/profiles";
import { forget, recall, remember } from "@/src/lib/screen-cache";
import { useStudentKind } from "@/src/lib/student-kind";
import { supabase } from "@/src/lib/supabase";
import { replyLabel, trackEvent } from "@/src/lib/trust";
import { isStudentVerified, verificationGateMessage } from "@/src/lib/verification";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type OptionRow = { id: string; name: string; price_delta: number; in_stock: boolean };
type GroupRow = { id: string; name: string; required: boolean; multi: boolean; menu_options: OptionRow[] };
type MenuItem = {
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  prep_minutes?: number | null;
  price: number | null;
  image_url: string | null;
  in_stock: boolean | null;
  menu_option_groups: GroupRow[];
};
type Special = { id: string; title: string; menu_item_id: string; special_price: number; ends_at: string };
type Offer = { id: string; title: string; price: number | null; image_url: string | null };
type HousingOffer = {
  id: string;
  title: string;
  rent_base: number | null;
  fee_agent: number | null;
  fee_agreement: number | null;
  fee_caution: number | null;
  fee_service: number | null;
  rent_period: string | null;
  properties: { title: string; address_public?: string | null } | { title: string; address_public?: string | null }[] | null;
};

type Snapshot = {
  biz: BusinessPublicProfile;
  menu: MenuItem[];
  specials: Special[];
  offers: Offer[];
  units: HousingOffer[];
};

const SOCIAL_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  instagram: "logo-instagram",
  x: "logo-twitter",
  twitter: "logo-twitter",
  tiktok: "logo-tiktok",
  facebook: "logo-facebook",
  linkedin: "logo-linkedin",
};

export default function BusinessDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { isExamPrep, loading: kindLoading } = useStudentKind();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const cart = useCart();
  const snapKey = user && id ? `business:v2:${user.id}:${id}` : null;
  const snap = recall<Snapshot>(snapKey);

  const [biz, setBiz] = useState<BusinessPublicProfile | null>(snap?.biz ?? null);
  const [menu, setMenu] = useState<MenuItem[]>(snap?.menu ?? []);
  const [specials, setSpecials] = useState<Special[]>(snap?.specials ?? []);
  const [offers, setOffers] = useState<Offer[]>(snap?.offers ?? []);
  const [units, setUnits] = useState<HousingOffer[]>(snap?.units ?? []);
  const [menuCategory, setMenuCategory] = useState("all");
  const [loading, setLoading] = useState(!snap);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [logoPreview, setLogoPreview] = useState(false);

  const specialFor = (itemId: string) => specials.find((s) => s.menu_item_id === itemId);
  const priceOf = (m: MenuItem) => specialFor(m.id)?.special_price ?? m.price ?? 0;
  const mine = cart.businessId === id;
  const count = mine ? cartCount(cart) : 0;
  const closed = biz ? biz.business_type === "food_vendor" && (!biz.open_now || !biz.accepting_orders) : false;

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    async function load() {
      try {
        const prof = await loadBusinessProfile(id);
        if (cancelled) return;
        if (!prof) {
          setBiz(null);
          setLoading(false);
          forget(snapKey);
          return;
        }
        setBiz(prof);
        setLoading(false);
        trackEvent(supabase, user?.id, "view", "business", id);

        const isFoodBiz = prof.business_type === "food_vendor";
        const isHousingBiz = prof.business_type === "housing_provider";
        const isTutorBiz = prof.business_type === "tutor";

        const next: Snapshot = { biz: prof, menu: [], specials: [], offers: [], units: [] };
        const tasks: PromiseLike<void>[] = [];

        if (isFoodBiz) {
          tasks.push(
            supabase
              .from("menu_items")
              .select(
                "id, name, category, description, prep_minutes, price, image_url, in_stock, menu_option_groups(id, name, required, multi, sort_order, menu_options(id, name, price_delta, in_stock, sort_order))",
              )
              .eq("business_id", id)
              .eq("is_published", true)
              .order("sort_order")
              .order("name")
              .limit(80)
              .then(({ data: items }) => {
                next.menu = (items as unknown as MenuItem[]) || [];
                if (!cancelled) setMenu(next.menu);
              }),
            supabase
              .from("promotions")
              .select("id, title, menu_item_id, special_price, ends_at")
              .eq("business_id", id)
              .eq("kind", "special")
              .eq("is_active", true)
              .lte("starts_at", new Date().toISOString())
              .gt("ends_at", new Date().toISOString())
              .then(({ data: promos }) => {
                next.specials = (promos as Special[]) || [];
                if (!cancelled) setSpecials(next.specials);
              }),
          );
        } else if (isHousingBiz) {
          tasks.push(
            supabase
              .from("property_units")
              .select("id, title, rent_base, fee_agent, fee_agreement, fee_caution, fee_service, rent_period, properties!inner(title, address_public, business_id, is_published)")
              .eq("properties.business_id", id)
              .eq("properties.is_published", true)
              .eq("is_published", true)
              .eq("status", "available")
              .limit(40)
              .then(({ data: unitRows }) => {
                next.units = (unitRows as unknown as HousingOffer[]) || [];
                if (!cancelled) setUnits(next.units);
              }),
          );
        } else if (!isTutorBiz) {
          tasks.push(
            supabase
              .from("marketplace_listings")
              .select("id, title, price, image_url")
              .eq("business_id", id)
              .eq("status", "active")
              .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
              .limit(40)
              .then(({ data: listings }) => {
                next.offers = (listings as Offer[]) || [];
                if (!cancelled) setOffers(next.offers);
              }),
          );
        }

        await Promise.all(tasks);
        if (!cancelled) remember(snapKey, next);
      } catch {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.id]);

  function onAdd(item: MenuItem) {
    if (!biz) return;
    if (closed) {
      setStatus("Kitchen is closed or paused right now.");
      return;
    }
    const groups = item.menu_option_groups ?? [];
    if (groups.length) {
      setPicked({});
      setPicking(item);
      return;
    }
    addToCart({ id: biz.id, name: biz.display_name }, { menuItemId: item.id, name: item.name, unitPrice: priceOf(item), quantity: 1, options: [] });
  }

  function togglePick(group: GroupRow, optionId: string) {
    setPicked((prev) => {
      const current = prev[group.id] ?? [];
      if (group.multi) {
        return { ...prev, [group.id]: current.includes(optionId) ? current.filter((x) => x !== optionId) : [...current, optionId] };
      }
      return { ...prev, [group.id]: current[0] === optionId ? [] : [optionId] };
    });
  }

  const pickMissing = useMemo(() => {
    if (!picking) return null;
    return picking.menu_option_groups.find((g) => g.required && !(picked[g.id]?.length > 0))?.name ?? null;
  }, [picking, picked]);

  const pickExtra = useMemo(() => {
    if (!picking) return 0;
    return picking.menu_option_groups.reduce(
      (n, g) => n + g.menu_options.filter((o) => picked[g.id]?.includes(o.id)).reduce((s, o) => s + Number(o.price_delta), 0),
      0,
    );
  }, [picking, picked]);

  function confirmPick() {
    if (!picking || !biz || pickMissing) return;
    const options: CartOption[] = picking.menu_option_groups.flatMap((g) =>
      g.menu_options
        .filter((o) => picked[g.id]?.includes(o.id))
        .map((o) => ({ id: o.id, name: o.name, price_delta: Number(o.price_delta) })),
    );
    addToCart({ id: biz.id, name: biz.display_name }, { menuItemId: picking.id, name: picking.name, unitPrice: priceOf(picking), quantity: 1, options });
    setPicking(null);
  }

  async function onMessage() {
    if (!user || !biz) {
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
      const conversationId = await startBusinessChat(supabase, {
        studentId: user.id,
        businessId: biz.id,
        subject: biz.display_name,
        message: `Hi — I'm interested in ${biz.display_name}.`,
      });
      trackEvent(supabase, user.id, "start_chat", "business", biz.id);
      router.push(`/inbox/${conversationId}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not start chat");
    } finally {
      setBusy(false);
    }
  }

  const menuCategories = useMemo(() => {
    const set = new Set<string>();
    for (const m of menu) {
      if (m.category?.trim()) set.add(m.category.trim());
    }
    return ["all", ...Array.from(set)];
  }, [menu]);

  const shownMenu = useMemo(
    () => (menuCategory === "all" ? menu : menu.filter((m) => (m.category?.trim() || "Other") === menuCategory)),
    [menu, menuCategory],
  );

  if (loading || kindLoading) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </Screen>
    );
  }

  if (!biz) {
    return (
      <Screen>
        <EmptyState title="Not found" description="Unavailable." />
      </Screen>
    );
  }

  // Exam-prep students can view housing providers and tutors, not school-only food/market businesses.
  if (isExamPrep && !["housing_provider", "tutor"].includes(biz.business_type)) {
    return <Redirect href="/(tabs)/housing" />;
  }

  const isFood = biz.business_type === "food_vendor";
  const isHousing = biz.business_type === "housing_provider";
  const isTutor = biz.business_type === "tutor";

  const logoUri = publicMediaUrl("business-media", biz.logo_url);
  const coverUri = publicMediaUrl("business-media", biz.cover_url) ?? logoUri;
  const reply = replyLabel(biz.stats.reply_median_minutes);

  const ratingLabel =
    biz.stats.rating_avg != null ? `★ ${Number(biz.stats.rating_avg).toFixed(1)} (${biz.stats.review_count})` : null;
  const subtitle = [businessTypeLabel(biz.business_type), ratingLabel].filter(Boolean).join(" · ");
  const metaParts = [
    biz.campus ? `${biz.campus.name}${biz.campus.institution_short_name ? ` (${biz.campus.institution_short_name})` : ""}` : null,
    biz.address_text,
  ].filter(Boolean);

  const trustChips: ChipItem[] = [];
  if (isFood || Object.keys(biz.hours || {}).length > 0) {
    trustChips.push({
      label: !biz.accepting_orders ? "Orders paused" : biz.open_now ? "Open now" : "Closed",
      icon: "time-outline",
      tone: biz.accepting_orders && biz.open_now ? "success" : "danger",
    });
  }
  if (biz.verification.cac_verified || biz.verification.level === "cac") {
    trustChips.push({ label: "CAC verified", icon: "shield-checkmark", tone: "accent" });
  } else if (biz.verification.level === "identity") {
    trustChips.push({ label: "ID checked", icon: "checkmark-circle", tone: "accent" });
  }
  if (biz.verification.endorsed) {
    const firstSchool = biz.verification.endorsements?.[0]?.school;
    trustChips.push({
      label: firstSchool ? `Approved · ${firstSchool}` : "School-approved",
      icon: "school-outline",
      tone: "accent",
    });
  }
  if (biz.verification.has_plan) {
    trustChips.push({ label: "Verified plan", icon: "sparkles-outline", tone: "accent" });
  }
  if (biz.verification.tutor_level && biz.verification.tutor_level !== "none") {
    trustChips.push({ label: `Tutor · ${biz.verification.tutor_level}`, icon: "easel-outline", tone: "accent" });
  }
  if (reply) {
    trustChips.push({ label: reply, icon: "flash-outline", tone: "neutral" });
  }

  const actions: ProfileAction[] = [];
  if (biz.phone) {
    actions.push({ icon: "call-outline", label: "Call", onPress: () => void Linking.openURL(`tel:${biz.phone}`) });
  }
  if (biz.whatsapp) {
    actions.push({
      icon: "logo-whatsapp",
      label: "WhatsApp",
      onPress: () => void Linking.openURL(`https://wa.me/${biz.whatsapp!.replace(/[^\d]/g, "")}`),
    });
  }
  if (biz.lat != null && biz.lng != null) {
    actions.push({
      icon: "navigate-outline",
      label: "Directions",
      onPress: () => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${biz.lat},${biz.lng}`),
    });
  }
  const websiteTarget = normalizeUrl(biz.website_url);
  if (websiteTarget) {
    actions.push({ icon: "globe-outline", label: "Website", onPress: () => void Linking.openURL(websiteTarget) });
  }
  if (!actions.length) {
    actions.push({ icon: "chatbubble-outline", label: "Message", onPress: () => void onMessage(), primary: true, disabled: busy });
  }

  const paymentChips: ChipItem[] = [];
  if (biz.payment_methods.accepts_card_wallet) {
    paymentChips.push({ label: "Card & Wallet", icon: "card-outline", tone: "accent" });
  }
  if (biz.payment_methods.pay_in_escrow) {
    paymentChips.push({ label: "Escrow protected", icon: "lock-closed-outline", tone: "success" });
  }
  if (biz.payment_methods.cash_on_delivery) {
    paymentChips.push({ label: "Cash on delivery", icon: "cash-outline", tone: "neutral" });
  }

  const socialEntries = Object.entries(biz.social_links || {})
    .map(([k, v]) => ({ key: k, raw: v, url: socialLinkUrl(k, v) }))
    .filter((e): e is { key: string; raw: string; url: string } => Boolean(e.url));

  const memberSince = formatMemberSince(biz.stats.member_since);
  const specialItems = menu.filter((m) => specialFor(m.id) && m.in_stock !== false);
  const cartLineFor = (itemId: string) => (mine ? cart.lines.filter((l) => l.menuItemId === itemId) : []);

  function renderMenuRow(m: MenuItem) {
    const special = specialFor(m.id);
    const lines = cartLineFor(m.id);
    const qty = lines.reduce((n, l) => n + l.quantity, 0);
    const hasOptions = (m.menu_option_groups ?? []).length > 0;
    const imgUri = publicMediaUrl("listing-media", m.image_url);
    return (
      <View key={`${m.id}-${special ? "s" : "m"}`} style={[styles.offerRow, { backgroundColor: colors.surface }]}>
        {imgUri ? (
          <Image source={{ uri: imgUri }} style={styles.offerThumb} />
        ) : (
          <View style={[styles.offerThumb, { backgroundColor: colors.accentSoft }]} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <AppText weight="600" numberOfLines={1}>
            {m.name}
          </AppText>
          {m.description ? (
            <AppText size={11} muted numberOfLines={1}>
              {m.description}
            </AppText>
          ) : null}
          <AppText size={11} muted>
            {[special ? "Special" : null, hasOptions ? "Options" : null, m.prep_minutes ? `~${m.prep_minutes}m` : null]
              .filter(Boolean)
              .join(" · ")}
          </AppText>
        </View>
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <View style={{ alignItems: "flex-end" }}>
            <AppText weight="700" size={13}>
              {formatNaira(priceOf(m))}
            </AppText>
            {special && m.price != null ? (
              <AppText size={11} muted style={{ textDecorationLine: "line-through" }}>
                {formatNaira(m.price)}
              </AppText>
            ) : null}
          </View>
          {m.in_stock === false ? (
            <AppText size={11} muted>
              Sold out
            </AppText>
          ) : qty > 0 && !hasOptions ? (
            <View style={styles.stepper}>
              <Pressable
                onPress={() => lines[0] && setLineQuantity(lines[0].key, lines[0].quantity - 1)}
                hitSlop={8}
                style={[styles.stepBtn, { backgroundColor: colors.bg }]}
              >
                <Ionicons name="remove" size={16} color={colors.fg} />
              </Pressable>
              <AppText weight="700" size={14} style={{ minWidth: 18, textAlign: "center" }}>
                {qty}
              </AppText>
              <Pressable onPress={() => onAdd(m)} hitSlop={8} style={[styles.stepBtn, { backgroundColor: colors.inverseBg }]}>
                <Ionicons name="add" size={16} color={colors.inverseFg} />
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={() => onAdd(m)}
              hitSlop={6}
              style={[styles.addBtn, { backgroundColor: closed ? colors.border : colors.inverseBg }]}
            >
              <AppText size={12} weight="700" style={{ color: colors.inverseFg }}>
                {qty > 0 ? `Add · ${qty}` : "Add"}
              </AppText>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
        <ProfileHero
          coverUri={coverUri}
          avatarUri={logoUri}
          name={biz.display_name}
          subtitle={subtitle}
          meta={metaParts.join(" · ") || undefined}
          shape="square"
          onAvatarPress={logoUri ? () => setLogoPreview(true) : undefined}
          right={
            <Pressable
              onPress={() => router.push({ pathname: "/report", params: { type: "business", id: biz.id, title: biz.display_name } })}
              hitSlop={10}
              accessibilityLabel="Report business"
              style={[styles.topCircle, { backgroundColor: "rgba(18,16,24,0.68)" }]}
            >
              <Ionicons name="flag-outline" size={18} color="#fff" />
            </Pressable>
          }
        >
          <ChipRow items={trustChips} />
        </ProfileHero>

        <View style={styles.body}>
          <ActionRow items={actions} />

          {closed ? (
            <View style={[styles.notice, { backgroundColor: colors.surface }]}>
              <AppText size={13}>
                {!biz.accepting_orders ? "Not accepting new orders right now." : "Closed right now."}
              </AppText>
            </View>
          ) : null}

          {biz.bio || biz.years_operating || biz.stats.team_size > 0 || memberSince ? (
            <ProfileCard title="About" divided>
              {biz.bio ? <CollapsibleText text={biz.bio} /> : null}
              {biz.years_operating ? <InfoRow icon="calendar-outline" label="Experience" value={biz.years_operating} /> : null}
              {biz.stats.team_size > 0 ? (
                <InfoRow
                  icon="people-outline"
                  label="Team"
                  value={`${biz.stats.team_size} ${biz.stats.team_size === 1 ? "member" : "members"}`}
                />
              ) : null}
              {memberSince ? <InfoRow icon="ribbon-outline" label="On CampusOS since" value={memberSince} /> : null}
            </ProfileCard>
          ) : null}

          {(biz.discovery_tags?.length || biz.service_zones?.length || biz.campus || biz.address_text) ? (
            <ProfileCard title="What they do & coverage">
              {biz.discovery_tags?.length ? (
                <ChipRow items={biz.discovery_tags.map((t) => ({ label: t, icon: "pricetag-outline", tone: "accent" }))} />
              ) : null}
              {biz.service_zones?.length ? (
                <View style={{ gap: 6 }}>
                  <AppText size={12} muted>
                    Areas covered
                  </AppText>
                  <ChipRow items={biz.service_zones.map((z) => ({ label: z, icon: "location-outline" }))} />
                </View>
              ) : null}
              {biz.campus ? (
                <InfoRow
                  icon="school-outline"
                  label="Campus"
                  value={`${biz.campus.name} · ${biz.campus.institution_short_name || biz.campus.institution_name}`}
                  sub={[biz.campus.city, biz.campus.state].filter(Boolean).join(", ") || null}
                />
              ) : null}
              {biz.address_text ? (
                <InfoRow
                  icon="map-outline"
                  label="Address"
                  value={biz.address_text}
                  onPress={
                    biz.lat != null && biz.lng != null
                      ? () => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${biz.lat},${biz.lng}`)
                      : undefined
                  }
                />
              ) : null}
            </ProfileCard>
          ) : null}

          <HoursCard hours={biz.hours} openNow={biz.open_now} acceptingOrders={biz.accepting_orders} />

          {(isFood || biz.business_type === "marketplace_seller" || biz.business_type === "campus_service" || biz.delivery_zones?.length > 0 || paymentChips.length > 0 || biz.delivery_note) ? (
            <ProfileCard title="Delivery, pickup & payment" divided>
              <InfoRow
                icon="bag-handle-outline"
                label="Fulfillment"
                value={biz.pickup_available ? "Pickup & delivery available" : "Delivery only"}
                sub={biz.delivery_note}
              />
              {biz.delivery_zones?.length ? (
                <View style={{ gap: 6, paddingVertical: 4 }}>
                  <AppText size={12} muted>
                    Delivery zones
                  </AppText>
                  <ChipRow
                    items={biz.delivery_zones.map((z) => ({
                      label: `${z.label} · ${Number(z.fee) > 0 ? formatNaira(Number(z.fee)) : "Free"}${
                        z.min_order ? ` (min ${formatNaira(Number(z.min_order))})` : ""
                      }`,
                      icon: "bicycle-outline",
                    }))}
                  />
                </View>
              ) : null}
              {paymentChips.length ? (
                <View style={{ gap: 6, paddingVertical: 4 }}>
                  <AppText size={12} muted>
                    Accepted payments
                  </AppText>
                  <ChipRow items={paymentChips} />
                </View>
              ) : null}
            </ProfileCard>
          ) : null}

          {(biz.phone || biz.whatsapp || biz.email || websiteTarget || socialEntries.length > 0) ? (
            <ProfileCard title="Contact & links" divided>
              {biz.phone ? (
                <InfoRow icon="call-outline" label="Phone" value={biz.phone} onPress={() => void Linking.openURL(`tel:${biz.phone}`)} />
              ) : null}
              {biz.whatsapp ? (
                <InfoRow
                  icon="logo-whatsapp"
                  label="WhatsApp"
                  value={biz.whatsapp}
                  onPress={() => void Linking.openURL(`https://wa.me/${biz.whatsapp!.replace(/[^\d]/g, "")}`)}
                />
              ) : null}
              {biz.email ? (
                <InfoRow icon="mail-outline" label="Email" value={biz.email} onPress={() => void Linking.openURL(`mailto:${biz.email}`)} />
              ) : null}
              {websiteTarget ? <LinkRow label="Website" url={websiteTarget} /> : null}
              {socialEntries.map((s) => (
                <LinkRow
                  key={s.key}
                  icon={SOCIAL_ICONS[s.key.toLowerCase()] ?? "link-outline"}
                  label={s.key.charAt(0).toUpperCase() + s.key.slice(1)}
                  url={s.url}
                  display={s.raw}
                />
              ))}
            </ProfileCard>
          ) : null}

          <GalleryStrip items={biz.gallery ?? []} bucket="listing-media" title="Gallery" />

          {isFood && specialItems.length ? (
            <View style={{ gap: 8 }}>
              <AppText weight="700" size={16}>
                Today&apos;s specials ({specialItems.length})
              </AppText>
              {specialItems.map(renderMenuRow)}
            </View>
          ) : null}

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <AppText weight="700" size={16}>
              {isFood
                ? `Menu (${menu.length})`
                : isHousing
                  ? `Available rooms (${units.length})`
                  : isTutor
                    ? `Study rooms (${biz.tutor_rooms?.length ?? 0})`
                    : `Listings (${offers.length})`}
            </AppText>
            {isFood && menuCategories.length > 2 ? (
              <Select
                compact
                title="Category"
                value={menuCategory}
                options={menuCategories.map((c) => ({ value: c, label: c === "all" ? "All dishes" : c }))}
                onChange={setMenuCategory}
              />
            ) : null}
          </View>

          {isTutor ? (
            (biz.tutor_rooms?.length ?? 0) === 0 ? (
              <AppText muted size={13}>
                No public study rooms listed yet.
              </AppText>
            ) : (
              biz.tutor_rooms.map((r) => {
                const rCover = publicMediaUrl("room-covers", r.cover_url);
                return (
                  <Pressable
                    key={r.id}
                    onPress={() => router.push(`/rooms/${r.id}` as never)}
                    style={[styles.offerRow, { backgroundColor: colors.surface }]}
                  >
                    {rCover ? (
                      <Image source={{ uri: rCover }} style={styles.offerThumb} />
                    ) : (
                      <View style={[styles.offerThumb, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }]}>
                        <Ionicons name="easel-outline" size={20} color={colors.accent} />
                      </View>
                    )}
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText weight="600" numberOfLines={1}>
                        {r.title}
                      </AppText>
                      <AppText muted size={12} numberOfLines={1}>
                        {[r.subject || r.category, `${r.member_count} members`, r.rating_count > 0 ? `★ ${Number(r.rating_avg).toFixed(1)}` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </AppText>
                    </View>
                    <AppText weight="700" size={13}>
                      {r.billing === "free" ? "Free" : `${formatNaira(r.price)}/mo`}
                    </AppText>
                  </Pressable>
                );
              })
            )
          ) : (isFood ? shownMenu : isHousing ? units : offers).length === 0 ? (
            <AppText muted size={13}>
              Nothing listed yet
            </AppText>
          ) : isFood ? (
            shownMenu.map(renderMenuRow)
          ) : isHousing ? (
            units.map((u) => {
              const prop = Array.isArray(u.properties) ? u.properties[0] : u.properties;
              return (
                <Pressable
                  key={u.id}
                  onPress={() => router.push(`/housing/${u.id}`)}
                  style={[styles.offerRow, { backgroundColor: colors.surface }]}
                >
                  <View style={[styles.offerThumb, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }]}>
                    <Ionicons name="bed-outline" size={20} color={colors.fg} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="600" numberOfLines={1}>
                      {u.title}
                    </AppText>
                    <AppText muted size={12} numberOfLines={1}>
                      {[prop?.title, prop?.address_public].filter(Boolean).join(" · ")}
                    </AppText>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <AppText weight="700" size={13}>
                      {formatNaira(unitTotal(u))}
                    </AppText>
                    <AppText muted size={11}>
                      /{u.rent_period || "year"}
                    </AppText>
                  </View>
                </Pressable>
              );
            })
          ) : (
            offers.map((o) => {
              const oImg = publicMediaUrl("listing-media", o.image_url);
              return (
                <Pressable
                  key={o.id}
                  onPress={() => router.push(`/explore/marketplace/${o.id}`)}
                  style={[styles.offerRow, { backgroundColor: colors.surface }]}
                >
                  {oImg ? (
                    <Image source={{ uri: oImg }} style={styles.offerThumb} />
                  ) : (
                    <View style={[styles.offerThumb, { backgroundColor: colors.accentSoft }]} />
                  )}
                  <AppText weight="600" style={{ flex: 1 }} numberOfLines={1}>
                    {o.title}
                  </AppText>
                  <AppText weight="700" size={13}>
                    {formatNaira(o.price)}
                  </AppText>
                </Pressable>
              );
            })
          )}

          {biz.reviews?.length ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <AppText weight="700" size={16}>
                  Reviews ({biz.stats.review_count})
                </AppText>
                {biz.stats.reviews_replied_count > 0 ? (
                  <AppText size={12} muted>
                    {biz.stats.reviews_replied_count} replied
                  </AppText>
                ) : null}
              </View>
              {biz.reviews.map((r) => (
                <View key={r.id} style={[styles.review, { backgroundColor: colors.surface }]}>
                  <AppText size={13} weight="700" style={{ color: "#F5B301" }}>
                    {"★".repeat(r.rating)}
                    <AppText size={13} muted>
                      {"★".repeat(5 - r.rating)}
                    </AppText>
                  </AppText>
                  {r.comment ? <AppText size={13}>{r.comment}</AppText> : null}
                  {r.business_reply ? (
                    <AppText size={12} muted>
                      Reply: {r.business_reply}
                    </AppText>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          {status ? (
            <AppText size={13} style={{ color: colors.danger }}>
              {status}
            </AppText>
          ) : null}
        </View>
      </ScrollView>

      <View
        style={[
          styles.footer,
          { paddingBottom: Math.max(insets.bottom, 14), backgroundColor: colors.bg, borderTopColor: colors.border },
        ]}
      >
        {isFood && count > 0 ? (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable
              onPress={() => void onMessage()}
              disabled={busy}
              style={[styles.msgBtn, { width: 56, backgroundColor: colors.surface }]}
              accessibilityLabel="Message the kitchen"
            >
              <Ionicons name="chatbubble-outline" size={20} color={colors.fg} />
            </Pressable>
            <Pressable onPress={() => router.push("/cart")} style={[styles.msgBtn, { flex: 1, backgroundColor: colors.inverseBg }]}>
              <AppText weight="700" style={{ color: colors.inverseFg }}>
                {`View cart · ${count} item${count === 1 ? "" : "s"} · ${formatNaira(cartSubtotal(getCart()))}`}
              </AppText>
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => void onMessage()}
            disabled={busy}
            style={[styles.msgBtn, { backgroundColor: colors.inverseBg, opacity: busy ? 0.6 : 1 }]}
          >
            <AppText weight="700" style={{ color: colors.inverseFg }}>
              {busy ? "…" : "Message"}
            </AppText>
          </Pressable>
        )}
      </View>

      <Modal visible={!!picking} transparent animationType="slide" onRequestClose={() => setPicking(null)}>
        <Pressable style={styles.backdrop} onPress={() => setPicking(null)} />
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 16) }]}>
          <AppText weight="700" size={18}>
            {picking?.name}
          </AppText>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 16, paddingVertical: 8 }}>
            {picking?.menu_option_groups.map((g) => (
              <View key={g.id} style={{ gap: 8 }}>
                <AppText weight="700" size={14}>
                  {g.name}
                  <AppText size={12} muted>
                    {"  "}
                    {g.required ? "Required" : "Optional"} · {g.multi ? "Pick any" : "Pick one"}
                  </AppText>
                </AppText>
                {g.menu_options.map((o) => {
                  const on = picked[g.id]?.includes(o.id);
                  const out = o.in_stock === false;
                  return (
                    <Pressable
                      key={o.id}
                      disabled={out}
                      onPress={() => togglePick(g, o.id)}
                      style={[
                        styles.optionRow,
                        { borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : colors.surface, opacity: out ? 0.5 : 1 },
                      ]}
                    >
                      <Ionicons
                        name={g.multi ? (on ? "checkbox" : "square-outline") : on ? "radio-button-on" : "radio-button-off"}
                        size={20}
                        color={colors.fg}
                      />
                      <AppText style={{ flex: 1 }}>{o.name}</AppText>
                      <AppText size={13} muted>
                        {out ? "Sold out" : Number(o.price_delta) > 0 ? `+${formatNaira(Number(o.price_delta))}` : ""}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>
          {pickMissing ? (
            <AppText size={12} style={{ color: colors.danger }}>
              Choose a {pickMissing.toLowerCase()} option first.
            </AppText>
          ) : null}
          <Pressable
            onPress={confirmPick}
            disabled={!!pickMissing}
            style={[styles.msgBtn, { backgroundColor: colors.inverseBg, opacity: pickMissing ? 0.5 : 1 }]}
          >
            <AppText weight="700" style={{ color: colors.inverseFg }}>
              {picking ? `Add to cart · ${formatNaira(priceOf(picking) + pickExtra)}` : "Add"}
            </AppText>
          </Pressable>
        </View>
      </Modal>

      <Modal visible={logoPreview} transparent animationType="fade" onRequestClose={() => setLogoPreview(false)}>
        <Pressable onPress={() => setLogoPreview(false)} style={styles.photoBackdrop}>
          {logoUri ? <Image source={{ uri: logoUri }} style={{ width: "100%", aspectRatio: 1 }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  topCircle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  body: { padding: 20, gap: 14 },
  notice: { padding: 12, borderRadius: radii.md },
  offerRow: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: radii.md },
  offerThumb: { width: 44, height: 44, borderRadius: 10 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 6 },
  stepBtn: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  addBtn: { paddingHorizontal: 14, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  review: { padding: 12, borderRadius: radii.md, gap: 4 },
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
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: { padding: 20, gap: 12, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  photoBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center" },
});
