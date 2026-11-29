import { schoolOnly } from "@/src/components/school-only";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Notice, PageShell, Section } from "@/src/components/page";
import { Select } from "@/src/components/picker-sheet";
import { AppText, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatNaira, getStudentCampus } from "@/src/lib/campus";
import { publicMediaUrl, uploadPicked } from "@/src/lib/community";
import { notify, toast } from "@/src/lib/feedback";
import { supabase } from "@/src/lib/supabase";
import { isStudentVerified } from "@/src/lib/verification";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

const BUCKET = "listing-media";
const MAX_PHOTOS = 6;

const KINDS = [
  { value: "goods", label: "Goods (item to hand over)" },
  { value: "service", label: "Service" },
];

const CATEGORIES = [
  { value: "electronics", label: "Electronics" },
  { value: "phones", label: "Phones & accessories" },
  { value: "books", label: "Books" },
  { value: "fashion", label: "Fashion" },
  { value: "home", label: "Room & home" },
  { value: "print", label: "Printing & stationery" },
  { value: "services", label: "Services" },
  { value: "sports", label: "Sports" },
  { value: "beauty", label: "Beauty" },
  { value: "other", label: "Other" },
];

const CONDITIONS = [
  { value: "new", label: "New" },
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
];

type Photo = { key: string; url: string; path: string | null; localUri?: string; mediaId?: string };

export default schoolOnly(SellScreen);

function SellScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [loading, setLoading] = useState(true);
  const [verified, setVerified] = useState(true);
  const [campusId, setCampusId] = useState<string | null>(null);
  const [pickupPoints, setPickupPoints] = useState<{ value: string; label: string }[]>([
    { value: "", label: "Agree in chat" },
  ]);
  const [kind, setKind] = useState<"goods" | "service">("goods");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("electronics");
  const [condition, setCondition] = useState("good");
  const [pickupPointId, setPickupPointId] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [removed, setRemoved] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [v, campus] = await Promise.all([
        isStudentVerified(supabase, user.id),
        getStudentCampus(supabase, user.id),
      ]);
      setVerified(v);
      const cid = campus?.campusId ?? null;
      setCampusId(cid);
      if (cid) {
        const { data: pts } = await supabase
          .from("pickup_points")
          .select("id, name")
          .eq("campus_id", cid)
          .eq("is_active", true)
          .order("name");
        setPickupPoints([
          { value: "", label: "Agree in chat" },
          ...((pts ?? []) as { id: string; name: string }[]).map((p) => ({ value: p.id, label: p.name })),
        ]);
      }
      if (id) {
        const [{ data: l }, { data: media }] = await Promise.all([
          supabase
            .from("marketplace_listings")
            .select("kind, title, description, price, category, condition, pickup_point_id, image_url")
            .eq("id", id)
            .maybeSingle(),
          supabase
            .from("listing_media")
            .select("id, url, storage_path, sort_order")
            .eq("market_listing_id", id)
            .order("sort_order"),
        ]);
        if (l) {
          setKind(l.kind === "service" ? "service" : "goods");
          setTitle(l.title ?? "");
          setDescription(l.description ?? "");
          setPrice(l.price != null ? String(Number(l.price)) : "");
          setCategory(l.category ?? "other");
          setCondition(l.condition ?? "good");
          setPickupPointId((l.pickup_point_id as string | null) ?? "");
          const rows: Photo[] = (media ?? []).map((m) => ({
            key: m.id as string,
            url: m.url as string,
            path: (m.storage_path as string) ?? null,
            mediaId: m.id as string,
          }));
          if (!rows.length && l.image_url) rows.push({ key: "cover", url: l.image_url, path: null });
          setPhotos(rows);
        }
      }
      setLoading(false);
    })();
  }, [user, id]);

  async function addPhotos(camera: boolean) {
    if (!user) return;
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    const perm = camera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notify("Permission needed", camera ? "Allow camera access." : "Allow photo access.");
      return;
    }
    const res = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsMultipleSelection: true,
          selectionLimit: room,
          quality: 0.7,
        });
    if (res.canceled) return;
    setUploading(true);
    try {
      for (const a of res.assets.slice(0, room)) {
        const mime = a.mimeType || "image/jpeg";
        const path = await uploadPicked(BUCKET, user.id, {
          uri: a.uri,
          kind: "image",
          name: a.fileName || "photo.jpg",
          mime,
          size: a.fileSize ?? null,
        });
        const url = publicMediaUrl(BUCKET, path) ?? "";
        setPhotos((p) => [...p, { key: path, url, path, localUri: a.uri }]);
      }
    } catch (e) {
      notify("Upload failed", e instanceof Error ? e.message : "Try again.", undefined, { tone: "danger" });
    } finally {
      setUploading(false);
    }
  }

  function removePhoto(p: Photo) {
    setPhotos((list) => list.filter((x) => x.key !== p.key));
    setRemoved((r) => [...r, p]);
  }

  const value = Math.round(Number(price.replace(/[^0-9]/g, "")) || 0);
  const problem = !title.trim()
    ? "Enter a title."
    : value < 100
      ? "Set a price of at least ₦100."
      : !photos.length
        ? "Add at least one photo."
        : !campusId
          ? "Set your campus first."
          : null;

  async function save() {
    setTried(true);
    if (problem || !user || busy) return;
    setBusy(true);
    try {
      const row = {
        title: title.trim().slice(0, 120),
        description: description.trim().slice(0, 2000) || null,
        price: value,
        category,
        condition: kind === "service" ? null : condition,
        kind,
        pickup_point_id: pickupPointId || null,
        image_url: photos[0]?.url ?? null,
      };
      let listingId = id ?? null;
      if (listingId) {
        const { error } = await supabase.from("marketplace_listings").update(row).eq("id", listingId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("marketplace_listings")
          .insert({
            ...row,
            seller_user_id: user.id,
            campus_id: campusId,
            status: "active",
            is_commercial: false,
            expires_at: new Date(Date.now() + 60 * 86400000).toISOString(),
          })
          .select("id")
          .single();
        if (error) throw error;
        listingId = data.id as string;
      }
      const gone = removed.filter((p) => p.mediaId);
      if (gone.length) await supabase.from("listing_media").delete().in("id", gone.map((p) => p.mediaId!));
      const goneFiles = removed.map((p) => p.path).filter((p): p is string => !!p && p.startsWith(`${user.id}/`));
      if (goneFiles.length) await supabase.storage.from(BUCKET).remove(goneFiles);
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        if (p.mediaId) {
          await supabase.from("listing_media").update({ sort_order: i, is_cover: i === 0 }).eq("id", p.mediaId);
        } else if (p.path) {
          await supabase
            .from("listing_media")
            .insert({ market_listing_id: listingId, url: p.url, storage_path: p.path, kind: "image", sort_order: i, is_cover: i === 0 });
        }
      }
      toast.success(id ? "Listing updated" : "Listing is live");
      router.replace("/my-listings");
    } catch (e) {
      notify("Couldn't save", e instanceof Error ? e.message : "Try again.", undefined, { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  if (!loading && !verified) {
    return (
      <PageShell title="Sell" footer={<Button title="Verify student ID" onPress={() => router.push("/verify")} />}>
        <Notice icon="shield-checkmark-outline">Verify your student ID to post listings.</Notice>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={id ? "Edit listing" : "Sell"}
      loading={loading}
      footer={<Button title={id ? "Save changes" : "Post listing"} onPress={() => void save()} loading={busy} disabled={uploading} />}
    >
      <Section title="Photos" hint={`Up to ${MAX_PHOTOS}`}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
          {photos.map((p, i) => (
            <View key={p.key} style={[styles.photo, { backgroundColor: colors.surface }]}>
              <Image source={{ uri: p.localUri ?? p.url }} style={StyleSheet.absoluteFill} />
              {i === 0 ? (
                <View style={[styles.cover, { backgroundColor: colors.inverseBg }]}>
                  <AppText size={10} weight="700" style={{ color: colors.inverseFg }}>
                    COVER
                  </AppText>
                </View>
              ) : null}
              <Pressable onPress={() => removePhoto(p)} hitSlop={8} style={styles.remove} accessibilityLabel="Remove photo">
                <Ionicons name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          ))}
          {photos.length < MAX_PHOTOS ? (
            <>
              <Pressable onPress={() => void addPhotos(false)} style={[styles.add, { borderColor: colors.border }]} disabled={uploading}>
                <Ionicons name={uploading ? "cloud-upload-outline" : "images-outline"} size={22} color={colors.fg} />
                <AppText size={12} weight="600">
                  {uploading ? "Uploading…" : "Gallery"}
                </AppText>
              </Pressable>
              <Pressable onPress={() => void addPhotos(true)} style={[styles.add, { borderColor: colors.border }]} disabled={uploading}>
                <Ionicons name="camera-outline" size={22} color={colors.fg} />
                <AppText size={12} weight="600">
                  Camera
                </AppText>
              </Pressable>
            </>
          ) : null}
        </ScrollView>
      </Section>

      <Section title="Details">
        <Select
          label="Type"
          value={kind}
          options={KINDS}
          onChange={(v) => setKind(v as "goods" | "service")}
        />
        <Input value={title} onChangeText={setTitle} maxLength={120} placeholder="Title, e.g. HP laptop charger" />
        <Input value={price} onChangeText={setPrice} keyboardType="number-pad" placeholder="Price (₦)" />
        <Select label="Category" value={category} options={CATEGORIES} onChange={setCategory} />
        {kind === "goods" ? (
          <Select label="Condition" value={condition} options={CONDITIONS} onChange={setCondition} />
        ) : null}
        {pickupPoints.length > 1 ? (
          <Select label="Pickup point" value={pickupPointId} options={pickupPoints} onChange={setPickupPointId} />
        ) : null}
        <Input
          value={description}
          onChangeText={setDescription}
          multiline
          maxLength={2000}
          placeholder="Details, faults, or meet-up notes"
          style={{ minHeight: 96, textAlignVertical: "top" }}
        />
      </Section>

      {value >= 100 ? (
        <Notice icon="shield-checkmark-outline">
          {`Buyers pay ${formatNaira(value)} into CampusOS escrow and release it with their code at handover.`}
        </Notice>
      ) : null}
      {tried && problem ? <Notice tone="danger">{problem}</Notice> : null}
    </PageShell>
  );
}

const styles = StyleSheet.create({
  photo: { width: 96, height: 96, borderRadius: radii.md, overflow: "hidden" },
  cover: { position: "absolute", left: 6, bottom: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  remove: { position: "absolute", right: 6, top: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" },
  add: { width: 96, height: 96, borderRadius: radii.md, borderWidth: 1.5, borderStyle: "dashed", alignItems: "center", justifyContent: "center", gap: 4 },
});
