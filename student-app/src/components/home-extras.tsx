import { StyleSheet, View } from "react-native";
import { RoommateEntry } from "@/src/components/roommate-entry";
import { SosEntry } from "@/src/components/sos-entry";
import { StreakEntry } from "@/src/components/streak-entry";

/** Home: roommates. Celebrations stay hidden until there is something to celebrate (popup only). */
export function HomeExtras() {
  return (
    <View style={[styles.grid, { paddingHorizontal: 20 }]}>
      <View style={{ width: "100%" }}>
        <RoommateEntry />
      </View>
    </View>
  );
}

/** Compact 2-column row on Profile: daily streak and SOS. */
export function ProfileExtras() {
  return (
    <View style={styles.grid}>
      <View style={styles.cell}>
        <StreakEntry />
      </View>
      <View style={styles.cell}>
        <SosEntry />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  cell: { width: "48%", flexGrow: 1 },
});
