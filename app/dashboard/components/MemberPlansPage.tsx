"use client"

import { useEffect, useState } from "react"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { Plus, Sparkles } from "lucide-react"
import { loadOrgContext } from "../workouts/components/shared"
import { WorkoutStyles } from "../workouts/components/WorkoutTheme"
import { DietStyles } from "../diet/components/DietTheme"
import { DesignStyles } from "./DesignSystem"
import { MemberPlanBuilder, FindPlanMember } from "./MemberPlanBuilder"
import { PlanLists } from "./PlanLists"
import { planTitles } from "./planHistoryData"
import { memberPlansHref, type PlanArea } from "./planRoutes"
import "./member-plans.css"

export function MemberPlansPage({ area }: { area: PlanArea }) {
  const params = useSearchParams()
  const creating = params.get("create") === "1"
  const memberId = params.get("member_id")
  const [orgId, setOrgId] = useState("")
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const workout = area === "workouts"

  useEffect(() => {
    let current = true
    loadOrgContext().then(ctx => {
      if (!ctx) throw new Error("Missing gym")
      if (current) setOrgId(ctx.orgId)
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [attempt])

  return <div className={`ps-page db ${workout ? "wk" : "dt"}`}>
    <DesignStyles />
    {workout ? <WorkoutStyles /> : <DietStyles />}
    <header className="db-header">
      <h1 className="db-title">{planTitles[area]}</h1>
      <div className="db-header-actions">
        {creating ? <Link className="ps-btn ps-btn--secondary" href={`/dashboard/${area}`}>View all plans</Link>
          : <>
            {workout && <Link className="ps-btn ps-btn--secondary" href={memberPlansHref(area, null, true, true)}><Sparkles size={15} />Generate with AI</Link>}
            <Link className="ps-btn ps-btn--primary" href={memberPlansHref(area, null, true)}><Plus size={16} />Create plan</Link>
          </>}
      </div>
    </header>
    {failed ? <div role="alert"><p>Couldn’t load your gym.</p>
      <button className="ps-btn ps-btn--secondary" onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>Retry</button>
    </div> : !orgId ? <p role="status">Loading plans…</p>
      : !creating ? <PlanLists area={area} orgId={orgId} />
      : memberId ? <MemberPlanBuilder key={memberId} area={area} orgId={orgId} memberId={memberId} />
      : <FindPlanMember area={area} orgId={orgId} ai={params.get("ai") === "1"} />}
  </div>
}
