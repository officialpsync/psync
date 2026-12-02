"use client"

import { useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useRole, type Permissions } from "./useRole"
import { CallProvider } from "./CallManager"

// Longest prefix wins, so a more specific path (e.g. /dashboard/diet/recipes)
// can require a different permission than its parent (/dashboard/diet).
const ROUTE_PERMISSIONS: { prefix: string; permission: keyof Permissions }[] = ([
  { prefix: "/dashboard/diet/recipes", permission: "recipes" as const },
  { prefix: "/dashboard/diet", permission: "diet" as const },
  { prefix: "/dashboard/members", permission: "members" as const },
  { prefix: "/dashboard/renewals", permission: "members" as const },
  { prefix: "/dashboard/pending-balance", permission: "members" as const },
  { prefix: "/dashboard/attendance", permission: "attendance" as const },
  { prefix: "/dashboard/classes", permission: "classes" as const },
  { prefix: "/dashboard/workouts", permission: "workouts" as const },
  { prefix: "/dashboard/leads", permission: "leads" as const },
  { prefix: "/dashboard/marketing", permission: "leads" as const },
  { prefix: "/dashboard/payments", permission: "payments" as const },
  { prefix: "/dashboard/finance", permission: "reports" as const },
  { prefix: "/dashboard/membership-plans", permission: "membership_plans" as const },
  { prefix: "/dashboard/reports", permission: "reports" as const },
  { prefix: "/dashboard/settings", permission: "settings" as const },
] as { prefix: string; permission: keyof Permissions }[]).sort((a, b) => b.prefix.length - a.prefix.length)

// Routes with no entry in Permissions — gated by role instead of a toggle.
const OWNER_MANAGER_ONLY_PREFIXES = ["/dashboard/staff"]

export function RouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const roleData = useRole()

  useEffect(() => {
    if (roleData.loading) return

    if (!roleData.authenticated) {
      const search = typeof window !== "undefined" ? window.location.search : ""
      const next = pathname && pathname !== "/dashboard" ? `${pathname}${search}` : ""
      router.replace(next ? `/login?next=${encodeURIComponent(next)}` : "/login")
      return
    }

    const isManager = roleData.staff_role === "owner" || roleData.staff_role === "manager"

    if (OWNER_MANAGER_ONLY_PREFIXES.some((p) => pathname.startsWith(p))) {
      if (!isManager) router.replace("/dashboard")
      return
    }

    const match = ROUTE_PERMISSIONS.find((r) => pathname.startsWith(r.prefix))
    if (match && !roleData.permissions[match.permission]) {
      router.replace("/dashboard")
    }
  }, [pathname, roleData.loading, roleData.authenticated, roleData.staff_role, roleData.permissions, router])

  // Render nothing while auth/role resolves or when unauthenticated to prevent flashing protected UI.
  if (roleData.loading || !roleData.authenticated) return null

  return <CallProvider>{children}</CallProvider>
}
