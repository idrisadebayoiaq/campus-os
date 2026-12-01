import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from "react-native";
import { ActionTiles, Card, Divider, Hero, InfoScreen, MediaStrip, Row, type Tile } from "@/src/components/info-parts";
import { GroupPrivacyFields, type PrivacyValue } from "@/src/components/group-privacy";
import {
  BusinessAbout,
  BusinessChatContextCard,
  BusinessTrustChips,
  businessNote,
  businessSubtitle,
  type ChatContext,
} from "@/src/components/business-chat-info";
import { CollapsibleText } from "@/src/components/profile-parts";
import { RoleBadges, useRoleBadges } from "@/src/components/role-badges";
import { ClassInfo, RoomInfo } from "@/src/components/space-info";
import { AppText, Avatar, Button } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { placeCall } from "@/src/lib/calls";
import { pickFromLibrary, signedUrls } from "@/src/lib/chat-media";
import { errorText, publicMediaUrl, rpc, uploadPicked, type Person } from "@/src/lib/community";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import {
  formatDay,
  groupsInCommon,
  leaveGroup,
  loadChatInfo,
  loadSpaceInfo,
  memberLabel,
  privacyLine,
  removeGroupMember,
  setGroupAdmin,
  setGroupPrivacy,
  setMuted,
  updateGroup,
  type ChatInfo,
  type CommonGroup,
  type GroupMember,
  type SpaceInfo,
} from "@/src/lib/group";
import { formatNaira } from "@/src/lib/campus";
import { conversationTitle, kindLabel, loadChatFaces } from "@/src/lib/messaging";
import { loadBusinessProfile, normalizeUrl, type BusinessPublicProfile } from "@/src/lib/profiles";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";

const FEW = 8;

type Edit = { field: "name" | "description"; value: string } | null;

type ConvLinks = { listing_enquiry_id?: string | null; food_order_id?: string | null } | null;

/** What a business chat is about: the listing/unit enquired on, or the food order. */
async function loadChatContext(conv: ConvLinks, businessSide: boolean): Promise<ChatContext | null> {
  if (conv?.listing_enquiry_id) {
    const { data: enq } = await supabase
      .from("listing_enquiries")
      .select("marketplace_listing_id, unit_id, subject")
      .eq("id", conv.listing_enquiry_id)
      .maybeSingle();
    if (enq?.marketplace_listing_id) {
      const { data: m } = await supabase.from("marketplace_listings").select("title, price").eq("id", enq.marketplace_listing_id).maybeSingle();
      if (m) {
        return {
          icon: "pricetag-outline",
          title: m.title as string,
          subtitle: m.price != null ? formatNaira(Number(m.price)) : "Listing enquiry",
          href: businessSide ? undefined : `/explore/marketplace/${enq.marketplace_listing_id}`,
        };
      }
    } else if (enq?.unit_id) {
      const { data: u } = await supabase.from("property_units").select("title, rent_base").eq("id", enq.unit_id).maybeSingle();
      if (u) {
        return {
          icon: "home-outline",
          title: u.title as string,
          subtitle: u.rent_base != null ? formatNaira(Number(u.rent_base)) : "Housing enquiry",
          href: businessSide ? undefined : `/housing/${enq.unit_id}`,
        };
      }
    }
    return { icon: "chatbubble-outline", title: (enq?.subject as string | null) || "Enquiry" };
  }
  if (conv?.food_order_id) {
    const { data: o } = await supabase
      .from("food_orders")
      .select("id, status, total, receipt_no, fulfilment")
      .eq("id", conv.food_order_id)
      .maybeSingle();
    if (o) {
      const status = String(o.status ?? "").replace(/_/g, " ");
      return {
        icon: "receipt-outline",
        title: `Order${o.receipt_no ? ` · ${o.receipt_no}` : ""}`,
        subtitle: [status ? status.charAt(0).toUpperCase() + status.slice(1) : null, o.total != null ? formatNaira(Number(o.total)) : null]
          .filter(Boolean)
          .join(" · "),
        href: businessSide ? undefined : `/receipt?kind=food&id=${o.id}`,
      };
    }
    return { icon: "receipt-outline", title: "Order chat" };
  }
  return null;
}

export default function ChatInfoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const colors = useTheme();
  const [info, setInfo] = useState<ChatInfo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [peer, setPeer] = useState<{
    id: string;
    name: string;
    avatar: string | null;
    business: boolean;
    businessId: string | null;
  } | null>(null);
  const [profile, setProfile] = useState<Person | null>(null);
  const [bizInfo, setBizInfo] = useState<BusinessPublicProfile | null>(null);
  const [bizLoading, setBizLoading] = useState(false);
  const [chatContext, setChatContext] = useState<ChatContext | null>(null);
  const [common, setCommon] = useState<CommonGroup[]>([]);
  const [parent, setParent] = useState<{ label: string; href: string } | null>(null);
  const [space, setSpace] = useState<SpaceInfo | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [edit, setEdit] = useState<Edit>(null);
  const [saving, setSaving] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [privDraft, setPrivDraft] = useState<PrivacyValue | null>(null);
  const badges = useRoleBadges(peer && !peer.business ? peer.id : null);

  const load = useCallback(async () => {
    if (!id) {
      setLoaded(true);
      return;
    }
    if (!user) return;
    try {
      const oneToOneKinds = ["direct", "support", "listing", "order"];
      const [data, convRes] = await Promise.all([
        loadChatInfo(id),
        supabase
          .from("conversations")
          .select("kind, business_id, listing_enquiry_id, food_order_id")
          .eq("id", id)
          .maybeSingle(),
      ]);
      if (!data) {
        setLoaded(true);
        return;
      }
      setInfo(data);
      const conv = convRes.data;

      // Shared media thumbnails never block the header.
      if (data.recent_media.length) {
        void signedUrls(data.recent_media.map((m) => m.path))
          .then((urls) => setThumbs(data.recent_media.map((m) => urls[m.path]).filter(Boolean)))
          .catch(() => undefined);
      } else {
        setThumbs([]);
      }

      if (oneToOneKinds.includes(data.kind)) {
        const businessId = (conv?.business_id as string | null) ?? null;
        // Business team members see the student on the other side, like any person chat.
        const businessSide = data.my_role === "owner_business";
        const faces = await loadChatFaces(supabase, user.id, [{ id, kind: data.kind, businessId }]);
        const face = faces.get(id);
        const other = data.members.find((m) => m.user_id !== user.id && (!businessSide || m.role !== "owner_business"));
        if (face && (other || businessId)) {
          const business = Boolean(businessId) && !businessSide;
          setPeer({
            id: other?.user_id ?? businessId ?? id,
            name: face.name || other?.name || (business ? "Business" : "Student"),
            avatar: face.avatarUrl ?? other?.avatar_url ?? null,
            business,
            businessId: business ? businessId : null,
          });
          if (business && businessId) {
            setBizLoading(true);
            void loadBusinessProfile(businessId)
              .then(setBizInfo)
              .catch(() => setBizInfo(null))
              .finally(() => setBizLoading(false));
          } else if (!business && other && data.kind !== "support") {
            void rpc<Person>("social_profile", { p_user: other.user_id }).then(setProfile).catch(() => undefined);
            void groupsInCommon(other.user_id).then(setCommon).catch(() => undefined);
          }
        }
        setLoaded(true);
        void loadChatContext(conv, businessSide)
          .then(setChatContext)
          .catch(() => undefined);
        return;
      }
      setLoaded(true);

      if (data.kind === "class" || data.kind === "room") {
        const s = await loadSpaceInfo(id).catch(() => null);
        setSpace(s);
        if (s) setParent({ label: s.type === "class" ? "Open class" : "Open room", href: s.type === "class" ? `/study/class/${s.id}` : `/rooms/${s.id}` });
      }
    } catch {
      setLoaded(true);
    }
  }, [id, user]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (!loaded) {
    return (
      <InfoScreen>
        <View style={{ paddingTop: 80, alignItems: "center" }}>
          <ActivityIndicator />
        </View>
      </InfoScreen>
    );
  }

  if (!info || !user) {
    return (
      <InfoScreen title="Chat info">
        <View style={{ padding: 32, alignItems: "center", gap: 8 }}>
          <Ionicons name="alert-circle-outline" size={32} color={colors.muted} />
          <AppText muted style={{ textAlign: "center" }}>
            This chat isn’t available.
          </AppText>
        </View>
      </InfoScreen>
    );
  }

  const chatId = info.id;
  const isGroup = info.kind === "group";
  const isShared = isGroup || info.kind === "class" || info.kind === "room";
  const iAmAdmin = info.my_role === "admin";
  const canCall = (info.kind === "direct" && !!peer && !peer.business) || isShared;
  const groupName = conversationTitle({ kind: info.kind, subject: info.name, peerName: undefined });

  async function toggleMute(next: boolean) {
    setInfo((cur) => (cur ? { ...cur, muted: next } : cur));
    await setMuted(chatId, user!.id, next);
  }

  async function run(fn: () => Promise<unknown>, fail = "Couldn't do that") {
    try {
      await fn();
      await load();
    } catch (e) {
      toast.error(fail, errorText(e));
    }
  }

  const privacy: PrivacyValue = privDraft ?? {
    visibility: info.visibility === "public" ? "public" : "private",
    joinMode: info.join_mode === "open" ? "open" : "request",
    levels: info.allowed_levels ?? [],
  };

  async function changePrivacy(patch: Partial<PrivacyValue>) {
    const next = { ...privacy, ...patch };
    setPrivDraft(next);
    try {
      await setGroupPrivacy(chatId, next);
    } catch (e) {
      toast.error("Couldn't save", errorText(e));
    }
    await load();
    setPrivDraft(null);
  }

  async function saveEdit() {
    if (!edit) return;
    setSaving(true);
    try {
      await updateGroup(chatId, edit.field === "name" ? { name: edit.value } : { description: edit.value });
      setEdit(null);
      await load();
    } catch (e) {
      toast.error("Couldn't save", errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function changePhoto() {
    try {
      const picked = (await pickFromLibrary()).find((f) => f.kind === "image");
      if (!picked) return;
      const path = await uploadPicked("avatars", `${user!.id}/groups`, picked);
      const url = publicMediaUrl("avatars", path);
      if (url) await updateGroup(chatId, { avatarUrl: url });
      await load();
    } catch (e) {
      toast.error("Couldn't change the photo", errorText(e));
    }
  }

  function photoMenu() {
    if (!iAmAdmin || !isGroup) {
      if (info?.avatar_url) setPhotoOpen(true);
      return;
    }
    actionSheet("Group photo", [
      ...(info?.avatar_url ? [{ text: "View photo", onPress: () => setPhotoOpen(true) }] : []),
      { text: "Choose a new photo", onPress: () => void changePhoto() },
      ...(info?.avatar_url
        ? [{ text: "Remove photo", style: "destructive" as const, onPress: () => void run(() => updateGroup(chatId, { avatarUrl: "" })) }]
        : []),
    ]);
  }

  function memberMenu(m: GroupMember) {
    if (m.user_id === user!.id) return;
    const isAdmin = m.role === "admin";
    const isCreator = m.user_id === info?.created_by;
    actionSheet(m.name, [
      {
        text: `Message ${m.name}`,
        onPress: () =>
          void rpc<string>("start_direct_chat", { p_peer: m.user_id })
            .then((cid) => router.push(`/inbox/${cid}` as never))
            .catch((e) => toast.error("Couldn't open the chat", errorText(e))),
      },
      { text: "View profile", onPress: () => router.push(`/people/${m.user_id}` as never) },
      ...(isGroup && iAmAdmin && !isAdmin
        ? [{ text: "Make group admin", onPress: () => void run(() => setGroupAdmin(chatId, m.user_id, true)) }]
        : []),
      ...(isGroup && isAdmin && user!.id === info?.created_by
        ? [{ text: "Dismiss as admin", onPress: () => void run(() => setGroupAdmin(chatId, m.user_id, false)) }]
        : []),
      ...(isGroup && iAmAdmin && !isCreator && (!isAdmin || user!.id === info?.created_by)
        ? [
            {
              text: `Remove ${m.name}`,
              style: "destructive" as const,
              onPress: () =>
                notify(`Remove ${m.name}?`, "They will no longer get messages from this group.", [
                  { text: "Cancel", style: "cancel" },
                  { text: "Remove", style: "destructive", onPress: () => void run(() => removeGroupMember(chatId, m.user_id)) },
                ]),
            },
          ]
        : []),
    ]);
  }

  function exitGroup() {
    notify("Exit group?", "You will stop getting messages from this group.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Exit",
        style: "destructive",
        onPress: async () => {
          try {
            await leaveGroup(chatId);
            router.replace("/(tabs)/inbox" as never);
          } catch (e) {
            toast.error("Couldn't leave", errorText(e));
          }
        },
      },
    ]);
  }

  function blockPerson() {
    if (!peer) return;
    notify(`Block ${peer.name}?`, "They won't be able to message or call you, or see your posts.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: async () => {
          try {
            await rpc("block_user", { p_user: peer.id, p_on: true });
            router.replace("/(tabs)/inbox" as never);
          } catch (e) {
            toast.error("Couldn't block", errorText(e));
          }
        },
      },
    ]);
  }

  const goMedia = () => router.push(`/inbox/media?id=${chatId}` as never);
  const goStarred = () => router.push(`/inbox/starred?id=${chatId}` as never);
  const mediaTotal = info.media.total;
  const mediaLine = mediaTotal ? String(mediaTotal) : "None";

  const tiles: Tile[] = [];
  if (canCall) {
    tiles.push({ icon: "call-outline", label: "Audio", onPress: () => void placeCall(chatId, "voice") });
    tiles.push({ icon: "videocam-outline", label: "Video", onPress: () => void placeCall(chatId, "video") });
  }
  if (peer?.business && peer.businessId) {
    tiles.push({
      icon: "storefront-outline",
      label: "Business",
      onPress: () => router.push(`/explore/business/${peer.businessId}` as never),
    });
    if (bizInfo?.phone) {
      tiles.push({ icon: "call-outline", label: "Call", onPress: () => void Linking.openURL(`tel:${bizInfo.phone}`) });
    }
    if (bizInfo?.whatsapp) {
      tiles.push({
        icon: "logo-whatsapp",
        label: "WhatsApp",
        onPress: () => void Linking.openURL(`https://wa.me/${bizInfo.whatsapp!.replace(/[^\d]/g, "")}`),
      });
    }
    const bizSite = normalizeUrl(bizInfo?.website_url);
    if (bizSite) {
      tiles.push({ icon: "globe-outline", label: "Website", onPress: () => void Linking.openURL(bizSite) });
    }
  }
  if (isGroup && iAmAdmin) tiles.push({ icon: "person-add-outline", label: "Add", onPress: () => router.push(`/inbox/add-members?id=${chatId}` as never) });
  if (["direct", "listing", "order"].includes(info.kind) && peer && !peer.business && peer.id !== chatId) tiles.push({ icon: "person-circle-outline", label: "Profile", onPress: () => router.push(`/people/${peer.id}` as never) });
  if (!isGroup && parent) tiles.push({ icon: "open-outline", label: parent.label.replace("Open ", ""), onPress: () => router.push(parent.href as never) });

  const members = info.members;
  const visible = showAll ? members : members.slice(0, FEW);

  /* -------------------------------------------------------------- contact -- */
  if (!isShared) {
    const name = peer?.name || conversationTitle({ kind: info.kind, subject: info.name, peerName: undefined });
    const sub = peer?.business
      ? businessSubtitle(bizInfo)
      : profile?.handle
        ? `@${profile.handle}`
        : kindLabel(info.kind);
    const heroUri = peer?.business ? publicMediaUrl("business-media", bizInfo?.logo_url) ?? peer.avatar : peer?.avatar;

    const note = peer?.business
      ? businessNote(bizInfo)
      : profile?.school
        ? [profile.school, profile.department, profile.level ? `${profile.level}L` : null].filter(Boolean).join(" · ")
        : undefined;

    return (
      <InfoScreen title={peer?.business ? "Business info" : "Contact info"}>
        <Hero
          label={name}
          uri={heroUri}
          title={name}
          subtitle={sub}
          note={note}
          onAvatarPress={() => heroUri && setPhotoOpen(true)}
        >
          {peer?.business ? (
            <BusinessTrustChips biz={bizInfo} />
          ) : (
            <RoleBadges badges={badges} center fg={colors.fg} bg={colors.accentSoft} />
          )}
        </Hero>
        {tiles.length ? <ActionTiles items={tiles} /> : null}

        {peer?.business && peer.businessId ? (
          <BusinessAbout biz={bizInfo} loading={bizLoading} businessId={peer.businessId} />
        ) : null}

        {chatContext && !isShared ? <BusinessChatContextCard context={chatContext} /> : null}

        {!peer?.business && profile && (profile.roles?.is_lecturer || profile.roles?.is_authority || profile.roles?.has_office) ? (
          <Card title="Campus roles">
            {profile.roles?.is_lecturer ? (
              <Row
                icon="school-outline"
                title="Lecturer profile"
                subtitle="Courses, office hours & qualifications"
                onPress={() => router.push(`/lecturer/${peer!.id}` as never)}
              />
            ) : null}
            {profile.roles?.is_lecturer && (profile.roles?.is_authority || profile.roles?.has_office) ? <Divider /> : null}
            {profile.roles?.is_authority || profile.roles?.has_office ? (
              <Row
                icon="ribbon-outline"
                title="Campus office profile"
                subtitle="Role scope, term & announcements"
                onPress={() => router.push(`/authority/${peer!.id}` as never)}
              />
            ) : null}
          </Card>
        ) : null}

        {!peer?.business && profile && (profile.headline || profile.bio || profile.hometown) ? (
          <Card title="About">
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, paddingTop: 4, gap: 6 }}>
              {profile.headline ? <AppText weight="600">{profile.headline}</AppText> : null}
              {profile.bio ? <CollapsibleText text={profile.bio} limit={130} /> : null}
              {profile.hometown ? (
                <AppText size={12} muted>
                  From {profile.hometown}
                </AppText>
              ) : null}
            </View>
          </Card>
        ) : null}

        <Card>
          <Row icon="images-outline" title="Media, links and docs" right={<AppText muted size={14}>{mediaLine}</AppText>} onPress={goMedia} />
          <MediaStrip uris={thumbs} onPress={goMedia} />
          <Divider />
          <Row icon="star-outline" title="Starred messages" right={<AppText muted size={14}>{info.starred || "None"}</AppText>} onPress={goStarred} />
          <Divider />
          <Row
            icon="notifications-outline"
            title="Mute notifications"
            right={<Switch value={info.muted} onValueChange={(v) => void toggleMute(v)} trackColor={{ true: colors.accent }} />}
          />
        </Card>

        {!peer?.business && profile && (profile.interests?.length ?? 0) > 0 ? (
          <Card title="Interests">
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 16, paddingBottom: 16, paddingTop: 4 }}>
              {profile.interests!.map((i) => (
                <View key={i} style={[styles.chip, { backgroundColor: colors.accentSoft }]}>
                  <AppText size={13} weight="600">
                    {i}
                  </AppText>
                </View>
              ))}
            </View>
          </Card>
        ) : null}

        {common.length > 0 ? (
          <Card title={`${common.length} group${common.length === 1 ? "" : "s"} in common`}>
            {common.map((g, i) => (
              <View key={g.id}>
                {i > 0 ? <Divider /> : null}
                <Row
                  left={<Avatar label={g.name} size={40} uri={g.avatar_url} />}
                  title={g.name}
                  subtitle={`${g.members} members`}
                  onPress={() => router.push(`/inbox/${g.id}` as never)}
                />
              </View>
            ))}
          </Card>
        ) : null}

        {peer ? (
          <Card>
            {!peer.business ? (
              <>
                <Row icon="ban-outline" title={`Block ${peer.name}`} danger onPress={blockPerson} />
                <Divider />
              </>
            ) : null}
            <Row
              icon="thumbs-down-outline"
              title={`Report ${peer.name}`}
              danger
              onPress={() =>
                router.push({
                  pathname: "/report",
                  params: { type: peer.business ? "business" : "user", id: peer.businessId ?? peer.id, title: peer.name },
                })
              }
            />
          </Card>
        ) : null}
        <PhotoModal uri={photoOpen ? (heroUri ?? null) : null} onClose={() => setPhotoOpen(false)} />
      </InfoScreen>
    );
  }

  /* ---------------------------------------------------------- class / room -- */
  if (space) {
    const photo = info.avatar_url ?? (space.type === "room" ? space.cover_url : null);
    const props = {
      info,
      thumbs,
      userId: user.id,
      onMute: (v: boolean) => void toggleMute(v),
      onPhoto: () => photo && setPhotoOpen(true),
    };
    return (
      <>
        {space.type === "class" ? <ClassInfo {...props} space={space} /> : <RoomInfo {...props} space={space} />}
        <PhotoModal uri={photoOpen ? photo : null} onClose={() => setPhotoOpen(false)} />
      </>
    );
  }

  /* ---------------------------------------------------------------- group -- */
  const created = info.created_by_name
    ? `Created by ${info.created_by === user.id ? "you" : info.created_by_name}, ${formatDay(info.created_at)}`
    : `Created ${formatDay(info.created_at)}`;
  const sharedLabel = info.kind === "class" ? "Class" : info.kind === "room" ? "Room" : "Group";

  return (
    <InfoScreen
      title={`${sharedLabel} info`}
      right={
        isGroup && iAmAdmin ? (
          <Pressable
            onPress={() => setEdit({ field: "name", value: info.name ?? "" })}
            hitSlop={8}
            accessibilityLabel="Edit group name"
            style={styles.topAction}
          >
            <Ionicons name="pencil" size={18} color={colors.fg} />
          </Pressable>
        ) : undefined
      }
    >
      <Hero
        label={groupName}
        uri={info.avatar_url}
        title={groupName}
        subtitle={`${sharedLabel} · ${info.member_count} ${info.member_count === 1 ? "member" : "members"}`}
        onAvatarPress={photoMenu}
      />
      {isGroup && iAmAdmin ? (
        <Pressable onPress={photoMenu} style={{ alignSelf: "center", marginBottom: 4 }}>
          <AppText size={13} weight="700" style={{ color: colors.fg, textDecorationLine: "underline" }}>
            {info.avatar_url ? "Change group photo" : "Add group photo"}
          </AppText>
        </Pressable>
      ) : null}
      {tiles.length ? <ActionTiles items={tiles} /> : null}

      <Card>
        {info.description ? (
          <Row
            title={info.description}
            subtitle={created}
            onPress={isGroup && iAmAdmin ? () => setEdit({ field: "description", value: info.description ?? "" }) : undefined}
            right={isGroup && iAmAdmin ? <Ionicons name="pencil" size={16} color={colors.muted} /> : <View />}
          />
        ) : isGroup && iAmAdmin ? (
          <Row
            icon="add-circle-outline"
            title="Add group description"
            subtitle={created}
            onPress={() => setEdit({ field: "description", value: "" })}
          />
        ) : (
          <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
            <AppText size={13} muted>
              {created}
            </AppText>
          </View>
        )}
      </Card>

      <Card>
        <Row icon="images-outline" title="Media, links and docs" right={<AppText muted size={14}>{mediaLine}</AppText>} onPress={goMedia} />
        <MediaStrip uris={thumbs} onPress={goMedia} />
        <Divider />
        <Row icon="star-outline" title="Starred messages" right={<AppText muted size={14}>{info.starred || "None"}</AppText>} onPress={goStarred} />
        <Divider />
        <Row
          icon="notifications-outline"
          title="Mute notifications"
          right={<Switch value={info.muted} onValueChange={(v) => void toggleMute(v)} trackColor={{ true: colors.accent }} />}
        />
      </Card>

      {isGroup && iAmAdmin ? (
        <Card title="Group settings">
          <Row
            icon="chatbubble-ellipses-outline"
            title="Only admins can send messages"
            subtitle="Everyone else can read, but not write."
            right={
              <Switch
                value={info.send_policy === "admins"}
                onValueChange={(v) => void run(() => updateGroup(chatId, { sendPolicy: v ? "admins" : "all" }))}
                trackColor={{ true: colors.accent }}
              />
            }
          />
          <Divider />
          <View style={{ padding: 16 }}>
            <GroupPrivacyFields value={privacy} onChange={(p) => void changePrivacy(p)} />
          </View>
          {privacy.visibility === "public" && (privacy.joinMode === "request" || !!info.pending_requests) ? (
            <>
              <Divider />
              <Row
                icon="person-add-outline"
                title={`Join requests${info.pending_requests ? ` (${info.pending_requests})` : ""}`}
                onPress={() => router.push(`/inbox/join-requests?id=${chatId}` as never)}
                right={<View />}
              />
            </>
          ) : null}
        </Card>
      ) : isGroup ? (
        <Card>
          <Row icon="globe-outline" title={privacyLine(info)} />
        </Card>
      ) : null}

      <Card title={`${info.member_count} ${info.member_count === 1 ? "member" : "members"}`}>
        {isGroup && iAmAdmin ? (
          <>
            <Row
              left={
                <View style={[styles.addBadge, { backgroundColor: colors.accent }]}>
                  <Ionicons name="person-add" size={18} color={colors.onAccent} />
                </View>
              }
              title="Add members"
              onPress={() => router.push(`/inbox/add-members?id=${chatId}` as never)}
              right={<View />}
            />
            <Divider />
          </>
        ) : null}
        {visible.map((m, i) => {
          const me = m.user_id === user.id;
          const tag = memberLabel(m.role);
          return (
            <View key={m.user_id}>
              {i > 0 ? <Divider /> : null}
              <Row
                left={<Avatar label={m.name} size={44} uri={m.avatar_url} />}
                title={me ? "You" : m.name}
                subtitle={me ? undefined : undefined}
                onPress={me ? undefined : () => memberMenu(m)}
                right={
                  tag ? (
                    <View style={[styles.tag, { borderColor: colors.border }]}>
                      <AppText size={11} weight="700" muted>
                        {tag}
                      </AppText>
                    </View>
                  ) : (
                    <View />
                  )
                }
              />
            </View>
          );
        })}
        {members.length > FEW ? (
          <>
            <Divider />
            <Row
              icon={showAll ? "chevron-up" : "chevron-down"}
              title={showAll ? "Show fewer" : `View all (${members.length - FEW} more)`}
              onPress={() => setShowAll((v) => !v)}
              right={<View />}
            />
          </>
        ) : null}
      </Card>

      <Card>
        {isGroup ? (
          <>
            <Row icon="exit-outline" title="Exit group" danger onPress={exitGroup} />
            <Divider />
          </>
        ) : null}
        <Row
          icon="thumbs-down-outline"
          title={`Report ${sharedLabel.toLowerCase()}`}
          danger
          onPress={() => router.push({ pathname: "/report", params: { type: "group", id: chatId, title: groupName } })}
        />
      </Card>

      <Modal visible={!!edit} transparent animationType="fade" onRequestClose={() => setEdit(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: colors.bg }]}>
            <AppText size={18} weight="700">
              {edit?.field === "name" ? "Group name" : "Group description"}
            </AppText>
            <TextInput
              autoFocus
              value={edit?.value ?? ""}
              onChangeText={(t) => setEdit((e) => (e ? { ...e, value: t } : e))}
              placeholder={edit?.field === "name" ? "Group name" : "What is this group about?"}
              placeholderTextColor={colors.muted}
              multiline={edit?.field === "description"}
              maxLength={edit?.field === "name" ? 80 : 500}
              style={[
                styles.input,
                { color: colors.fg, backgroundColor: colors.inputBg, borderColor: colors.inputBorder },
                edit?.field === "description" && { minHeight: 100, textAlignVertical: "top" },
              ]}
            />
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Button title="Cancel" variant="ghost" onPress={() => setEdit(null)} style={{ flex: 1 }} />
              <Button
                title="Save"
                loading={saving}
                disabled={edit?.field === "name" && !edit.value.trim()}
                onPress={() => void saveEdit()}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <PhotoModal uri={photoOpen ? info.avatar_url : null} onClose={() => setPhotoOpen(false)} />
    </InfoScreen>
  );
}

function PhotoModal({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  return (
    <Modal visible={!!uri} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={styles.photoBackdrop}>
        {uri ? <Image source={{ uri }} style={{ width: "100%", aspectRatio: 1 }} resizeMode="contain" /> : null}
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  topAction: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  addBadge: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  tag: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 20 },
  sheet: { borderRadius: 24, padding: 20, gap: 14 },
  input: { borderWidth: 1.5, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  photoBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center" },
});
