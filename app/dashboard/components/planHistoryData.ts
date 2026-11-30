import { supabase } from "@/lib/supabase"
import { DIFFICULTY_LABELS, GOAL_LABELS, type WorkoutGoal, type Difficulty } from "@/lib/workout/types"
import { formatDate } from "./ui"

import type { PlanArea } from "./planRoutes"
export const planTitles = { workouts: "Workout plans", diet: "Diet plans" }
export const planTables = { workouts: "member_workout_programs", diet: "member_diet_plans" } as const

export async function readAllPages<T>(query: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = []
  const size = 250
  while (true) {
    const { data, error } = await query(rows.length, rows.length + size - 1)
    if (error) throw error
    if (!data?.length) return rows
    rows.push(...data)
    if (data.length < size) return rows
  }
}

export interface HistoryItem {
  id: string
  memberId: string
  memberName: string
  detailId: string | null
  title: string
  status: string
  created: string
  schedule: string
  facts: { label: string; value: string }[]
  notes: string | null
}

const modes: Record<string, string> = { recipe: "Standard", protein_heavy: "Protein heavy", ingredient: "Simple foods" }

function fact(label: string, value: string | number | null | undefined, unit = "") {
  return value == null || value === "" ? [] : [{ label, value: String(value) + unit }]
}

function schedule(start: string | null, end: string | null, days: number | null) {
  if (!start) return ""
  const first = formatDate(start, { year: true })
  if (end) return first + " – " + formatDate(end, { year: true })
  const until = new Date(start + "T00:00:00")
  if (!days || Number.isNaN(until.getTime())) return first
  until.setDate(until.getDate() + days - 1)
  return first + " – " + formatDate(until.toISOString(), { year: true })
}

function memberName(member: { full_name: string } | { full_name: string }[] | null) {
  return (Array.isArray(member) ? member[0] : member)?.full_name || "Unknown member"
}

export async function readHistory(area: PlanArea, orgId: string): Promise<HistoryItem[]> {
  if (area === "diet") {
    const rows = await readAllPages((from, to) => supabase.from("member_diet_plans")
      .select("id, member_id, member:members(full_name), status, created_at, start_date, valid_from, plan_mode, plan_days, version_number, target_kcal, target_protein_g, target_carbs_g, target_fat_g, coach_notes")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }).order("id").range(from, to))
    return rows.map(p => ({
      id: p.id, memberId: p.member_id, memberName: memberName(p.member), detailId: p.id, status: p.status, created: p.created_at,
      title: [
        p.plan_days > 0 ? `${p.plan_days}-day diet plan` : "Diet plan",
        modes[p.plan_mode],
        p.target_kcal > 0 && `${p.target_kcal.toLocaleString("en-IN")} kcal/day`,
        p.version_number && `v${p.version_number}`,
      ].filter(Boolean).join(" · "),
      schedule: schedule(p.start_date ?? p.valid_from, null, p.plan_days),
      facts: [
        ...fact("Duration", p.plan_days, " days"),
        ...fact("Daily target", p.target_kcal, " kcal"),
        ...fact("Protein", p.target_protein_g, " g"),
        ...fact("Carbs", p.target_carbs_g, " g"),
        ...fact("Fat", p.target_fat_g, " g"),
      ],
      notes: p.coach_notes,
    }))
  }
  type Program = { id: string; name: string; goal: WorkoutGoal; difficulty: Difficulty; days_per_week: number; duration_weeks: number; notes: string | null }
  const rows = await readAllPages((from, to) => supabase.from("member_workout_programs")
    .select("id, member_id, member:members(full_name), status, created_at, valid_from, valid_until, notes, program:workout_programs(id, name, goal, difficulty, days_per_week, duration_weeks, notes)")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false }).order("id").range(from, to))
  return rows.map(row => {
    const p = row.program as unknown as Program | null
    return {
      id: row.id, memberId: row.member_id, memberName: memberName(row.member), detailId: p?.id ?? null, status: row.status, created: row.created_at, title: p?.name || "Workout plan",
      schedule: schedule(row.valid_from, row.valid_until, p ? p.duration_weeks * 7 : null),
      facts: p ? [
        ...fact("Goal", GOAL_LABELS[p.goal]),
        ...fact("Level", DIFFICULTY_LABELS[p.difficulty]),
        ...fact("Frequency", p.days_per_week, " days/week"),
        ...fact("Duration", p.duration_weeks, " weeks"),
      ] : [],
      notes: [p?.notes, row.notes].filter(Boolean).join("\n"),
    }
  })
}
