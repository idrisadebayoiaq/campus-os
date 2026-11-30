import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/src/components/ui";
import { useTheme } from "@/src/theme/ThemeProvider";

const isRegional = (c: string) => {
  const cp = c.codePointAt(0) ?? 0;
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
};

/** Splits a run of emoji into whole emoji (flags, keycaps, skin tones and joined sequences stay together). */
function split(s: string) {
  const cps = Array.from(s.replace(/\s+/g, ""));
  const out: string[] = [];
  for (let i = 0; i < cps.length; i++) {
    let g = cps[i];
    if (isRegional(g) && i + 1 < cps.length && isRegional(cps[i + 1])) {
      out.push(g + cps[++i]);
      continue;
    }
    while (i + 1 < cps.length) {
      const cp = cps[i + 1].codePointAt(0) ?? 0;
      if (cp === 0xfe0f || cp === 0x20e3 || (cp >= 0x1f3fb && cp <= 0x1f3ff)) {
        g += cps[++i];
      } else if (cp === 0x200d && i + 2 < cps.length) {
        g += cps[i + 1] + cps[i + 2];
        i += 2;
      } else {
        break;
      }
    }
    out.push(g);
  }
  return out;
}

const CATEGORIES: { key: string; icon: keyof typeof Ionicons.glyphMap; label: string; emojis: string[] }[] = [
  {
    key: "smileys",
    icon: "happy-outline",
    label: "Smileys",
    emojis: split(
      "😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁😮😯😲😳🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾",
    ),
  },
  {
    key: "people",
    icon: "hand-left-outline",
    label: "Gestures",
    emojis: split(
      "👋🤚🖐✋🖖🫱🫲🫳🫴👌🤌🤏✌🤞🫰🤟🤘🤙👈👉👆🖕👇☝🫵👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍💅🤳💪🦾👂👃🧠👀👁👅👄🫦👶🧒👦👧🧑👱👨🧔👩🧓👴👵🙍🙎🙅🙆💁🙋🧏🙇🤦🤷👮🕵💂🥷👷🤴👸👳👲🧕🤵👰🤰🫄🤱👼🎅🤶🦸🦹🧙🧚🧛🧜🧝🧞🧟💆💇🚶🧍🧎🏃💃🕺👯🧖🧗🤺🏇⛷🏂🏌🏄🚣🏊⛹🏋🚴🚵🤸🤼🤽🤾🤹🧘🛀🛌👭👫👬💏💑👪",
    ),
  },
  {
    key: "hearts",
    icon: "heart-outline",
    label: "Hearts",
    emojis: split("❤🧡💛💚💙💜🤎🖤🤍🩷🩵🩶💔❣💕💞💓💗💖💘💝💟💌💋💯💢💥💫💦💨🕳💬🗨🗯💭💤✨🌟⭐🔥🎉🎊"),
  },
  {
    key: "nature",
    icon: "leaf-outline",
    label: "Nature",
    emojis: split(
      "🐶🐱🐭🐹🐰🦊🐻🐼🐻‍❄🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🪱🐛🦋🐌🐞🐜🪰🪲🪳🦟🦗🕷🦂🐢🐍🦎🦖🦕🐙🦑🦐🦞🦀🐡🐠🐟🐬🐳🐋🦈🐊🐅🐆🦓🦍🦧🐘🦛🦏🐪🐫🦒🦘🦬🐃🐂🐄🐎🐖🐏🐑🦙🐐🦌🐕🐩🐈🐓🦃🦤🦚🦜🦢🦩🕊🐇🦝🦨🦡🦫🦦🦥🐁🐀🐿🦔🌵🎄🌲🌳🌴🪵🌱🌿☘🍀🎍🪴🎋🍃🍂🍁🍄🐚🪨🌾💐🌷🌹🥀🌺🌸🌼🌻🌞🌝🌛🌜🌚🌕🌙🌎🌍🌏🪐💫⭐🌟✨⚡☄💥🔥🌪🌈☀🌤⛅🌥☁🌦🌧⛈🌩🌨❄☃⛄🌬💨💧💦☔☂🌊",
    ),
  },
  {
    key: "food",
    icon: "fast-food-outline",
    label: "Food",
    emojis: split(
      "🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬🥒🌶🫑🌽🥕🫒🧄🧅🥔🍠🥐🥯🍞🥖🥨🧀🥚🍳🧈🥞🧇🥓🥩🍗🍖🌭🍔🍟🍕🫓🥪🥙🧆🌮🌯🫔🥗🥘🫕🥫🍝🍜🍲🍛🍣🍱🥟🦪🍤🍙🍚🍘🍥🥠🥮🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🌰🥜🍯🥛🍼🫖☕🍵🧃🥤🧋🍶🍺🍻🥂🍷🥃🍸🍹🧉🍾🧊🥄🍴🍽🥣🥡🥢",
    ),
  },
  {
    key: "activity",
    icon: "football-outline",
    label: "Activity",
    emojis: split(
      "⚽🏀🏈⚾🥎🎾🏐🏉🥏🎱🪀🏓🏸🏒🏑🥍🏏🪃🥅⛳🪁🏹🎣🤿🥊🥋🎽🛹🛼🛷⛸🥌🎿🏆🥇🥈🥉🏅🎖🏵🎗🎫🎟🎪🎭🩰🎨🎬🎤🎧🎼🎹🥁🪘🎷🎺🪗🎸🪕🎻🎲♟🎯🎳🎮🎰🧩",
    ),
  },
  {
    key: "objects",
    icon: "bulb-outline",
    label: "Objects",
    emojis: split(
      "⌚📱💻⌨🖥🖨🖱💽💾💿📀📷📸📹🎥📞☎📺📻🎙⏰⏳💡🔦🕯💸💵💴💶💷🪙💰💳💎⚖🧰🔧🔨⚒🛠⛏🔩⚙🧱⛓🧲🔫💣🧨🪓🔪🗡⚔🛡🚬⚰🔮📿🧿💈⚗🔭🔬💊💉🩸🧬🦠🧫🧪🌡🧹🧺🧻🚽🚿🛁🧼🪥🪒🧽🛎🔑🗝🚪🪑🛋🛏🧸🖼🛍🛒🎁🎈🎏🎀🪄🎊🎉🎎🏮🎐🧧✉📩📨📧💌📥📤📦🏷📪📬📮📜📃📄📑🧾📊📈📉🗒🗓📆📅🗑📇🗃🗳🗄📋📁📂🗂🗞📰📓📔📒📕📗📘📙📚📖🔖🧷🔗📎🖇📐📏🧮📌📍✂🖊🖋✒🖌🖍📝✏🔍🔎🔏🔐🔒🔓",
    ),
  },
  {
    key: "symbols",
    icon: "checkmark-circle-outline",
    label: "Symbols",
    emojis: split(
      "✅☑✔❌❎➕➖➗✖♾‼⁉❓❔❕❗〰💲⚕♻⚜🔱📛🔰⭕🛑⛔📵🚫🔞🆗🆙🆒🆕🆓🆘🔟🔢#️⃣*️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔠🔡🔤🅰🆎🅱🆑🅾🅿ℹ🆔Ⓜ🈁🈂🈷🈶🈯🉐🈹🈚🈲🉑🈸🈴🈳㊗㊙🈺🈵🔴🟠🟡🟢🔵🟣🟤⚫⚪🟥🟧🟨🟩🟦🟪🟫⬛⬜◼◻◾◽▪▫🔶🔷🔸🔹🔺🔻💠🔘🔳🔲🏁🚩🎌🏴🏳🏳‍🌈🇳🇬🇬🇭🇰🇪🇿🇦🇺🇸🇬🇧🇨🇦",
    ),
  },
];

/** WhatsApp-style full emoji list for reacting with something other than the quick six. */
export function EmojiPicker({
  visible,
  onClose,
  onPick,
  selected,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (emoji: string) => void;
  selected?: string | null;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [cat, setCat] = useState(CATEGORIES[0].key);
  useEffect(() => {
    if (visible) setCat(CATEGORIES[0].key);
  }, [visible]);
  const columns = 8;
  const cell = Math.floor((width - 24) / columns);
  const emojis = useMemo(() => CATEGORIES.find((c) => c.key === cat)?.emojis ?? [], [cat]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          onPress={() => undefined}
          style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: Math.max(insets.bottom, 12), height: Math.min(460, height * 0.6) }]}
        >
          <View style={[styles.grab, { backgroundColor: colors.border }]} />
          <View style={styles.tabs}>
            {CATEGORIES.map((c) => (
              <Pressable
                key={c.key}
                onPress={() => setCat(c.key)}
                style={[styles.tab, cat === c.key && { backgroundColor: colors.accentSoft }]}
                accessibilityLabel={c.label}
              >
                <Ionicons name={c.icon} size={20} color={cat === c.key ? colors.accent : colors.muted} />
              </Pressable>
            ))}
          </View>
          <FlatList
            key={`${cat}-${columns}`}
            data={emojis}
            numColumns={columns}
            keyExtractor={(e, i) => `${e}-${i}`}
            initialNumToRender={64}
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => {
                  onClose();
                  onPick(item);
                }}
                style={[styles.cell, { width: cell, height: cell }, selected === item && { backgroundColor: colors.accentSoft }]}
              >
                <AppText size={Math.min(28, cell * 0.62)}>{item}</AppText>
              </Pressable>
            )}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 8 },
  grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, marginBottom: 8 },
  tabs: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 8, paddingBottom: 8 },
  tab: { width: 38, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  cell: { alignItems: "center", justifyContent: "center", borderRadius: 10 },
});
