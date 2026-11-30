import * as Location from "expo-location";
import { Linking, Platform } from "react-native";
import { rpc } from "@/src/lib/community";

/** The one red used for SOS everywhere. */
export const SOS_RED = "#DC2626";
export const SOS_RED_DARK = "#991B1B";

export type ContactStatus = "pending" | "accepted" | "declined";

export type EmergencyContact = {
  id: string;
  contact_user_id: string | null;
  name: string;
  avatar_url: string | null;
  phone: string | null;
  relationship: string | null;
  status: ContactStatus;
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

export type SosStart = { id: string; notified: number; phone_contacts: number; existing: boolean };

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
export function smsSos(phone: string, fix: { lat: number; lng: number } | null) {
  const text = fix
    ? `SOS: I need help. My location: ${mapsPoint(fix.lat, fix.lng)}`
    : "SOS: I need help. Please call me now.";
  const sep = Platform.OS === "ios" ? "&" : "?";
  return Linking.openURL(`sms:${phone}${sep}body=${encodeURIComponent(text)}`);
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
