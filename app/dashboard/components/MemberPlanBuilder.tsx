"use client"

import dynamic from "next/dynamic"
import Link from "next/link"
import { useEffect, useState } from "react"
import type { Member } from "../workouts/components/PlanBuilder"
import { supabase } from "../workouts/components/shared"
import { memberPlansHref, type PlanArea } from "./planRoutes"
import { readAllPages } from "./planHistoryData"

const loading = () => <p role="status">Loading plan builder…</p>
const WorkoutBuilder = dynamic(() => import("../workouts/components/PlanBuilder").then(m => m.PlanBuilder), { loading })
const DietBuilder = dynamic(() => import("../diet/components/DietPlanBuilder").then(m => m.DietPlanBuilder), { loading })

export function MemberPlanBuilder({ area, orgId, memberId }: { area: PlanArea; orgId: string; memberId: string }) {
  const [member, setMember] = useState<(Member & { meal_frequency: number | null }) | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    async function load() {
      const { data, error } = await supabase.from("members")
        .select("id, org_id, full_name, phone, email, photo_url, weight_kg, height_cm, sex, primary_goal, diet_type, job_activity, exercise_days_per_week, medical_conditions, notes, meal_frequency")
        .eq("org_id", orgId).eq("id", memberId).eq("status", "active").single()
      if (error || !data) throw new Error("Member unavailable")
      if (current) setMember(data)
    }
    load().catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [memberId, orgId, attempt])

  if (failed) return <div role="alert"><p>Couldn’t load the member’s profile for this plan.</p>
    <button className="ps-btn ps-btn--secondary" onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>Retry</button>
  </div>
  if (!member) return loading()
  const profile = [
    member.weight_kg && `${member.weight_kg} kg`,
    member.height_cm && `${member.height_cm} cm`,
    member.primary_goal?.replaceAll("_", " "),
    area === "diet" ? member.diet_type?.replaceAll("_", " ") : member.sex,
  ].filter(Boolean).join(" · ")
  return <>
    <h2 className="db-section-title">{member.full_name}</h2>
    {profile && <p className="member-plans-profile-details">{profile}</p>}
    {!!member.medical_conditions?.length && <p className="member-plans-profile-details">
      <strong>Medical conditions</strong> · {member.medical_conditions.join(", ")}
    </p>}
    {area === "workouts" ? <WorkoutBuilder member={member} /> : <DietBuilder member={member} />}
  </>
}

export function FindPlanMember({ area, orgId, ai }: { area: PlanArea; orgId: string; ai: boolean }) {
  const [query, setQuery] = useState("")
  const [members, setMembers] = useState<{ id: string; full_name: string; phone: string | null }[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    readAllPages((from, to) => supabase.from("members").select("id, full_name, phone")
      .eq("org_id", orgId).eq("status", "active").order("full_name").order("id").range(from, to))
      .then(rows => { if (current) setMembers(rows) })
      .catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [orgId, attempt])

  const term = query.trim().toLowerCase()
  const digits = /^[+\d\s().-]+$/.test(term) ? term.replace(/\D/g, "") : ""
  const matches = term ? members?.filter(m => m.full_name.toLowerCase().includes(term)
    || (digits && m.phone?.replace(/\D/g, "").includes(digits))) : []
  return <section className="db-card db-pad">
    <h2 className="db-section-title">Create {area === "workouts" ? "workout" : "diet"} plan</h2>
    <label className="ps-field"><span className="ps-label">Find the member for this plan</span>
      <input type="search" className="ps-input" placeholder="Search by name or phone" value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    {failed ? <div role="alert"><p>Couldn’t load members.</p>
      <button className="ps-btn ps-btn--secondary" onClick={() => { setFailed(false); setAttempt(n => n + 1) }}>Retry</button>
    </div> : !members ? <p role="status">Loading members…</p> : members.length === 0 ? <p>No active members.</p>
      : term && !matches?.length ? <p role="status">No matching members.</p>
      : !!matches?.length && <ul className="member-plans-matches">
        {matches.map(m => <li key={m.id}><Link className="db-link" href={memberPlansHref(area, m.id, true, ai)}>
          {m.full_name}{m.phone && <small>{m.phone}</small>}
        </Link></li>)}
      </ul>}
  </section>
}
