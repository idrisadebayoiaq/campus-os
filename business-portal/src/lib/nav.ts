import { hasRole, type TeamRole } from "@/lib/business";
import { isAdminOnly, isSupportOnly, type Persona } from "@/lib/persona";

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  group: string;
  /** Lowest team role that can use this page (business pages only). */
  need?: TeamRole;
};

const HOME: NavItem = { href: "/dashboard", label: "Overview", icon: "home", group: "Workspace" };
const MESSAGES: NavItem = { href: "/inbox", label: "Messages", icon: "inbox", group: "Workspace" };
const PLAN: NavItem = { href: "/plan", label: "Plan", icon: "shield", group: "Money", need: "owner" };
const PAYOUTS: NavItem = { href: "/payouts", label: "Payouts", icon: "budget", group: "Money", need: "owner" };
const REQUESTS: NavItem = { href: "/requests", label: "Payment requests", icon: "assignments", group: "Money", need: "manager" };
const TEAM: NavItem = { href: "/team", label: "Team", icon: "groups", group: "Workspace", need: "owner" };
const INSIGHTS: NavItem = { href: "/insights", label: "Insights", icon: "exams", group: "Workspace", need: "manager" };
const REVIEWS: NavItem = { href: "/reviews", label: "Reviews", icon: "bell", group: "Workspace", need: "manager" };
const BOOSTS: NavItem = { href: "/boosts", label: "Featured", icon: "shield", group: "Workspace", need: "manager" };
const HELP: NavItem = { href: "/support", label: "Help & support", icon: "support", group: "Help" };

const DESK_NAV: NavItem[] = [
  { href: "/support-desk", label: "Tickets", icon: "tickets", group: "Support desk" },
  { href: "/support-desk/knowledge", label: "Assistant knowledge", icon: "guides", group: "Support desk" },
];

const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "Overview", icon: "home", group: "Admin" },
  { href: "/admin/users", label: "Users & roles", icon: "profile", group: "Admin" },
  { href: "/admin/applications", label: "Businesses", icon: "assignments", group: "Reviews" },
  { href: "/admin/lecturers", label: "Lecturers", icon: "groups", group: "Reviews" },
  { href: "/admin/verifications", label: "CAC badges", icon: "shield", group: "Reviews" },
  { href: "/admin/boosts", label: "Boosts", icon: "budget", group: "Moderation" },
  { href: "/admin/payments", label: "Money", icon: "budget", group: "Platform" },
  { href: "/admin/disputes", label: "Disputes", icon: "shield", group: "Moderation" },
  { href: "/school/verifications", label: "Student IDs", icon: "shield", group: "Reviews" },
  { href: "/admin/listings", label: "Listings", icon: "market", group: "Moderation" },
  { href: "/admin/reports", label: "Reports", icon: "bell", group: "Moderation" },
  { href: "/school/moderation", label: "Community posts", icon: "shield", group: "Moderation" },
  { href: "/admin/rooms", label: "Rooms", icon: "groups", group: "Moderation" },
  { href: "/admin/roommates", label: "Roommate posts", icon: "groups", group: "Moderation" },
  { href: "/admin/schools", label: "Schools", icon: "school", group: "Platform" },
  { href: "/inbox", label: "Inbox", icon: "inbox", group: "Platform" },
  ...DESK_NAV,
  { href: "/admin/support-team", label: "Support team", icon: "groups", group: "Support desk" },
];

const NAV_BY_PERSONA: Record<Exclude<Persona, "admin">, NavItem[]> = {
  housing: [
    HOME,
    { href: "/listings", label: "Properties", icon: "housing", group: "Housing", need: "manager" },
    { href: "/listings/inspections", label: "Inspections", icon: "timetable", group: "Housing" },
    { href: "/listings/enquiries", label: "Enquiries", icon: "inbox", group: "Housing" },
    { href: "/tenancies", label: "Tenants", icon: "groups", group: "Housing", need: "manager" },
    { href: "/maintenance", label: "Maintenance", icon: "tickets", group: "Housing", need: "manager" },
    MESSAGES,
    INSIGHTS,
    REVIEWS,
    BOOSTS,
    TEAM,
    REQUESTS,
    PLAN,
    PAYOUTS,
    HELP,
  ],
  restaurant: [
    HOME,
    { href: "/listings/orders", label: "Orders", icon: "assignments", group: "Restaurant" },
    { href: "/listings/menu", label: "Menu", icon: "food", group: "Restaurant", need: "manager" },
    { href: "/listings/deals", label: "Deals", icon: "bell", group: "Restaurant", need: "manager" },
    { href: "/listings/delivery", label: "Delivery", icon: "send", group: "Restaurant", need: "manager" },
    MESSAGES,
    INSIGHTS,
    REVIEWS,
    BOOSTS,
    TEAM,
    PLAN,
    PAYOUTS,
    HELP,
  ],
  service: [
    HOME,
    { href: "/listings", label: "My listings", icon: "market", group: "Services", need: "manager" },
    { href: "/listings/market-orders", label: "Paid orders", icon: "assignments", group: "Services" },
    { href: "/listings/enquiries", label: "Enquiries", icon: "inbox", group: "Services" },
    MESSAGES,
    INSIGHTS,
    REVIEWS,
    BOOSTS,
    TEAM,
    REQUESTS,
    PLAN,
    PAYOUTS,
    HELP,
  ],
  seller: [
    HOME,
    { href: "/listings", label: "My listings", icon: "market", group: "Marketplace", need: "manager" },
    { href: "/listings/market-orders", label: "Paid orders", icon: "assignments", group: "Marketplace" },
    { href: "/listings/enquiries", label: "Enquiries", icon: "inbox", group: "Marketplace" },
    MESSAGES,
    INSIGHTS,
    REVIEWS,
    BOOSTS,
    TEAM,
    PLAN,
    PAYOUTS,
    HELP,
  ],
  tutor: [
    HOME,
    { href: "/rooms", label: "My rooms", icon: "groups", group: "Teaching", need: "manager" },
    { href: "/rooms/new", label: "New room", icon: "courses", group: "Teaching", need: "manager" },
    { href: "/earnings", label: "Earnings", icon: "budget", group: "Money", need: "manager" },
    MESSAGES,
    TEAM,
    PLAN,
    PAYOUTS,
    HELP,
  ],
  lecturer: [
    HOME,
    { href: "/classes", label: "Classes", icon: "courses", group: "Teaching" },
    { href: "/announcements", label: "Announcements", icon: "bell", group: "Teaching" },
    MESSAGES,
    HELP,
  ],
  school: [
    HOME,
    { href: "/school/students", label: "Students", icon: "groups", group: "School" },
    { href: "/school/leaders", label: "Student leaders", icon: "shield", group: "School" },
    { href: "/school/verifications", label: "Student IDs", icon: "shield", group: "School" },
    { href: "/school/departments", label: "Departments", icon: "school", group: "School" },
    { href: "/school/lecturers", label: "Lecturers", icon: "groups", group: "School" },
    { href: "/school/partners", label: "Partners", icon: "market", group: "School" },
    { href: "/school/announcements", label: "School news", icon: "bell", group: "School" },
    { href: "/school/celebrations", label: "Celebrations", icon: "bell", group: "School" },
    { href: "/school/moderation", label: "Community moderation", icon: "shield", group: "School" },
    MESSAGES,
    HELP,
  ],
  support: DESK_NAV,
  applicant: [
    HOME,
    { href: "/apply", label: "Apply", icon: "assignments", group: "Workspace" },
    HELP,
  ],
};

/**
 * Sidebar for the account's kind(s). Only that kind's own tools appear, and business pages
 * the user's team role can't use are left out (teamRole null = not on a business team).
 */
export function navForPersonas(personas: Persona[], teamRole: TeamRole | null = null): NavItem[] {
  if (isSupportOnly(personas)) return DESK_NAV;
  if (isAdminOnly(personas)) return ADMIN_NAV;

  const items: NavItem[] = [];
  const seen = new Set<string>();
  for (const persona of personas) {
    if (persona === "admin") continue;
    for (const item of NAV_BY_PERSONA[persona]) {
      if (item.need && teamRole && !hasRole(teamRole, item.need)) continue;
      const key = `${item.href}|${item.label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  if (personas.includes("admin")) {
    for (const item of ADMIN_NAV) {
      const key = `${item.href}|${item.label}`;
      if (!seen.has(key)) items.push(item);
    }
  }
  return items;
}

export function groupNav(items: NavItem[]) {
  const order: string[] = [];
  const map = new Map<string, NavItem[]>();
  for (const item of items) {
    if (!map.has(item.group)) {
      map.set(item.group, []);
      order.push(item.group);
    }
    map.get(item.group)!.push(item);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}

/** Quick links on the dashboard (everything except Overview). */
export function dashboardLinks(personas: Persona[], teamRole: TeamRole | null = null) {
  return navForPersonas(personas, teamRole).filter(
    (i) => i.href !== "/dashboard" && i.href !== "/admin" && i.href !== "/support",
  );
}

export function displayNameFromProfile(input: {
  preferred_name?: string | null;
  first_name?: string | null;
  full_name?: string | null;
  email?: string | null;
}) {
  return (
    input.preferred_name ||
    input.first_name ||
    input.full_name ||
    input.email?.split("@")[0] ||
    "Provider"
  );
}

export function usernameFromEmail(email?: string | null) {
  if (!email) return "provider";
  return email.split("@")[0]?.toLowerCase() || "provider";
}

export function initialsFromName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}
