import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Select } from "@/src/components/picker-sheet";
import { AppText, EmptyState } from "@/src/components/ui";
import { useAuth } from "@/src/lib/auth";
import { supabase } from "@/src/lib/supabase";
import { useTheme } from "@/src/theme/ThemeProvider";
import { radii } from "@/src/theme/tokens";
import { notify } from "@/src/lib/feedback";

type Target = { kind: "order" | "inspection" | "enquiry" | "tenancy"; ref: string; business: string; name: string; label?: string };
type Reviewable = { kind: Target["kind"]; ref_id: string; business_id: string; business_name: string; label: string; happened_at: string };

export default function ReviewScreen() {
  const params = useLocalSearchParams<{ kind?: string; ref?: string; business?: string; name?: string }>();
  const { user } = useAuth();
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<Reviewable[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<Target | null>(
    params.kind && params.ref && params.business
      ? { kind: params.kind as Target["kind"], ref: params.ref, business: params.business, name: params.name ?? "this business" }
      : null,
  );
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    void supabase.rpc("my_reviewable").then(({ data }) => {
      const items = (data as Reviewable[]) ?? [];
      setList(items);
      if (!params.ref && items.length > 0 && !target) {
        const first = items[0];
        setTarget({ kind: first.kind, ref: first.ref_id, business: first.business_id, name: first.business_name, label: first.label });
      }
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  async function submit() {
    if (!target || rating < 1) return;
    setBusy(true);
    const { error } =
      target.kind === "tenancy"
        ? await supabase.rpc("submit_tenancy_review", { p_tenancy: target.ref, p_rating: rating, p_comment: comment.trim() || null })
        : await supabase.rpc("submit_review", {
            p_business: target.business,
            p_rating: rating,
            p_comment: comment.trim() || null,
            p_order: target.kind === "order" ? target.ref : null,
            p_inspection: target.kind === "inspection" ? target.ref : null,
            p_enquiry: target.kind === "enquiry" ? target.ref : null,
          });
    setBusy(false);
    if (error) {
      notify("Couldn't save review", error.message);
      return;
    }
    notify("Review saved", undefined, [
      {
        text: "OK",
        onPress: () => {
          const remaining = list.filter((x) => x.ref_id !== target.ref);
          setList(remaining);
          setRating(0);
          setComment("");
          if (params.ref) router.back();
          else if (remaining.length) {
            const next = remaining[0];
            setTarget({ kind: next.kind, ref: next.ref_id, business: next.business_id, name: next.business_name, label: next.label });
          } else {
            setTarget(null);
          }
        },
      },
    ]);
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.top}>
        <Pressable
          onPress={() => router.back()}
          style={[styles.back, { backgroundColor: colors.surface }]}
          accessibilityLabel="Back"
        >
          <Ionicons name="chevron-back" size={20} color={colors.fg} />
        </Pressable>
        <AppText size={18} weight="700">
          Rate &amp; review
        </AppText>
        <View style={{ width: 40 }} />
      </View>

      {loading && !target ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={colors.fg} />
      ) : !target ? (
        <View style={{ padding: 16 }}>
          <EmptyState title="Nothing to review" description="Completed orders, viewings, enquiries, and ended stays show here." />
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: insets.bottom + 100 }} keyboardShouldPersistTaps="handled">
          {!params.ref && list.length > 0 ? (
            <Select
              label="Experience"
              value={`${target.kind}:${target.ref}`}
              options={list.map((r) => ({
                value: `${r.kind}:${r.ref_id}`,
                label: r.business_name,
                sub: r.label,
              }))}
              onChange={(val) => {
                const found = list.find((x) => `${x.kind}:${x.ref_id}` === val);
                if (found) {
                  setTarget({
                    kind: found.kind,
                    ref: found.ref_id,
                    business: found.business_id,
                    name: found.business_name,
                    label: found.label,
                  });
                }
              }}
            />
          ) : null}

          <AppText>
            Rate <AppText weight="700">{target.name}</AppText>
            {target.label ? ` · ${target.label}` : ""}
          </AppText>

          <View style={{ flexDirection: "row", gap: 8, justifyContent: "center" }}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable key={n} onPress={() => setRating(n)} hitSlop={6} accessibilityLabel={`${n} stars`}>
                <Ionicons name={n <= rating ? "star" : "star-outline"} size={40} color={n <= rating ? "#f5a623" : colors.muted} />
              </Pressable>
            ))}
          </View>

          <TextInput
            value={comment}
            onChangeText={setComment}
            multiline
            maxLength={600}
            placeholder="Comment (optional)"
            placeholderTextColor={colors.muted}
            style={[styles.area, { color: colors.fg, borderColor: colors.border, backgroundColor: colors.surface }]}
          />
        </ScrollView>
      )}

      {target ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14), backgroundColor: colors.bg, borderTopColor: colors.border }]}>
          <Pressable
            onPress={() => void submit()}
            disabled={busy || rating < 1}
            style={[styles.cta, { backgroundColor: colors.inverseBg, opacity: busy || rating < 1 ? 0.5 : 1 }]}
          >
            <AppText weight="700" style={{ color: colors.inverseFg }}>
              {busy ? "Saving…" : "Submit review"}
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  area: { minHeight: 110, borderWidth: 1, borderRadius: radii.md, padding: 12, fontSize: 14, textAlignVertical: "top" },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  cta: { height: 52, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
});
