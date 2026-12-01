import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Image, Linking, View } from "react-native";
import { Card, Divider, Row } from "@/src/components/info-parts";
import { ChipRow, CollapsibleText, HoursCard, InfoRow, LinkRow, type ChipItem } from "@/src/components/profile-parts";
import { AppText } from "@/src/components/ui";
import { formatNaira } from "@/src/lib/campus";
import { publicMediaUrl } from "@/src/lib/community";
import { businessTypeLabel } from "@/src/lib/market-discovery";
import { formatMemberSince, socialLinkUrl, type BusinessPublicProfile } from "@/src/lib/profiles";
import { replyLabel } from "@/src/lib/trust";
import { useTheme } from "@/src/theme/ThemeProvider";

/** The "about" half of the chat info screen when the other side is a business. */

export function businessSubtitle(biz: BusinessPublicProfile | null) {
  if (!biz) return "Business";
  const rating =
    biz.stats?.rating_avg != null ? `★ ${Number(biz.stats.rating_avg).toFixed(1)} (${biz.stats.review_count})` : null;
  return [businessTypeLabel(biz.business_type), rating].filter(Boolean).join(" · ");
}

export function businessNote(biz: BusinessPublicProfile | null) {
  if (!biz) return undefined;
  return [biz.campus?.name, biz.address_text].filter(Boolean).join(" · ") || undefined;
}

export function BusinessTrustChips({ biz }: { biz: BusinessPublicProfile | null }) {
  if (!biz) return null;
  const items: ChipItem[] = [];
  if (biz.verification?.cac_verified || biz.verification?.level === "cac") {
    items.push({ label: "CAC verified", icon: "shield-checkmark", tone: "accent" });
  } else if (biz.verification?.level === "identity") {
    items.push({ label: "ID checked", icon: "checkmark-circle", tone: "accent" });
  }
  if (biz.verification?.endorsed) items.push({ label: "School-approved", icon: "school-outline", tone: "accent" });
  if (biz.verification?.tutor_level && biz.verification.tutor_level !== "none") {
    items.push({ label: `Tutor · ${biz.verification.tutor_level}`, icon: "easel-outline", tone: "accent" });
  }
  if (Object.keys(biz.hours || {}).length > 0 || biz.business_type === "food_vendor") {
    items.push({
      label: !biz.accepting_orders ? "Orders paused" : biz.open_now ? "Open now" : "Closed",
      icon: "time-outline",
      tone: biz.accepting_orders && biz.open_now ? "success" : "danger",
    });
  }
  const reply = replyLabel(biz.stats?.reply_median_minutes ?? null);
  if (reply) items.push({ label: reply, icon: "flash-outline", tone: "neutral" });
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 6, alignItems: "center" }}>
      <ChipRow items={items} />
    </View>
  );
}

function Pad({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 16, paddingVertical: 6, gap: 8 }}>{children}</View>;
}

function Skeleton() {
  const colors = useTheme();
  const bar = (w: string, h = 12) => (
    <View style={{ width: w as `${number}%`, height: h, borderRadius: 6, backgroundColor: colors.soft }} />
  );
  return (
    <View style={{ padding: 16, gap: 10 }}>
      {bar("92%")}
      {bar("70%")}
      {bar("45%")}
    </View>
  );
}

export function BusinessAbout({
  biz,
  loading,
  businessId,
}: {
  biz: BusinessPublicProfile | null;
  loading: boolean;
  businessId: string;
}) {
  const colors = useTheme();
  const openProfile = () => router.push(`/explore/business/${businessId}` as never);

  if (!biz) {
    return (
      <Card title="About business">
        {loading ? (
          <Skeleton />
        ) : (
          <View style={{ paddingHorizontal: 16, paddingBottom: 10, paddingTop: 2 }}>
            <AppText size={13} muted>
              Business details aren’t available right now.
            </AppText>
          </View>
        )}
        <Divider />
        <Row icon="storefront-outline" title="View full business profile" onPress={openProfile} />
      </Card>
    );
  }

  const cover = publicMediaUrl("business-media", biz.cover_url);
  const websiteOk = Boolean(biz.website_url);
  const socials = Object.entries(biz.social_links || {})
    .map(([k, v]) => ({ key: k, url: socialLinkUrl(k, v) }))
    .filter((e): e is { key: string; url: string } => Boolean(e.url));
  const memberSince = formatMemberSince(biz.stats?.member_since);

  const minFee = biz.delivery_zones?.length ? Math.min(...biz.delivery_zones.map((z) => Number(z.fee) || 0)) : null;
  const fulfil = [
    biz.pickup_available ? "Pickup" : null,
    biz.delivery_zones?.length ? `Delivery${minFee != null ? ` from ${formatNaira(minFee)}` : ""}` : null,
  ].filter(Boolean);

  const pay: string[] = [];
  if (biz.payment_methods?.accepts_card_wallet) pay.push("Card & wallet");
  if (biz.payment_methods?.pay_in_escrow) pay.push("Escrow");
  if (biz.payment_methods?.cash_on_delivery) pay.push("Cash on delivery");

  const meta = [
    biz.years_operating ? { icon: "calendar-outline" as const, label: "Experience", value: biz.years_operating } : null,
    biz.campus
      ? {
          icon: "school-outline" as const,
          label: "Campus",
          value: `${biz.campus.name}${biz.campus.institution_short_name ? ` · ${biz.campus.institution_short_name}` : ""}`,
          sub: [biz.campus.city, biz.campus.state].filter(Boolean).join(", ") || null,
        }
      : null,
    biz.address_text
      ? {
          icon: "map-outline" as const,
          label: "Address",
          value: biz.address_text,
          onPress:
            biz.lat != null && biz.lng != null
              ? () => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${biz.lat},${biz.lng}`)
              : undefined,
        }
      : null,
    fulfil.length
      ? { icon: "bicycle-outline" as const, label: "Fulfilment", value: fulfil.join(" · "), sub: biz.delivery_note }
      : null,
    pay.length ? { icon: "card-outline" as const, label: "Payments", value: pay.join(" · ") } : null,
    biz.email ? { icon: "mail-outline" as const, label: "Email", value: biz.email, onPress: () => void Linking.openURL(`mailto:${biz.email}`) } : null,
    memberSince ? { icon: "ribbon-outline" as const, label: "On CampusOS since", value: memberSince } : null,
  ].filter((m): m is NonNullable<typeof m> => Boolean(m));

  const hasHours = Object.keys(biz.hours || {}).length > 0;

  return (
    <>
      <Card title="About business">
        {cover ? (
          <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 }}>
            <Image source={{ uri: cover }} style={{ width: "100%", height: 96, borderRadius: 12, backgroundColor: colors.soft }} resizeMode="cover" />
          </View>
        ) : null}
        {biz.bio || biz.discovery_tags?.length ? (
          <Pad>
            {biz.bio ? <CollapsibleText text={biz.bio} limit={140} /> : null}
            {biz.discovery_tags?.length ? (
              <ChipRow items={biz.discovery_tags.map((t) => ({ label: t, tone: "accent" as const }))} />
            ) : null}
          </Pad>
        ) : null}
        {meta.length ? (
          <Pad>
            {meta.map((m) => (
              <InfoRow key={m.label} icon={m.icon} label={m.label} value={m.value} sub={"sub" in m ? m.sub : null} onPress={"onPress" in m ? m.onPress : undefined} />
            ))}
          </Pad>
        ) : null}
        {websiteOk || socials.length ? (
          <Pad>
            {websiteOk ? <LinkRow label="Website" url={biz.website_url} /> : null}
            {socials.map((s) => (
              <LinkRow key={s.key} icon="link-outline" label={s.key.charAt(0).toUpperCase() + s.key.slice(1)} url={s.url} />
            ))}
          </Pad>
        ) : null}
        <Divider />
        <Row
          icon="storefront-outline"
          title="View full business profile"
          subtitle="Menu or listings, delivery & reviews"
          onPress={() => router.push(`/explore/business/${biz.id}` as never)}
        />
      </Card>
      {hasHours ? (
        <View style={{ marginHorizontal: 16, marginTop: 12 }}>
          <HoursCard hours={biz.hours} openNow={biz.open_now} acceptingOrders={biz.accepting_orders} />
        </View>
      ) : null}
    </>
  );
}

export type ChatContext = { icon: keyof typeof Ionicons.glyphMap; title: string; subtitle?: string; href?: string };

export function BusinessChatContextCard({ context }: { context: ChatContext }) {
  return (
    <Card title="About this chat">
      <Row
        icon={context.icon}
        title={context.title}
        subtitle={context.subtitle}
        onPress={context.href ? () => router.push(context.href as never) : undefined}
      />
    </Card>
  );
}
