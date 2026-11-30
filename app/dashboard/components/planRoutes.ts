export type PlanArea = "workouts" | "diet"

export function memberPlansHref(area: PlanArea, memberId?: string | null, create = false, ai = false) {
  const params = new URLSearchParams()
  if (memberId && create) params.set("member_id", memberId)
  if (create) params.set("create", "1")
  if (ai && create && area === "workouts") params.set("ai", "1")
  return `/dashboard/${area}${params.size ? `?${params}` : ""}`
}

export function memberOriginQuery(memberId?: string | null) {
  return memberId ? `?from_member=${encodeURIComponent(memberId)}` : ""
}
