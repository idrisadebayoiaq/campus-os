import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, type ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { AppText, Checkbox } from "@/src/components/ui";
import { checklistItems, insertChecklistItem, toggleChecklistLine } from "@/src/lib/notes";
import { useTheme } from "@/src/theme/ThemeProvider";

/** Title + free-text body, like a phone notes app. Lines written as "- [ ] item" become a tickable checklist. */
export function PlainNoteEditor({
  title,
  body,
  onTitle,
  onBody,
  onBlur,
  autoFocus,
}: {
  title: string;
  body: string;
  onTitle: (v: string) => void;
  onBody: (v: string) => void;
  onBlur: () => void;
  autoFocus?: boolean;
}) {
  const c = useTheme();
  const bodyRef = useRef<ComponentRef<typeof TextInput>>(null);
  const cursor = useRef<number | null>(null);
  const items = useMemo(() => checklistItems(body), [body]);
  const done = items.filter((i) => i.checked).length;

  function addChecklistItem() {
    const next = insertChecklistItem(body, cursor.current);
    onBody(next.body);
    cursor.current = next.cursor;
    bodyRef.current?.focus();
    requestAnimationFrame(() => bodyRef.current?.setSelection(next.cursor, next.cursor));
  }

  return (
    <View style={{ gap: 6 }}>
      <TextInput
        value={title}
        onChangeText={onTitle}
        onBlur={onBlur}
        placeholder="Title"
        placeholderTextColor={c.muted}
        selectionColor={c.accent}
        maxLength={120}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => bodyRef.current?.focus()}
        style={[styles.title, { color: c.fg }]}
      />
      <View style={styles.toolbar}>
        <Pressable
          onPress={addChecklistItem}
          accessibilityLabel="Add a checklist item"
          style={({ pressed }) => [styles.tool, { backgroundColor: c.surface, opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="checkbox-outline" size={16} color={c.fg} />
          <AppText size={13} weight="600">
            Checklist
          </AppText>
        </Pressable>
      </View>
      <TextInput
        ref={bodyRef}
        value={body}
        onChangeText={onBody}
        onBlur={onBlur}
        onSelectionChange={(e) => {
          cursor.current = e.nativeEvent.selection.start;
        }}
        autoFocus={autoFocus}
        multiline
        scrollEnabled={false}
        textAlignVertical="top"
        placeholder="Start writing…"
        placeholderTextColor={c.muted}
        selectionColor={c.accent}
        style={[styles.body, { color: c.fg }]}
      />
      {items.length ? (
        <View style={[styles.checklist, { backgroundColor: c.surface }]}>
          <AppText muted size={12} weight="700" style={{ letterSpacing: 0.4 }}>
            {`CHECKLIST · ${done}/${items.length} DONE`}
          </AppText>
          {items.map((it) => (
            <Checkbox key={it.line} checked={it.checked} onChange={() => onBody(toggleChecklistLine(body, it.line))}>
              <AppText
                size={15}
                muted={it.checked}
                style={it.checked ? { textDecorationLine: "line-through" } : undefined}
              >
                {it.text || " "}
              </AppText>
            </Checkbox>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontWeight: "700", paddingVertical: 4 },
  toolbar: { flexDirection: "row", gap: 8 },
  tool: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  body: { fontSize: 16, lineHeight: 24, minHeight: 320, paddingTop: 6, paddingBottom: 12 },
  checklist: { borderRadius: 16, padding: 14, gap: 12 },
});
