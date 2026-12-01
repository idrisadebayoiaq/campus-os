import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Empty } from "@/src/components/page";
import { confirmDelete, FormSheet, StudyShell, SyncBanner } from "@/src/components/study";
import { AppText, Button, Chip, Field, Input, SearchBar } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { formatBytes } from "@/src/lib/chat-media";
import { actionSheet, notify, toast } from "@/src/lib/feedback";
import {
  addPdfToLibrary,
  deleteLibraryFile,
  fetchLibrary,
  isCached,
  libraryCacheKey,
  LibraryError,
  MAX_LIBRARY_BYTES,
  pickPdf,
  sweepLibraryOrphans,
  titleFromFileName,
  updateLibraryFile,
  type LibraryFile,
  type PickedPdf,
} from "@/src/lib/library";
import { getCached, setCached } from "@/src/lib/offline";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type Sort = "recent" | "title";
type Draft = { title: string; author: string; tag: string };

const recentKey = (f: LibraryFile) => Math.max(Date.parse(f.created_at) || 0, Date.parse(f.last_opened_at ?? "") || 0);

export default function LibraryFilesScreen() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [items, setItems] = useState<LibraryFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("recent");
  const [filter, setFilter] = useState<string>("all");

  const [picked, setPicked] = useState<PickedPdf | null>(null);
  const [draft, setDraft] = useState<Draft>({ title: "", author: "", tag: "" });
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [editing, setEditing] = useState<LibraryFile | null>(null);
  const [saving, setSaving] = useState(false);

  const cacheKey = libraryCacheKey(user?.id);

  const store = useCallback(
    (next: LibraryFile[]) => {
      setItems(next);
      void setCached(cacheKey, next);
    },
    [cacheKey],
  );

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const rows = await fetchLibrary();
      store(rows);
      setOffline(false);
      void sweepLibraryOrphans().catch(() => undefined);
    } catch {
      setItems(await getCached<LibraryFile[]>(cacheKey, []));
      setOffline(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, cacheKey, store]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const tags = useMemo(() => {
    const set = new Set<string>();
    for (const f of items) if (f.tag) set.add(f.tag);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [items]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter((f) => {
      if (filter === "fav" && !f.favourite) return false;
      if (filter.startsWith("tag:") && f.tag !== filter.slice(4)) return false;
      if (!q) return true;
      return `${f.title} ${f.author ?? ""} ${f.tag ?? ""}`.toLowerCase().includes(q);
    });
    return filtered.sort((a, b) => (sort === "title" ? a.title.localeCompare(b.title) : recentKey(b) - recentKey(a)));
  }, [items, query, filter, sort]);

  const usedBytes = useMemo(() => items.reduce((s, f) => s + (f.file_size || 0), 0), [items]);

  async function startAdd() {
    if (offline) {
      toast.error("You're offline", "Connect to the internet to add files.");
      return;
    }
    try {
      const pdf = await pickPdf();
      if (!pdf) return;
      setPicked(pdf);
      setDraft({ title: titleFromFileName(pdf.name), author: "", tag: filter.startsWith("tag:") ? filter.slice(4) : "" });
      setUploadProgress(0);
    } catch (e) {
      notify("Can't add this file", e instanceof Error ? e.message : undefined, undefined, { tone: "danger" });
    }
  }

  async function saveUpload() {
    if (!user || !picked) return;
    if (!draft.title.trim()) {
      toast.error("Add a title");
      return;
    }
    setUploading(true);
    try {
      const item = await addPdfToLibrary(user.id, picked, draft, setUploadProgress);
      store([item, ...items]);
      setPicked(null);
      toast.success("Added to your library");
    } catch (e) {
      notify("Couldn't add the file", e instanceof LibraryError || e instanceof Error ? e.message : undefined, undefined, { tone: "danger" });
    } finally {
      setUploading(false);
    }
  }

  async function patch(item: LibraryFile, change: Partial<Pick<LibraryFile, "title" | "author" | "tag" | "favourite">>) {
    const previous = items;
    store(items.map((f) => (f.id === item.id ? { ...f, ...change } : f)));
    try {
      const updated = await updateLibraryFile(item.id, change);
      setItems((cur) => {
        const next = cur.map((f) => (f.id === item.id ? updated : f));
        void setCached(cacheKey, next);
        return next;
      });
      return true;
    } catch (e) {
      store(previous);
      toast.error("Couldn't update", e instanceof Error ? e.message : undefined);
      return false;
    }
  }

  async function saveEdit() {
    if (!editing) return;
    if (!draft.title.trim()) {
      toast.error("Add a title");
      return;
    }
    setSaving(true);
    const ok = await patch(editing, {
      title: draft.title.trim().slice(0, 200),
      author: draft.author.trim().slice(0, 120) || null,
      tag: draft.tag.trim().slice(0, 40) || null,
    });
    setSaving(false);
    if (ok) setEditing(null);
  }

  function remove(item: LibraryFile) {
    confirmDelete(item.title, async () => {
      try {
        await deleteLibraryFile(item);
        store(items.filter((f) => f.id !== item.id));
        if (filter.startsWith("tag:") && !items.some((f) => f.id !== item.id && f.tag === filter.slice(4))) setFilter("all");
      } catch (e) {
        toast.error("Couldn't delete", e instanceof Error ? e.message : undefined);
      }
    });
  }

  function openMenu(item: LibraryFile) {
    actionSheet(item.title, [
      { text: "Open", onPress: () => open(item) },
      {
        text: "Rename or tag",
        onPress: () => {
          setDraft({ title: item.title, author: item.author ?? "", tag: item.tag ?? "" });
          setEditing(item);
        },
      },
      { text: item.favourite ? "Remove from favourites" : "Add to favourites", onPress: () => void patch(item, { favourite: !item.favourite }) },
      { text: "Delete", style: "destructive", onPress: () => remove(item) },
    ]);
  }

  function open(item: LibraryFile) {
    router.push(`/study/books/${item.id}` as never);
  }

  const filters = [
    { value: "all", label: "All" },
    { value: "fav", label: "Favourites" },
    ...tags.map((t) => ({ value: `tag:${t}`, label: t })),
  ];

  const tagSuggestions = tags.filter((t) => t.toLowerCase() !== draft.tag.trim().toLowerCase()).slice(0, 8);

  const detailFields = (
    <>
      <Field label="Title *">
        <Input value={draft.title} onChangeText={(t) => setDraft((d) => ({ ...d, title: t }))} placeholder="Book or document title" maxLength={200} />
      </Field>
      <Field label="Author">
        <Input value={draft.author} onChangeText={(t) => setDraft((d) => ({ ...d, author: t }))} placeholder="Optional" maxLength={120} />
      </Field>
      <Field label="Tag">
        <Input
          value={draft.tag}
          onChangeText={(t) => setDraft((d) => ({ ...d, tag: t }))}
          placeholder="e.g. MTH 101, Biology"
          maxLength={40}
          autoCapitalize="words"
        />
        {tagSuggestions.length ? (
          <View style={styles.wrap}>
            {tagSuggestions.map((t) => (
              <Chip key={t} label={t} onPress={() => setDraft((d) => ({ ...d, tag: t }))} />
            ))}
          </View>
        ) : null}
      </Field>
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StudyShell
        title="Library"
        subtitle={items.length ? `${items.length} file${items.length === 1 ? "" : "s"} · ${formatBytes(usedBytes)} of ${formatBytes(MAX_LIBRARY_BYTES)}` : "Your PDFs, read right here"}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void load();
        }}
        banner={<SyncBanner offline={offline} notice={offline ? "Showing saved list" : null} />}
      >
        {items.length > 4 ? <SearchBar value={query} onChangeText={setQuery} placeholder="Search your library" /> : null}

        {items.length > 0 ? (
          <View style={styles.toolbar}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
              {filters.map((f) => (
                <Chip key={f.value} label={f.label} active={filter === f.value} onPress={() => setFilter(f.value)} />
              ))}
            </ScrollView>
            <Pressable
              onPress={() => setSort((s) => (s === "recent" ? "title" : "recent"))}
              style={[styles.sort, { backgroundColor: colors.surface }]}
              accessibilityLabel={`Sort by ${sort === "recent" ? "title" : "recent"}`}
            >
              <Ionicons name={sort === "recent" ? "time-outline" : "text-outline"} size={15} color={colors.fg} />
              <AppText size={12} weight="700">
                {sort === "recent" ? "Recent" : "A–Z"}
              </AppText>
            </Pressable>
          </View>
        ) : null}

        {loading ? null : items.length === 0 ? (
          <Empty
            icon="library-outline"
            title="Your library is empty"
            body="Add PDFs and read them inside the app."
            action={<Button compact title="Add PDF" onPress={() => void startAdd()} style={{ marginTop: 8 }} />}
          />
        ) : list.length === 0 ? (
          <Empty icon="search-outline" title="No matches" />
        ) : (
          <View style={{ gap: 8 }}>
            {list.map((f) => (
              <FileRow key={f.id} item={f} onPress={() => open(f)} onMenu={() => openMenu(f)} onStar={() => void patch(f, { favourite: !f.favourite })} />
            ))}
          </View>
        )}
        <View style={{ height: 72 }} />
      </StudyShell>

      {items.length > 0 ? (
        <Pressable
          onPress={() => void startAdd()}
          style={({ pressed }) => [styles.fab, { backgroundColor: colors.inverseBg, bottom: Math.max(insets.bottom, 8) + 20, opacity: pressed ? 0.9 : 1 }]}
          accessibilityLabel="Add PDF"
        >
          <Ionicons name="add" size={22} color={colors.inverseFg} />
          <AppText weight="700" size={14} style={{ color: colors.inverseFg }}>
            Add PDF
          </AppText>
        </Pressable>
      ) : null}

      <FormSheet visible={!!picked} title="Add to library" onClose={() => !uploading && setPicked(null)}>
        {picked ? (
          <View style={{ gap: 14 }}>
            <View style={[styles.fileCard, { backgroundColor: colors.surface }]}>
              <View style={[styles.fileIcon, { backgroundColor: colors.accentSoft }]}>
                <Ionicons name="document-text" size={18} color={colors.onAccent} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText size={13} weight="600" numberOfLines={1}>
                  {picked.name}
                </AppText>
                <AppText muted size={12}>
                  {formatBytes(picked.size)}
                </AppText>
              </View>
            </View>
            {detailFields}
            {uploading ? (
              <View style={{ gap: 6 }}>
                <View style={[styles.track, { backgroundColor: colors.soft }]}>
                  <View style={[styles.fill, { width: `${Math.round(uploadProgress * 100)}%`, backgroundColor: colors.accent }]} />
                </View>
                <AppText muted size={12}>
                  {uploadProgress < 1 ? `Uploading… ${Math.round(uploadProgress * 100)}%` : "Saving…"}
                </AppText>
              </View>
            ) : null}
            <AppText muted size={11}>
              Only you can see files in your library. Upload only material you have the right to use.
            </AppText>
            <Button title="Save to library" onPress={() => void saveUpload()} loading={uploading} />
          </View>
        ) : null}
      </FormSheet>

      <FormSheet visible={!!editing} title="Rename or tag" onClose={() => !saving && setEditing(null)}>
        <View style={{ gap: 14 }}>
          {detailFields}
          <Button title="Save" onPress={() => void saveEdit()} loading={saving} />
        </View>
      </FormSheet>
    </View>
  );
}

function FileRow({ item, onPress, onMenu, onStar }: { item: LibraryFile; onPress: () => void; onMenu: () => void; onStar: () => void }) {
  const colors = useTheme();
  const pct = Math.round((item.progress || 0) * 100);
  const meta = [formatBytes(item.file_size), item.pages ? `${item.pages} pages` : null, item.tag].filter(Boolean).join(" · ");
  const offlineCopy = isCached(item);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMenu}
      style={({ pressed }) => [styles.row, { backgroundColor: colors.surface, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.fileIcon, { backgroundColor: colors.accentSoft }]}>
        <Ionicons name="document-text" size={18} color={colors.onAccent} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <AppText weight="700" size={14} numberOfLines={1}>
          {item.title}
        </AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {offlineCopy ? <Ionicons name="cloud-done-outline" size={12} color={colors.muted} /> : null}
          <AppText muted size={12} numberOfLines={1} style={{ flex: 1 }}>
            {item.author ? `${item.author} · ${meta}` : meta}
          </AppText>
        </View>
        {pct > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={[styles.track, { flex: 1, backgroundColor: colors.soft }]}>
              <View style={[styles.fill, { width: `${pct}%`, backgroundColor: colors.accent }]} />
            </View>
            <AppText muted size={11} weight="600">
              {pct}%
            </AppText>
          </View>
        ) : null}
      </View>
      <Pressable onPress={onStar} hitSlop={8} accessibilityLabel={item.favourite ? "Remove from favourites" : "Add to favourites"}>
        <Ionicons name={item.favourite ? "star" : "star-outline"} size={19} color={item.favourite ? colors.warn : colors.muted} />
      </Pressable>
      <Pressable onPress={onMenu} hitSlop={8} accessibilityLabel="More">
        <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
      </Pressable>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: "row", alignItems: "center", gap: 8 },
  sort: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, height: 38, borderRadius: radii.pill },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderRadius: radii.md },
  fileIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  fileCard: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: radii.md },
  track: { height: 4, borderRadius: 2, overflow: "hidden" },
  fill: { height: 4, borderRadius: 2 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  fab: {
    position: "absolute",
    right: 20,
    height: 50,
    paddingHorizontal: 18,
    borderRadius: radii.pill,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
});
