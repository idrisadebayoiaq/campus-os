import { Ionicons } from "@expo/vector-icons";
import { FileMode, type File } from "expo-file-system";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent, type WebViewProps } from "react-native-webview";
import { FormSheet } from "@/src/components/study";
import { AppText, Button, Input } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { toast } from "@/src/lib/feedback";
import {
  ensureLocalCopy,
  fetchLibraryFile,
  libraryCacheKey,
  removeCachedFile,
  saveReadingProgress,
  type LibraryFile,
} from "@/src/lib/library";
import { getCached } from "@/src/lib/offline";
import {
  PDF_CHUNK_BYTES,
  READER_BASE_URL,
  bytesToBase64,
  parseReaderMessage,
  pdfjsChunks,
  readerHtml,
  type ReaderMessage,
} from "@/src/lib/pdfjs/reader";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";

type WebViewHandle = { injectJavaScript: (script: string) => void };

// react-native-webview's class typings don't line up with RN 0.88's JSX types yet.
const ReaderWebView = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

const READER_BG = "#1F1830";
const STEP_TIMEOUT_MS = 20000;

type Phase = "fetch" | "download" | "open" | "ready" | "error";
type Waiter = { type: ReaderMessage["t"]; resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

const ERROR_TEXT: Record<string, string> = {
  password: "This PDF is password-protected. Remove the password and upload it again.",
  load: "This PDF couldn't be opened. It may be damaged.",
  unsupported: "The reader couldn't start on this phone. Update Android System WebView from the Play Store, then try again.",
  crashed: "The reader stopped, probably because the phone ran low on memory. Try again.",
  timeout: "Opening took too long. Try again.",
};

export default function LibraryReaderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const webRef = useRef<WebViewHandle>(null);
  const waiter = useRef<Waiter | null>(null);
  const alive = useRef(true);
  const phaseRef = useRef<Phase>("fetch");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef<{ page: number; pages: number } | null>(null);
  const readySeen = useRef(false);

  const [item, setItem] = useState<LibraryFile | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhaseState] = useState<Phase>("fetch");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [canOpenElsewhere, setCanOpenElsewhere] = useState(false);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpText, setJumpText] = useState("");
  const source = useMemo(() => ({ html: readerHtml(READER_BG), baseUrl: READER_BASE_URL }), []);

  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const fail = useCallback(
    (message: string) => {
      if (!alive.current) return;
      waiter.current?.reject(new Error(message));
      waiter.current = null;
      setError(message);
      setPhase("error");
    },
    [setPhase],
  );

  const flushSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = pendingSave.current;
    pendingSave.current = null;
    if (next && id) void saveReadingProgress(id, next.page, next.pages);
  }, [id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      waiter.current?.reject(new Error("closed"));
      waiter.current = null;
      flushSave();
    };
  }, [flushSave]);

  // Fetch the row (or the offline copy of the list) and make sure the PDF is on the device.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    readySeen.current = false;
    setError(null);
    setFile(null);
    setProgress(0);
    setPhase("fetch");
    void (async () => {
      let row: LibraryFile | null = null;
      try {
        row = await fetchLibraryFile(id);
      } catch {
        const cached = await getCached<LibraryFile[]>(libraryCacheKey(user?.id), []);
        row = cached.find((f) => f.id === id) ?? null;
      }
      if (cancelled) return;
      if (!row) {
        fail("This file isn't in your library any more.");
        return;
      }
      setItem(row);
      setPage(row.last_page || 1);
      setPages(row.pages ?? 0);
      setPhase("download");
      try {
        const local = await ensureLocalCopy(row, (f) => !cancelled && setProgress(f));
        if (cancelled) return;
        setFile(local);
        setProgress(0);
        setPhase("open");
      } catch (e) {
        if (!cancelled) fail(e instanceof Error ? e.message : "Couldn't download the file.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, user?.id, attempt, fail, setPhase]);

  useEffect(() => {
    if (phase !== "open") return;
    const timer = setTimeout(() => {
      if (!readySeen.current) fail(ERROR_TEXT.unsupported);
    }, STEP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase, attempt, fail]);

  useEffect(() => {
    if (phase !== "error" || !file) {
      setCanOpenElsewhere(false);
      return;
    }
    let cancelled = false;
    file
      .canPreview({ mimeType: "application/pdf" })
      .then((ok) => !cancelled && setCanOpenElsewhere(ok))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [phase, file]);

  const send = useCallback((js: string, expect: ReaderMessage["t"] = "ack", timeoutMs = STEP_TIMEOUT_MS) => {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waiter.current?.timer === timer) waiter.current = null;
        reject(new Error(ERROR_TEXT.timeout));
      }, timeoutMs);
      waiter.current = {
        type: expect,
        timer,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      webRef.current?.injectJavaScript(`${js};true;`);
    });
  }, []);

  const stream = useCallback(
    async (local: File, startPage: number) => {
      try {
        for (const chunk of pdfjsChunks()) {
          if (!alive.current) return;
          await send(`window.__reader.text("${chunk.key}",${chunk.json})`);
        }
        await send("window.__reader.boot()", "booted");
        const size = local.size;
        await send(`window.__reader.open(${size},${Math.max(1, startPage)})`);
        const handle = local.open(FileMode.ReadOnly);
        try {
          let sent = 0;
          while (sent < size) {
            if (!alive.current) return;
            const bytes = await handle.readBytes(PDF_CHUNK_BYTES);
            if (!bytes.length) break;
            await send(`window.__reader.bin("${bytesToBase64(bytes)}")`);
            sent += bytes.length;
            setProgress(sent / size);
          }
        } finally {
          handle.close();
        }
        await send("window.__reader.done()", "loaded", 60000);
      } catch (e) {
        if (alive.current && e instanceof Error && e.message !== "closed") fail(e.message);
      }
    },
    [send, fail],
  );

  function onMessage(event: WebViewMessageEvent) {
    const msg = parseReaderMessage(event.nativeEvent.data);
    if (!msg) return;
    if (msg.t === "ready") {
      readySeen.current = true;
      if (file && item) void stream(file, item.last_page || 1);
      return;
    }
    if (msg.t === "error") {
      // Stray script errors are not fatal; real failures arrive as load/password/unsupported or a step timeout.
      if (msg.code !== "script") fail(ERROR_TEXT[msg.code] ?? msg.message);
      return;
    }
    if (msg.t === "loaded") {
      setPages(msg.pages);
      setPhase("ready");
    }
    if (msg.t === "page") {
      setPage(msg.page);
      setPages(msg.pages);
      pendingSave.current = { page: msg.page, pages: msg.pages };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flushSave, 1500);
    }
    if (waiter.current && waiter.current.type === msg.t) {
      const w = waiter.current;
      waiter.current = null;
      w.resolve();
    }
  }

  function retry() {
    if (phaseRef.current === "error" && error === ERROR_TEXT.load && item) removeCachedFile(item.id);
    setAttempt((a) => a + 1);
  }

  async function openElsewhere() {
    try {
      await file?.preview({ title: item?.title, mimeType: "application/pdf" });
    } catch {
      toast.error("No app can open this PDF");
    }
  }

  function jump(target: number) {
    if (!pages) return;
    const n = Math.min(pages, Math.max(1, Math.round(target)));
    webRef.current?.injectJavaScript(`window.__reader && window.__reader.goto(${n});true;`);
    setJumpOpen(false);
  }

  const busy = phase !== "ready" && phase !== "error";
  const busyLabel =
    phase === "fetch" ? "Loading…" : phase === "download" ? `Downloading… ${Math.round(progress * 100)}%` : progress > 0 ? `Opening… ${Math.round(progress * 100)}%` : "Opening…";

  return (
    <View style={[styles.root, { backgroundColor: READER_BG }]}>
      <View style={[styles.header, { paddingTop: insets.top + 6, backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/study/books" as never))}
          hitSlop={10}
          style={[styles.iconBtn, { backgroundColor: colors.surface }]}
          accessibilityLabel="Back"
        >
          <Ionicons name="arrow-back" size={20} color={colors.fg} />
        </Pressable>
        <AppText weight="700" size={16} numberOfLines={1} style={{ flex: 1 }}>
          {item?.title ?? "Library"}
        </AppText>
        {pages > 0 ? (
          <Pressable
            onPress={() => {
              setJumpText(String(page));
              setJumpOpen(true);
            }}
            disabled={phase !== "ready"}
            style={[styles.counter, { backgroundColor: colors.accentSoft }]}
            accessibilityLabel={`Page ${page} of ${pages}. Jump to page`}
          >
            <AppText weight="700" size={13} style={{ color: colors.onAccent }}>
              {page} / {pages}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        {file && phase !== "error" ? (
          <ReaderWebView
            key={attempt}
            ref={webRef}
            source={source}
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={(req) => /^(about:|blob:|data:)/.test(req.url) || req.url.startsWith(READER_BASE_URL)}
            onMessage={onMessage}
            onError={() => fail(ERROR_TEXT.load)}
            onRenderProcessGone={() => fail(ERROR_TEXT.crashed)}
            onContentProcessDidTerminate={() => fail(ERROR_TEXT.crashed)}
            javaScriptEnabled
            domStorageEnabled={false}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            setSupportMultipleWindows={false}
            javaScriptCanOpenWindowsAutomatically={false}
            mixedContentMode="never"
            cacheEnabled={false}
            textZoom={100}
            overScrollMode="never"
            bounces={false}
            setBuiltInZoomControls
            setDisplayZoomControls={false}
            webviewDebuggingEnabled={__DEV__}
            style={{ flex: 1, backgroundColor: READER_BG }}
            containerStyle={{ backgroundColor: READER_BG }}
          />
        ) : null}

        {busy ? (
          <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: READER_BG }]}>
            <ActivityIndicator color="#E2DFFE" />
            <AppText size={13} weight="600" style={{ color: "#E2DFFE" }}>
              {busyLabel}
            </AppText>
          </View>
        ) : null}

        {phase === "error" ? (
          <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: READER_BG, paddingHorizontal: 32 }]}>
            <Ionicons name="alert-circle-outline" size={40} color="#E2DFFE" />
            <AppText size={15} weight="600" style={{ color: "#F5F2FF", textAlign: "center" }}>
              {error ?? "Something went wrong."}
            </AppText>
            <Button title="Retry" onPress={retry} style={{ alignSelf: "stretch", marginTop: 8 }} />
            {canOpenElsewhere ? (
              <Button title="Open with another app" variant="ghost" onPress={() => void openElsewhere()} style={{ alignSelf: "stretch" }} />
            ) : null}
          </View>
        ) : null}
      </View>

      {pages > 0 && phase === "ready" ? (
        <View style={[styles.track, { marginBottom: Math.max(insets.bottom, 6) }]}>
          <View style={[styles.fill, { width: `${Math.min(100, (page / pages) * 100)}%`, backgroundColor: colors.accent }]} />
        </View>
      ) : null}

      <FormSheet visible={jumpOpen} title="Go to page" onClose={() => setJumpOpen(false)}>
        <View style={{ gap: 12 }}>
          <Input
            value={jumpText}
            onChangeText={(t) => setJumpText(t.replace(/[^0-9]/g, ""))}
            keyboardType="number-pad"
            placeholder={`1 – ${pages}`}
            autoFocus
            onSubmitEditing={() => jump(Number(jumpText))}
            returnKeyType="go"
          />
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="First" variant="secondary" compact onPress={() => jump(1)} style={{ flex: 1 }} />
            <Button title="Last" variant="secondary" compact onPress={() => jump(pages)} style={{ flex: 1 }} />
            <Button title="Go" compact onPress={() => jump(Number(jumpText))} disabled={!jumpText} style={{ flex: 1 }} />
          </View>
        </View>
      </FormSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  counter: { paddingHorizontal: 12, height: 32, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
  center: { alignItems: "center", justifyContent: "center", gap: 12 },
  track: { height: 3, marginHorizontal: 16, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.15)", overflow: "hidden", marginTop: 6 },
  fill: { height: 3, borderRadius: 2 },
});
