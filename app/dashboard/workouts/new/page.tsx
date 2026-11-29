"use client"
// app/dashboard/workouts/new/page.tsx
// The form lives in components/PlanBuilder.tsx (shared with the edit page).

import { Suspense } from "react"
import { PlanBuilder } from "../components/PlanBuilder"

export default function NewWorkoutPlanPage() {
  return (
    <Suspense fallback={<div className="ps-page db wk pb" style={{ padding: 24 }}>Loading builder…</div>}>
      <PlanBuilder />
    </Suspense>
  )
}
