import { router } from "expo-router";
import { Linking } from "react-native";
import { Group, ListRow } from "@/src/components/page";
import { CrudScreen } from "@/src/components/study";
import { CACHE_KEYS } from "@/src/lib/offline";
import { useStudentKind } from "@/src/lib/student-kind";
import type { LocalMeta } from "@/src/lib/study";

type Tutor = LocalMeta & {
  id: string;
  name: string;
  subject?: string | null;
  contact?: string | null;
  rate?: string | null;
};

function contactLink(contact: string) {
  if (contact.includes("@")) return `mailto:${contact}`;
  const digits = contact.replace(/[^0-9+]/g, "");
  return digits.length >= 7 ? `tel:${digits}` : null;
}

export default function TutorsScreen() {
  const { isExamPrep } = useStudentKind();
  return (
    <CrudScreen<Tutor>
      title="Tutors"
      subtitle={isExamPrep ? "Private & CampusOS tutor rooms" : "Keep tutor contacts"}
      table="study_tutors"
      remote={false}
      cacheKey={CACHE_KEYS.tutors}
      icon="person-outline"
      header={() => (
        <Group>
          <ListRow
            icon="people-outline"
            title={isExamPrep ? "Browse exam-prep tutor rooms" : "Browse live tutor rooms"}
            subtitle="Join live sessions, quizzes and study rooms"
            chevron
            onPress={() => router.push({ pathname: "/(tabs)/community", params: { tab: "rooms" } })}
          />
        </Group>
      )}
      fields={[
        { key: "name", label: "Name", required: true },
        {
          key: "subject",
          label: isExamPrep ? "Subject" : "Course",
          placeholder: isExamPrep ? "Physics, Mathematics" : "MTH 101",
        },
        { key: "contact", label: "Phone or email" },
        { key: "rate", label: "Rate", placeholder: "₦2,000 / session" },
      ]}
      addLabel="Add tutor"
      emptyTitle="No tutors saved"
      searchText={(t) => `${t.name} ${t.subject ?? ""}`}
      renderItem={(t) => {
        const link = t.contact ? contactLink(t.contact) : null;
        return {
          title: t.name,
          subtitle: [t.subject, t.contact].filter(Boolean).join(" · ") || undefined,
          badge: t.rate ?? undefined,
          onPress: link ? () => void Linking.openURL(link) : undefined,
        };
      }}
      emptyBody="Save tutors you trust, or join a live tutor room above."
    />
  );
}
