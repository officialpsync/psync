import { redirect } from "next/navigation"
import { Suspense } from "react"
import { PlanBuilder } from "../components/PlanBuilder"
import { memberPlansHref } from "../../components/planRoutes"

export default async function NewWorkoutPlanPage({ searchParams }: {
  searchParams: Promise<{ member_id?: string; ai?: string }>
}) {
  const { member_id, ai } = await searchParams
  if (member_id) redirect(memberPlansHref("workouts", member_id, true, ai === "1"))
  return (
    <Suspense fallback={<div className="ps-page db wk pb" style={{ padding: 24 }}>Loading builder…</div>}>
      <PlanBuilder />
    </Suspense>
  )
}
