import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { ChipRow, Notice, PageShell, Section } from "@/src/components/page";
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

const CATEGORIES = [
  { value: "electronics", label: "Electronics" },
  { value: "phones", label: "Phones" },
  { value: "books", label: "Books" },
  { value: "fashion", label: "Fashion" },
  { value: "home", label: "Room & home" },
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

export default function SellScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [loading, setLoading] = useState(true);
  const [verified, setVerified] = useState(true);
  const [campusId, setCampusId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("electronics");
  const [condition, setCondition] = useState("good");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [removed, setRemoved] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [v, campus] = await Promise.all([isStudentVerified(supabase, user.id), getStudentCampus(supabase, user.id)]);
      setVerified(v);
      setCampusId(campus?.campusId ?? null);
      if (id) {
        const [{ data: l }, { data: media }] = await Promise.all([
          supabase.from("marketplace_listings").select("title, description, price, category, condition, image_url").eq("id", id).maybeSingle(),
          supabase.from("listing_media").select("id, url, storage_path, sort_order").eq("market_listing_id", id).order("sort_order"),
        ]);
        if (l) {
          setTitle(l.title ?? "");
          setDescription(l.description ?? "");
          setPrice(l.price != null ? String(Number(l.price)) : "");
          setCategory(l.category ?? "other");
          setCondition(l.condition ?? "good");
          const rows: Photo[] = (media ?? []).map((m) => ({ key: m.id as string, url: m.url as string, path: (m.storage_path as string) ?? null, mediaId: m.id as string }));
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
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notify("Permission needed", camera ? "Allow camera access to take a photo." : "Allow photo access to add pictures.");
      return;
    }
    const res = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: room, quality: 0.7 });
    if (res.canceled) return;
    setUploading(true);
    try {
      for (const a of res.assets.slice(0, room)) {
        const mime = a.mimeType || "image/jpeg";
        const path = await uploadPicked(BUCKET, user.id, { uri: a.uri, kind: "image", name: a.fileName || "photo.jpg", mime, size: a.fileSize ?? null });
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
    ? "Give your item a title."
    : value < 100
      ? "Set a price of at least ₦100."
      : !photos.length
        ? "Add at least one photo."
        : !campusId
          ? "Set your school in your profile first so buyers near you can find this."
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
        condition,
        kind: "goods",
        image_url: photos[0]?.url ?? null,
      };
      let listingId = id ?? null;
      if (listingId) {
        const { error } = await supabase.from("marketplace_listings").update(row).eq("id", listingId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from("marketplace_listings")
          .insert({ ...row, seller_user_id: user.id, campus_id: campusId, status: "active", is_commercial: false, expires_at: new Date(Date.now() + 60 * 86400000).toISOString() })
          .select("id")
          .single();
        if (error) throw error;
        listingId = data.id as string;
      }
      const gone = removed.filter((p) => p.mediaId);
      if (gone.length) await supabase.from("listing_media").delete().in("id", gone.map((p) => p.mediaId!));
      const goneFiles = removed.map((p) => p.path).filter((p): p is string => !!p && p.startsWith(`${user.id}/`));
      if (goneFiles.length) await supabase.storage.from(BUCKET).remove(goneFiles);
      // Keep the order the seller chose: first photo is the cover.
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        if (p.mediaId) {
          await supabase.from("listing_media").update({ sort_order: i, is_cover: i === 0 }).eq("id", p.mediaId);
        } else if (p.path) {
          await supabase.from("listing_media").insert({ market_listing_id: listingId, url: p.url, storage_path: p.path, kind: "image", sort_order: i, is_cover: i === 0 });
        }
      }
      toast.success(id ? "Listing updated" : "Your item is live", id ? undefined : "Buyers pay into CampusOS escrow. You get paid when they give you their code.");
      router.replace("/my-listings");
    } catch (e) {
      notify("Couldn't save", e instanceof Error ? e.message : "Try again.", undefined, { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  if (!loading && !verified) {
    return (
      <PageShell title="Sell an item" footer={<Button title="Verify my student ID" onPress={() => router.push("/verify")} />}>
        <Notice icon="shield-checkmark-outline">Only verified students can sell on CampusOS. It keeps buyers and sellers safe.</Notice>
      </PageShell>
    );
  }

  return (
    <PageShell
      title={id ? "Edit listing" : "Sell an item"}
      subtitle="Things you no longer use, sold to students near you"
      loading={loading}
      footer={<Button title={id ? "Save changes" : "Post listing"} onPress={() => void save()} loading={busy} disabled={uploading} />}
    >
      <Section title="Photos" hint={`Up to ${MAX_PHOTOS}. The first one is the cover.`}>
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
        <Input value={title} onChangeText={setTitle} maxLength={120} placeholder="Title, e.g. HP laptop charger" />
        <Input value={price} onChangeText={setPrice} keyboardType="number-pad" placeholder="Price (₦)" />
        <Input value={description} onChangeText={setDescription} multiline maxLength={2000} placeholder="Describe it: size, model, any faults, where to meet" style={{ minHeight: 110, textAlignVertical: "top" }} />
      </Section>

      <Section title="Category">
        <ChipRow options={CATEGORIES} value={category} onChange={setCategory} />
      </Section>
      <Section title="Condition">
        <ChipRow options={CONDITIONS} value={condition} onChange={setCondition} />
      </Section>

      {value >= 100 ? (
        <Notice icon="cash-outline">
          {`Buyers pay ${formatNaira(value)} into CampusOS escrow. When you hand over the item, enter the buyer's 6-digit code to get paid. A small CampusOS fee is taken from each sale. Move your earnings to your wallet or withdraw to your bank.`}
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
