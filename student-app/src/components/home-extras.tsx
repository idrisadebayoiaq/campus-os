import { StyleSheet, View } from "react-native";
import { CelebrationEntry } from "@/src/components/celebration-entry";
import { RoommateEntry } from "@/src/components/roommate-entry";
import { SosEntry } from "@/src/components/sos-entry";
import { StreakEntry } from "@/src/components/streak-entry";

/** Compact 2-column row of the newer feature cards (streak, SOS, roommates, celebrations). */
export function HomeExtras() {
  return (
    <View style={styles.grid}>
      <View style={styles.cell}>
        <StreakEntry />
      </View>
      <View style={styles.cell}>
        <SosEntry />
      </View>
      <View style={styles.cell}>
        <RoommateEntry />
      </View>
      <View style={styles.cell}>
        <CelebrationEntry />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 20 },
  cell: { width: "48%", flexGrow: 1 },
});
