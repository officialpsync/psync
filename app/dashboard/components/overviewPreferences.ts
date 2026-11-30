import { BarChart2, BookOpen, CalendarDays, ClipboardCheck, Clock, Dumbbell, Gauge, PhoneCall, Receipt, IndianRupee as RupeeIcon, Salad, Settings, Target, Ticket, TrendingUp, UserCheck, UserPlus, UserPlus2, Users, Wallet } from "lucide-react";
import type { Permissions, RoleData } from "./useRole";

export type Perms = Partial<Permissions> | null | undefined;
type Tone = "blue" | "green" | "purple" | "amber";

export type MetricId =
  | "revenue_today" | "payments_today" | "checkins_today" | "turnout_today" | "new_members_today"
  | "new_leads_today" | "followups_today" | "expiring_today" | "classes_today"
  | "revenue_mtd" | "avg_ticket_mtd" | "new_members_mtd" | "active_members" | "checkins_mtd"
  | "leads_mtd" | "conversions_mtd" | "renewals_7d";

export type MetricDef = {
  id: MetricId; scope: "today" | "mtd"; label: string; tone: Tone; href: string; icon: React.ElementType;
  allowed: (p: Perms) => boolean;
};

export const METRICS: MetricDef[] = [
  { id: "revenue_today", scope: "today", label: "Collected", tone: "blue", icon: RupeeIcon, href: "/dashboard/payments", allowed: (p) => !!(p?.payments || p?.reports) },
  { id: "payments_today", scope: "today", label: "Payments", tone: "blue", icon: Receipt, href: "/dashboard/payments", allowed: (p) => !!p?.payments },
  { id: "checkins_today", scope: "today", label: "Check-ins", tone: "green", icon: UserCheck, href: "/dashboard/attendance", allowed: (p) => !!p?.attendance },
  { id: "turnout_today", scope: "today", label: "Turnout", tone: "green", icon: Gauge, href: "/dashboard/attendance", allowed: (p) => !!p?.attendance },
  { id: "new_members_today", scope: "today", label: "New members", tone: "purple", icon: UserPlus, href: "/dashboard/members", allowed: (p) => !!p?.members },
  { id: "new_leads_today", scope: "today", label: "New leads", tone: "purple", icon: UserPlus2, href: "/dashboard/leads", allowed: (p) => !!p?.leads },
  { id: "followups_today", scope: "today", label: "Follow-ups due", tone: "amber", icon: PhoneCall, href: "/dashboard/leads", allowed: (p) => !!p?.leads },
  { id: "expiring_today", scope: "today", label: "Expiring today", tone: "amber", icon: Clock, href: "/dashboard/members?filter=expiring", allowed: (p) => !!p?.membership_plans },
  { id: "classes_today", scope: "today", label: "Classes", tone: "blue", icon: CalendarDays, href: "/dashboard/classes", allowed: (p) => !!p?.classes },

  { id: "revenue_mtd", scope: "mtd", label: "Revenue", tone: "blue", icon: RupeeIcon, href: "/dashboard/reports", allowed: (p) => !!(p?.payments || p?.reports) },
  { id: "avg_ticket_mtd", scope: "mtd", label: "Avg payment", tone: "blue", icon: Receipt, href: "/dashboard/payments", allowed: (p) => !!(p?.payments || p?.reports) },
  { id: "new_members_mtd", scope: "mtd", label: "New members", tone: "purple", icon: UserPlus, href: "/dashboard/members", allowed: (p) => !!p?.members },
  { id: "active_members", scope: "mtd", label: "Active members", tone: "green", icon: Users, href: "/dashboard/members?filter=active", allowed: (p) => !!p?.members },
  { id: "checkins_mtd", scope: "mtd", label: "Check-ins", tone: "green", icon: UserCheck, href: "/dashboard/attendance", allowed: (p) => !!p?.attendance },
  { id: "leads_mtd", scope: "mtd", label: "Leads", tone: "purple", icon: Target, href: "/dashboard/leads", allowed: (p) => !!p?.leads },
  { id: "conversions_mtd", scope: "mtd", label: "Converted", tone: "purple", icon: ClipboardCheck, href: "/dashboard/leads", allowed: (p) => !!p?.leads },
  { id: "renewals_7d", scope: "mtd", label: "Renewals due", tone: "amber", icon: TrendingUp, href: "/dashboard/members?filter=expiring", allowed: (p) => !!p?.membership_plans },
];
export const METRIC = Object.fromEntries(METRICS.map((m) => [m.id, m])) as Record<MetricId, MetricDef>;

export type ActionId =
  | "add_member" | "record_payment" | "check_in" | "leads" | "new_diet" | "new_workout"
  | "classes" | "plans" | "recipes" | "reports" | "staff" | "settings";

type ActionDef = { id: ActionId; label: string; sub: string; href: string; icon: React.ElementType; tone: Tone; allowed: (p: Perms, mgr: boolean) => boolean };

export const ACTIONS: ActionDef[] = [
  { id: "add_member", label: "Add member", sub: "Register someone new", href: "/dashboard/members/new", icon: UserPlus, tone: "purple", allowed: (p) => !!p?.members },
  { id: "record_payment", label: "Record payment", sub: "Cash, UPI or card", href: "/dashboard/payments", icon: Wallet, tone: "blue", allowed: (p) => !!p?.payments },
  { id: "check_in", label: "Check in", sub: "Manual attendance", href: "/dashboard/attendance", icon: UserCheck, tone: "green", allowed: (p) => !!p?.attendance },
  { id: "leads", label: "Leads", sub: "Pipeline and follow-ups", href: "/dashboard/leads", icon: Target, tone: "purple", allowed: (p) => !!p?.leads },
  { id: "new_diet", label: "New diet plan", sub: "Generate or build", href: "/dashboard/diet/new", icon: Salad, tone: "purple", allowed: (p) => !!p?.diet },
  { id: "new_workout", label: "New workout", sub: "Build a program", href: "/dashboard/workouts/new", icon: Dumbbell, tone: "purple", allowed: (p) => !!p?.workouts },
  { id: "classes", label: "Class schedule", sub: "Book and manage", href: "/dashboard/classes", icon: CalendarDays, tone: "blue", allowed: (p) => !!p?.classes },
  { id: "plans", label: "Membership plans", sub: "Pricing and duration", href: "/dashboard/membership-plans", icon: Ticket, tone: "blue", allowed: (p) => !!p?.membership_plans },
  { id: "recipes", label: "Recipe library", sub: "Your gym recipes", href: "/dashboard/diet/recipes", icon: BookOpen, tone: "purple", allowed: (p) => !!p?.recipes },
  { id: "reports", label: "Reports", sub: "Revenue and retention", href: "/dashboard/reports", icon: BarChart2, tone: "blue", allowed: (p) => !!p?.reports },
  { id: "staff", label: "Staff", sub: "Roles and access", href: "/dashboard/staff", icon: Users, tone: "blue", allowed: (_p, mgr) => mgr },
  { id: "settings", label: "Settings", sub: "Gym and branches", href: "/dashboard/settings", icon: Settings, tone: "blue", allowed: (p, mgr) => mgr || !!p?.settings },
];
export const ACTION = Object.fromEntries(ACTIONS.map((a) => [a.id, a])) as Record<ActionId, ActionDef>;
export const MAX_ACTIONS = 8;

export type WidgetId =
  | "today" | "mtd" | "revenue" | "turnout" | "tasks" | "checkins" | "expiring" | "payments"
  | "classes" | "activity" | "actions" | "setup";
export type Span = 4 | 6 | 8 | 12;

const WIDGETS: { id: WidgetId; label: string; sub: string; sizes: Span[]; def: Span }[] = [
  { id: "today", label: "Today at a glance", sub: "Everything that happened today", sizes: [6, 12], def: 12 },
  { id: "mtd", label: "Month to date", sub: "This month vs the same days last month", sizes: [6, 12], def: 12 },
  { id: "revenue", label: "Revenue trend", sub: "Monthly collections", sizes: [6, 8, 12], def: 8 },
  { id: "turnout", label: "Today's turnout", sub: "Check-ins vs active members", sizes: [4, 6, 8, 12], def: 4 },
  { id: "tasks", label: "Gym Snapshot", sub: "Follow-ups and renewals due", sizes: [4, 6, 8, 12], def: 4 },
  { id: "checkins", label: "Weekly check-ins", sub: "Last 7 days", sizes: [4, 6, 8, 12], def: 4 },
  { id: "expiring", label: "Expiring soon", sub: "Renewals due this week", sizes: [4, 6, 8, 12], def: 4 },
  { id: "payments", label: "Recent payments", sub: "Latest transactions", sizes: [4, 6, 8, 12], def: 4 },
  { id: "actions", label: "Quick actions", sub: "Your shortcuts", sizes: [4, 6, 8, 12], def: 4 },
  { id: "classes", label: "Today's classes", sub: "Schedule for today", sizes: [4, 6, 8, 12], def: 4 },
  { id: "activity", label: "Live activity", sub: "Recent check-ins", sizes: [4, 6, 8, 12], def: 4 },
  { id: "setup", label: "Setup checklist", sub: "Shown until setup is complete", sizes: [6, 12], def: 12 },
];
export const WIDGET = Object.fromEntries(WIDGETS.map((w) => [w.id, w])) as Record<WidgetId, (typeof WIDGETS)[number]>;
export const SIZE_LABEL: Record<Span, string> = { 4: "S", 6: "M", 8: "L", 12: "Full" };
export const SIZE_HINT: Record<Span, string> = { 4: "One third", 6: "Half", 8: "Two thirds", 12: "Full width" };

/* ───────────────────────── Preferences ───────────────────────── */

export type Prefs = {
  order: WidgetId[];
  hidden: WidgetId[];
  sizes: Partial<Record<WidgetId, Span>>;
  todayMetrics: MetricId[];   // visible, in order
  mtdMetrics: MetricId[];
  actions: ActionId[];
  fullNumbers: boolean;
  revenueMonths: 6 | 12;
};

export const DEFAULT_PREFS: Prefs = {
  order: [
    "turnout",
    "tasks",
    "expiring",
    "revenue",
    "payments",
    "today",
    "mtd",
    "checkins",
    "classes",
    "activity",
    "actions",
    "setup",
  ],
  hidden: ["today", "mtd", "checkins", "classes", "activity", "actions", "setup"],
  sizes: { turnout: 4, tasks: 4, expiring: 4, revenue: 8, payments: 4 },
  todayMetrics: ["revenue_today", "checkins_today", "new_members_today", "new_leads_today", "followups_today", "expiring_today"],
  mtdMetrics: ["revenue_mtd", "new_members_mtd", "active_members", "checkins_mtd", "leads_mtd", "renewals_7d"],
  actions: ["add_member", "record_payment", "check_in", "leads"],
  fullNumbers: false,
  revenueMonths: 6,
};
export const STORAGE_KEY = "psync.dashboard.v3";

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const s = JSON.parse(raw) as Partial<Prefs>;
    const known = (ids: unknown, valid: Set<string>) => (Array.isArray(ids) ? ids.filter((x) => valid.has(x)) : null);
    const wIds = new Set<string>(WIDGETS.map((w) => w.id));
    const mIds = new Set<string>(METRICS.map((m) => m.id));
    const aIds = new Set<string>(ACTIONS.map((a) => a.id));
    const order = (known(s.order, wIds) as WidgetId[] | null) ?? [...DEFAULT_PREFS.order];
    // Widgets added in a later release get appended so nobody loses them.
    for (const w of WIDGETS) if (!order.includes(w.id)) order.push(w.id);
    return {
      order,
      hidden: (known(s.hidden, wIds) as WidgetId[] | null) ?? [...DEFAULT_PREFS.hidden],
      sizes: s.sizes ?? { ...DEFAULT_PREFS.sizes },
      todayMetrics: (known(s.todayMetrics, mIds) as MetricId[] | null) ?? DEFAULT_PREFS.todayMetrics,
      mtdMetrics: (known(s.mtdMetrics, mIds) as MetricId[] | null) ?? DEFAULT_PREFS.mtdMetrics,
      actions: ((known(s.actions, aIds) as ActionId[] | null) ?? DEFAULT_PREFS.actions).slice(0, MAX_ACTIONS),
      fullNumbers: !!s.fullNumbers,
      revenueMonths: s.revenueMonths === 12 ? 12 : 6,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const OVERVIEW_PREFS_EVENT = "psync:overview-preferences";

export function visibleWidgets(perm: Perms, isManager: boolean): Record<WidgetId, boolean> {
  return {
    today: METRICS.some((m) => m.scope === "today" && m.allowed(perm)),
    mtd: METRICS.some((m) => m.scope === "mtd" && m.allowed(perm)),
    revenue: !!perm?.reports,
    turnout: !!perm?.attendance,
    tasks: !!perm?.leads || !!perm?.membership_plans,
    checkins: !!perm?.attendance,
    expiring: !!perm?.membership_plans,
    payments: !!perm?.payments,
    classes: !!perm?.classes,
    activity: !!perm?.attendance,
    actions: ACTIONS.some((a) => a.allowed(perm, isManager)),
    setup: isManager,
  };
}

export function readHiddenWidgetCount(role: RoleData) {
  if (role.loading) return 0;
  const visible = visibleWidgets(role.permissions, role.staff_role === "owner" || role.staff_role === "manager");
  const hidden = loadPrefs().hidden;
  return WIDGETS.filter(w => visible[w.id] && hidden.includes(w.id)).length;
}
