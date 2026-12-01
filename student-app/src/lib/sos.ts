import * as Location from "expo-location";
import { Linking, Platform } from "react-native";
import { rpc } from "@/src/lib/community";

/** The one red used for SOS everywhere. */
export const SOS_RED = "#DC2626";
export const SOS_RED_DARK = "#991B1B";

export type ContactStatus = "pending" | "accepted" | "declined";
/** waiting = picked person who has not answered; invite = added by phone and not accepted yet. */
export type ContactState = "accepted" | "declined" | "waiting" | "invite";

export type EmergencyContact = {
  id: string;
  contact_user_id: string | null;
  name: string;
  account_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  relationship: string | null;
  status: ContactStatus;
  state: ContactState;
  added_via: "person" | "phone";
  app_user: boolean;
};

export type ContactRequest = {
  id: string;
  owner_id: string;
  name: string;
  avatar_url: string | null;
  relationship: string | null;
};

export type SosOverview = {
  contacts: EmergencyContact[];
  requests: ContactRequest[];
  protecting: ContactRequest[];
  alerts_on: boolean;
  active_alert: { id: string; created_at: string; updated_at: string; message: string | null } | null;
};

export type SosStart = {
  id: string;
  /** Accepted app contacts alerted with location. */
  notified: number;
  /** App users who have not accepted yet: told "may need help", no location. */
  pending_nudged: number;
  /** Numbers to text from the phone because they are not alerted in the app. */
  phone_contacts: number;
  contacts: number;
  existing: boolean;
};

export type SosForContact = {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  phone: string | null;
  status: "active" | "resolved" | "false_alarm";
  live: boolean;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  address: string | null;
  battery: number | null;
  message: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export type SosInboxItem = {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  message: string | null;
  created_at: string;
  updated_at: string;
};

export const RELATIONS = ["Parent", "Sibling", "Partner", "Friend", "Roommate", "Guardian", "Other"].map((r) => ({
  value: r,
  label: r,
}));

export const MAX_CONTACTS = 5;
/** How often the live location is posted while an alert is active. */
export const SOS_POST_MS = 15_000;

export const loadSosOverview = () => rpc<SosOverview>("my_emergency_contacts");
export const loadSosInbox = () => rpc<SosInboxItem[]>("my_sos_inbox");

export function addContact(args: { user: string | null; name: string; phone: string; relation: string | null }) {
  return rpc<string>("add_emergency_contact", {
    p_user: args.user,
    p_name: args.name || null,
    p_phone: args.phone || null,
    p_relation: args.relation,
  });
}

export const respondContact = (id: string, accept: boolean) =>
  rpc<void>("respond_emergency_contact", { p_id: id, p_accept: accept });
export const removeContact = (id: string) => rpc<void>("remove_emergency_contact", { p_id: id });
export const setSosAlerts = (on: boolean) => rpc<void>("set_sos_alerts", { p_on: on });

export const startSos = (args: {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  address: string | null;
  message?: string | null;
}) =>
  rpc<SosStart>("start_sos", {
    p_lat: args.lat,
    p_lng: args.lng,
    p_accuracy: args.accuracy,
    p_message: args.message ?? null,
    p_address: args.address,
  });

export const postSosLocation = (alert: string, lat: number, lng: number, accuracy: number | null) =>
  rpc<void>("update_sos_location", { p_alert: alert, p_lat: lat, p_lng: lng, p_accuracy: accuracy });

export const resolveSos = (alert: string, falseAlarm: boolean) =>
  rpc<void>("resolve_sos", { p_alert: alert, p_false_alarm: falseAlarm });

export const loadSosForContact = (alert: string) => rpc<SosForContact>("sos_for_contact", { p_alert: alert });

/* ------------------------------ location ------------------------------ */

export type Fix = { lat: number; lng: number; accuracy: number | null };

/** Asks for foreground location at SOS time. Returns false when the person says no. */
export async function ensureLocationPermission() {
  try {
    const cur = await Location.getForegroundPermissionsAsync();
    if (cur.granted) return true;
    const res = await Location.requestForegroundPermissionsAsync();
    return res.granted;
  } catch {
    return false;
  }
}

/** Best quick fix: a fresh reading with a short timeout, else the last known one. */
export async function currentFix(): Promise<Fix | null> {
  try {
    const fresh = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
    ]);
    const pos = fresh ?? (await Location.getLastKnownPositionAsync());
    if (!pos) return null;
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null };
  } catch {
    return null;
  }
}

export async function addressFor(fix: Fix): Promise<string | null> {
  try {
    const [a] = await Location.reverseGeocodeAsync({ latitude: fix.lat, longitude: fix.lng });
    if (!a) return null;
    const street = [a.streetNumber, a.street].filter(Boolean).join(" ") || a.name;
    const text = [street, a.district || a.subregion, a.city || a.region].filter(Boolean).join(", ");
    return text ? text.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/* ------------------------------ links ------------------------------ */

export const mapsPoint = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
export const mapsDirections = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

export const openDirections = (lat: number, lng: number) => Linking.openURL(mapsDirections(lat, lng));
export const callNumber = (phone: string) => Linking.openURL(`tel:${phone}`);

/** Opens the SMS app with a ready SOS text carrying a Maps link. */
export function smsSos(phone: string, fix: { lat: number; lng: number } | null, firstName?: string | null) {
  return textNumbers([phone], sosText(firstName ?? null, fix));
}

/* ------------------------------ phone numbers ------------------------------ */

const WEB = (process.env.EXPO_PUBLIC_STUDENT_WEB_URL || "https://campusos-stud.vercel.app").replace(/\/$/, "");
export const DOWNLOAD_URL = `${WEB}/download`;

/** Same rules as public.normalize_phone: Nigerian 0803…, 803…, 234803…, +234803… and any +country number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  let s = (raw ?? "").replace(/[^0-9+]/g, "");
  if (!s) return null;
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  let d = s.replace(/\D/g, "");
  if (s.startsWith("+")) {
    if (d.startsWith("2340")) d = `234${d.slice(4)}`;
  } else if (d.startsWith("2340") && d.length === 14) d = `234${d.slice(4)}`;
  else if (d.startsWith("234") && d.length === 13) {
    // already international
  } else if (d.startsWith("0") && d.length === 11) d = `234${d.slice(1)}`;
  else if (d.length === 10 && /^[789]/.test(d)) d = `234${d}`;
  else return null;
  if (d.startsWith("234") && !/^234[789][01]\d{8}$/.test(d)) return null;
  if (!/^[1-9]\d{7,14}$/.test(d)) return null;
  return `+${d}`;
}

/** "+234 803 123 4567" for Nigerian numbers, else the E.164 form. */
export function prettyPhone(e164: string) {
  const m = /^\+234(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+234 ${m[1]} ${m[2]} ${m[3]}` : e164;
}

/** First name from the signed-in account (works offline, which matters during an SOS). */
export function firstNameOf(user: { user_metadata?: Record<string, unknown> } | null | undefined) {
  const m = user?.user_metadata ?? {};
  const pick = [m.preferred_name, m.first_name, m.full_name].find((v) => typeof v === "string" && v.trim());
  return typeof pick === "string" ? pick.trim().split(/\s+/)[0] : null;
}

export function sosText(firstName: string | null, fix: { lat: number; lng: number } | null) {
  const who = firstName?.trim() || "I";
  const needs = who === "I" ? "I need help" : `${who} needs help`;
  return fix
    ? `🚨 ${needs} (SOS from CampusOS). Live location: https://www.google.com/maps?q=${fix.lat.toFixed(6)},${fix.lng.toFixed(6)} Call them now.`
    : `🚨 ${needs} (SOS from CampusOS). Location not available. Call them now.`;
}

export function inviteText(myName: string | null) {
  const who = myName?.trim() || "A friend";
  return `${who} added you as an emergency contact on CampusOS. Install the app and sign up with this number (or add it in Edit profile) to accept: ${DOWNLOAD_URL}`;
}

/**
 * Opens the SMS composer with every number and the text filled in. The person still taps Send.
 * expo-sms handles several recipients; older builds without it fall back to an sms: link.
 */
export async function textNumbers(phones: string[], text: string) {
  const list = [...new Set(phones.filter(Boolean))];
  if (!list.length) return false;
  try {
    const SMS = await import("expo-sms");
    if (await SMS.isAvailableAsync()) {
      await SMS.sendSMSAsync(list, text);
      return true;
    }
  } catch {
    // Native module missing in this build: use the link below.
  }
  const to = Platform.OS === "ios" ? `/open?addresses=${list.join(",")}` : list.join(";");
  const sep = Platform.OS === "ios" ? "&" : "?";
  try {
    await Linking.openURL(`sms:${to}${sep}body=${encodeURIComponent(text)}`);
    return true;
  } catch {
    return false;
  }
}

/** WhatsApp to one number, or the chat picker when there are several. */
export async function whatsappText(phones: string[], text: string) {
  const list = [...new Set(phones.filter(Boolean))];
  const digits = list.length === 1 ? (normalizePhone(list[0]) ?? list[0]).replace(/\D/g, "") : "";
  const url = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** Metres between two points (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function distanceText(m: number) {
  return m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/** "12s ago", "3m ago", "2h ago". */
export function agoText(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "";
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
