"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { CalendarDays, ChevronRight, Dumbbell, Loader2, Pencil, Plus, Salad, Sparkles } from "lucide-react"
import { Avatar, BackLink, formatDate } from "./ui"
import { loadOrgContext, supabase } from "../workouts/components/shared"
import { planTables, planTitles, readHistory, type HistoryItem, type PlanArea } from "./planHistoryData"
import { DesignStyles } from "./DesignSystem"
import { WorkoutStyles } from "../workouts/components/WorkoutTheme"
import { DietStyles } from "../diet/components/DietTheme"
import "./member-plans.css"

type History = { name: string; orgId: string; canCreate: boolean; plans: HistoryItem[] }

export function MemberPlanHistory({ area, memberId }: { area: PlanArea; memberId: string }) {
  const [history, setHistory] = useState<History | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")
  const workout = area === "workouts"
  const base = `/dashboard/${area}`
  const create = `${base}/new?member_id=${encodeURIComponent(memberId)}`
  const Icon = workout ? Dumbbell : Salad

  useEffect(() => {
    let current = true
    async function load() {
      const ctx = await loadOrgContext()
      if (!ctx) throw new Error("Couldn’t load your gym.")
      const { data, error } = await supabase.from("members").select("full_name, status")
        .eq("org_id", ctx.orgId).eq("id", memberId).maybeSingle()
      if (error) throw error
      if (!data) throw new Error("Member unavailable.")
      const plans = await readHistory(area, ctx.orgId, memberId)
      if (current) setHistory({ name: data.full_name, orgId: ctx.orgId, canCreate: data.status === "active", plans })
    }
    load().catch(e => { if (current) setError(e instanceof Error ? e.message : "Couldn’t load this member’s plans.") })
    return () => { current = false }
  }, [area, memberId, attempt])

  async function changeStatus(plan: HistoryItem, status: string) {
    if (!history || saving) return
    setSaving(true)
    setNotice("")
    const table = planTables[area]
    const update = (value: string) => supabase.from(table).update({ status: value })
      .eq("org_id", history.orgId).eq("member_id", memberId)
    const previousStatus = workout ? "cancelled" : "superseded"
    let previous: string[] = []
    try {
      if (status === "active") {
        const { data, error } = await update(previousStatus).eq("status", "active").neq("id", plan.id).select("id")
        if (error) throw error
        previous = (data ?? []).map(row => row.id)
      }
      const { error } = await update(status).eq("id", plan.id).eq("status", plan.status).select("id").single()
      if (error) {
        if (previous.length) await update("active").in("id", previous).eq("status", previousStatus)
        throw error
      }
      setNotice("Plan status updated.")
    } catch {
      setNotice("Couldn’t update the plan status. Please try again.")
    } finally {
      setSaving(false)
      setHistory(null)
      setAttempt(n => n + 1)
    }
  }

  const theme = workout ? "wk" : "dt"

  return (
    <div className={`ps-page db ${theme}`}>
      <DesignStyles />
      {workout ? <WorkoutStyles /> : <DietStyles />}
      <nav className={`${theme}-crumbs`} aria-label="Member navigation">
        <BackLink href={base} label="Choose another member" />
      </nav>

      {error ? (
        <div className={`${theme}-empty`} role="alert">
          <strong>{error}</strong>
          <button type="button" className="ps-btn ps-btn--secondary" onClick={() => { setError(""); setAttempt(n => n + 1) }}>Retry</button>
        </div>
      ) : !history ? (
        <div className={`${theme}-empty`} role="status"><Loader2 size={22} className="ps-spin" />Loading plan history…</div>
      ) : (
        <>
          <header className="db-profile">
            <div className="db-profile-top">
              <div className="db-avatar-ring"><Avatar name={history.name} size={56} /></div>
              <div className="member-plans-member">
                <h1 className="db-profile-name">{history.name}</h1>
                <div className="db-profile-meta"><span><Icon size={15} />{planTitles[area]}</span></div>
              </div>
              {history.canCreate && (
                <div className="db-profile-actions member-plans-actions">
                  {workout && <Link href={create + "&ai=1"} className="db-glass-btn"><Sparkles size={15} />Generate with AI</Link>}
                  <Link href={create} className="db-glass-btn db-glass-btn--solid"><Plus size={16} />Create plan</Link>
                </div>
              )}
            </div>
          </header>

          <section aria-labelledby="plan-history-title">
            <h2 id="plan-history-title" className="db-section-title member-plans-heading">
              Plan history <span className="db-count">{history.plans.length}</span>
            </h2>
            {history.plans.length === 0 ? (
              <div className={`${theme}-empty`}>
                <span className={`${theme}-empty-icon`}><Icon size={22} /></span>
                <strong>No {workout ? "workout" : "diet"} plans yet</strong>
              </div>
            ) : (
              <ol className="member-plans-list">
                {history.plans.map(plan => {
                  const href = plan.detailId ? `${base}/${plan.detailId}` : null
                  return (
                    <li key={plan.id} className="db-card db-plan db-tone-blue member-plans-plan" data-active={plan.status === "active"}>
                      <div className="db-plan-head">
                        <span className="db-chip db-chip--lg"><Icon size={20} /></span>
                        <div className="member-plans-identity">
                          <h3 className="db-card-title">{plan.title}</h3>
                          <p className="db-card-sub">Created {formatDate(plan.created, { year: true })}</p>
                        </div>
                        <select className="member-plans-status" value={plan.status} aria-label={`Status of ${plan.title}`} disabled={saving}
                          onChange={e => changeStatus(plan, e.target.value)}>
                          {Array.from(new Set([plan.status, "active", ...(workout ? ["completed", "cancelled"] : ["archived"])])).map(status =>
                            <option key={status} value={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</option>)}
                        </select>
                      </div>
                      {plan.schedule && <p className="member-plans-schedule"><CalendarDays size={15} />{plan.schedule}</p>}
                      {plan.facts.length > 0 && (
                        <dl className="member-plans-facts">
                          {plan.facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                        </dl>
                      )}
                      {plan.notes && <p className="member-plans-notes">{plan.notes}</p>}
                      {href && (
                        <div className="member-plans-footer">
                          <Link className="ps-btn ps-btn--secondary ps-btn--sm" href={href}>
                            {workout ? "View exercises" : "View meals"}<ChevronRight size={15} />
                          </Link>
                          <Link className="db-link" href={href + "/edit"}><Pencil size={13} />Edit plan</Link>
                          {!workout && <Link className="db-link" href={href + "/build"}>Edit meals</Link>}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
        </>
      )}
      {notice && <p className="member-plans-notice" role="status">{notice}</p>}
    </div>
  )
}
