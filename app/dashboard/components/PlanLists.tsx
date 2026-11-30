"use client"

import { useEffect, useId, useState } from "react"
import Link from "next/link"
import { ChevronDown, Dumbbell, Loader2, Pencil, Salad, Search } from "lucide-react"
import { formatDate } from "./ui"
import { supabase } from "../workouts/components/shared"
import { planTables, readHistory, type HistoryItem } from "./planHistoryData"
import { memberOriginQuery, type PlanArea } from "./planRoutes"

const tabs = [
  { id: "prescribed", label: "Prescribed plans", empty: "No current prescriptions." },
  { id: "saved", label: "Saved plans", empty: "No drafts or previous prescriptions." },
] as const
type Tab = typeof tabs[number]["id"]

export function PlanLists({ area, orgId }: { area: PlanArea; orgId: string }) {
  const id = useId()
  const [activeTab, setActiveTab] = useState<Tab>("prescribed")
  const [query, setQuery] = useState("")
  const [plans, setPlans] = useState<HistoryItem[] | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")
  const workout = area === "workouts"
  const PlanIcon = workout ? Dumbbell : Salad
  const base = `/dashboard/${area}`

  useEffect(() => {
    let current = true
    readHistory(area, orgId)
      .then(rows => { if (current) setPlans(rows) })
      .catch(e => { if (current) setError(e instanceof Error ? e.message : "Couldn’t load plans.") })
    return () => { current = false }
  }, [area, orgId, attempt])

  async function changeStatus(plan: HistoryItem, status: string) {
    if (!plans || saving) return
    setSaving(true)
    setNotice("")
    const table = planTables[area]
    const update = (value: string) => supabase.from(table).update({ status: value })
      .eq("org_id", orgId).eq("member_id", plan.memberId)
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
      setPlans(null)
      setAttempt(n => n + 1)
    }
  }

  const term = query.trim().toLowerCase()
  const visible = plans?.filter(plan => !term || plan.memberName.toLowerCase().includes(term) || plan.title.toLowerCase().includes(term)) ?? []
  const theme = workout ? "wk" : "dt"

  const groups = {
    prescribed: visible.filter(plan => plan.status === "active"),
    saved: visible.filter(plan => plan.status !== "active"),
  }

  return (
    <>
      <div className="member-plans-toolbar">
        <div className="member-plans-tabs" role="tablist" aria-label="Plan status">
          {tabs.map((tab, index) => (
            <button key={tab.id} type="button" role="tab" id={`${id}-${tab.id}-tab`}
              aria-controls={`${id}-${tab.id}-panel`} aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => setActiveTab(tab.id)}
              onKeyDown={event => {
                let next: Tab
                switch (event.key) {
                  case "ArrowLeft":
                  case "ArrowRight": next = tabs[1 - index].id; break
                  case "Home": next = tabs[0].id; break
                  case "End": next = tabs[1].id; break
                  default: return
                }
                event.preventDefault()
                setActiveTab(next)
                document.getElementById(`${id}-${next}-tab`)?.focus()
              }}>
              {tab.label}{plans && <span className="db-count">{groups[tab.id].length}</span>}
            </button>
          ))}
        </div>
        <label className="member-plans-search">
          <Search size={16} aria-hidden />
          <input type="search" aria-label="Search plans by member or plan name" placeholder="Search by member or plan name"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      </div>
      {tabs.map(tab => (
        <section key={tab.id} role="tabpanel" id={`${id}-${tab.id}-panel`}
          aria-labelledby={`${id}-${tab.id}-tab`} hidden={activeTab !== tab.id} tabIndex={0}>
          {activeTab !== tab.id ? null : error ? (
            <div className={`${theme}-empty`} role="alert">
              <strong>{error}</strong>
              <button type="button" className="ps-btn ps-btn--secondary" onClick={() => { setError(""); setAttempt(n => n + 1) }}>Retry</button>
            </div>
          ) : !plans ? (
            <div className={`${theme}-empty`} role="status"><Loader2 size={22} className="ps-spin" />Loading plans…</div>
          ) : !groups[tab.id].length ? (
            <p className="db-card member-plans-empty">{term ? "No matching plans." : tab.empty}</p>
          ) : (
            <ol className="db-card member-plans-list">
              {groups[tab.id].map(plan => {
                const origin = memberOriginQuery(plan.memberId)
                const href = plan.detailId ? `${base}/${plan.detailId}` : null
                return (
                  <li key={plan.id}>
                    <details>
                      <summary className="member-plans-row">
                        <span className="member-plans-kind"><PlanIcon size={17} aria-hidden /></span>
                        <span className="member-plans-identity">
                          <strong>{workout ? plan.title : plan.memberName}</strong>
                          <span className="member-plans-owner">{workout ? plan.memberName : plan.title}</span>
                        </span>
                        <span className="member-plans-row-date">{plan.schedule || formatDate(plan.created, { year: true })}</span>
                        <span className="member-plans-status" data-active={plan.status === "active"}>{plan.status}</span>
                        <ChevronDown className="member-plans-chevron" size={16} aria-hidden />
                      </summary>
                      <div className="member-plans-details">
                        <div className="member-plans-detail-head">
                          <dl className="member-plans-dates">
                            <div><dt>Created</dt><dd>{formatDate(plan.created, { year: true })}</dd></div>
                            {plan.schedule && <div><dt>Schedule</dt><dd>{plan.schedule}</dd></div>}
                          </dl>
                          {href && <Link className="member-plans-edit" href={href + "/edit" + origin}
                            aria-label={`Edit ${workout ? "workout" : "diet"} plan for ${plan.memberName}`} title="Edit plan">
                            <Pencil size={16} aria-hidden />
                          </Link>}
                        </div>
                        {plan.facts.length > 0 && <dl className="member-plans-facts">
                          {plan.facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
                        </dl>}
                        {plan.notes && <div className="member-plans-notes"><strong>Notes</strong><p>{plan.notes}</p></div>}
                        <div className="member-plans-actions">
                          {href && <div className="member-plans-links">
                            <Link className="ps-btn ps-btn--secondary ps-btn--sm" href={href + origin}>{workout ? "View exercises" : "View meals"}</Link>
                            {!workout && <Link className="db-link" href={href + "/build" + origin}>Edit meals</Link>}
                          </div>}
                          <div className="member-plans-status-actions">
                            {(workout ? ["active", "completed", "cancelled"] : ["active", "archived"])
                            .filter(status => status !== plan.status).map(status =>
                              <button type="button" key={status} disabled={saving} className="ps-btn ps-btn--secondary ps-btn--sm"
                                onClick={() => changeStatus(plan, status)}>
                                {{ active: "Prescribe", completed: "Mark complete", cancelled: "Cancel prescription", archived: "Archive" }[status]}
                              </button>)}
                          </div>
                        </div>
                      </div>
                    </details>
                  </li>
                )
              })}
            </ol>
          )}
        </section>
      ))}
      {notice && <p className="member-plans-notice" role="status">{notice}</p>}
    </>
  )
}
