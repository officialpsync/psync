"use client"
// app/dashboard/workouts/components/PlanBuilder.tsx
// The comprehensive workout plan builder with Member selection, Segments selection,
// AI plan generation with questionnaire, complete exercise controls, and direct member assignment.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ChevronLeft, Plus, ArrowUp, ArrowDown, Trash2, Loader2, Dumbbell, Check, Timer, Layers, Activity,
  Sparkles, Search, UserCheck, Users, Calendar, AlertCircle, X, ChevronRight, Wand2, ShieldAlert,
} from "lucide-react"
import { WorkoutStyles, GOAL_THEME, goalTheme, DifficultyBars, MUSCLE_COLOR } from "./WorkoutTheme"
import type { MuscleGroup } from "@/lib/workout/types"
import { DesignStyles } from "../../components/DesignSystem"
import {
  GOAL_LABELS, DIFFICULTY_LABELS, MUSCLE_GROUP_LABELS, EQUIPMENT_LABELS,
  type WorkoutExercise, type WorkoutGoal, type Difficulty,
} from "@/lib/workout/types"
import { useExerciseCategories } from "./categories"
import { ExercisePicker } from "./ExercisePicker"
import { ExerciseSheet } from "./ExerciseSheet"
import { ExerciseThumb, loadOrgContext, supabase, uid } from "./shared"
import { memberPlansHref } from "../../components/planRoutes"
import { Avatar } from "../../components/ui"

// ── Types ────────────────────────────────────────────────────────────────────

export interface Member {
  id: string
  org_id: string
  full_name: string
  phone?: string | null
  email?: string | null
  photo_url?: string | null
  weight_kg: number | null
  height_cm: number | null
  sex: string | null
  primary_goal: string | null
  diet_type: string | null
  job_activity: string | null
  exercise_days_per_week: number | null
  medical_conditions: string[] | null
  notes?: string | null
}

export interface ItemDraft {
  uid: string
  exercise: WorkoutExercise
  sets: number
  reps: string
  weight_kg: string
  duration_sec: string
  rest_sec: number
  notes: string
}

export interface DayDraft {
  day_number: number
  day_name: string
  focus: string
  items: ItemDraft[]
}

export interface PlanDraft {
  name: string
  goal: WorkoutGoal
  difficulty: Difficulty
  daysPerWeek: number
  durationWeeks: number
  isTemplate: boolean
  notes: string
  days: DayDraft[]
}

export type SplitType = "push_pull_legs" | "upper_lower" | "full_body" | "bro_split" | "cardio_core"
export type EquipmentType = "full_gym" | "dumbbells" | "bodyweight" | "machines"

const SPLIT_OPTIONS: { id: SplitType; label: string; desc: string; days: number }[] = [
  { id: "push_pull_legs", label: "Push / Pull / Legs", desc: "Chest/Shoulders/Tri, Back/Bi, Legs (3-6 days)", days: 3 },
  { id: "upper_lower", label: "Upper / Lower", desc: "Balanced 4-day split for hypertrophy & recovery", days: 4 },
  { id: "full_body", label: "Full Body", desc: "Total body stimulus each workout (2-3 days)", days: 3 },
  { id: "bro_split", label: "5-Day Bodypart", desc: "Dedicated days for Chest, Back, Arms, Delts, Legs", days: 5 },
  { id: "cardio_core", label: "Core & Conditioning", desc: "HIIT, stamina, functional movements & abs", days: 3 },
]

const EQUIPMENT_OPTIONS: { id: EquipmentType; label: string; desc: string }[] = [
  { id: "full_gym", label: "Commercial Gym", desc: "Barbells, dumbbells, cables, machines" },
  { id: "dumbbells", label: "Dumbbells & Bench", desc: "Freeweights and adjustable bench" },
  { id: "bodyweight", label: "Bodyweight / Home", desc: "Calisthenics, pull-up bar, floor mat" },
  { id: "machines", label: "Machines & Cables", desc: "Joint-friendly guided resistance" },
]

const DAY_NAMES: Record<number, string[]> = {
  2: ["Upper Body", "Lower Body"],
  3: ["Push Day", "Pull Day", "Leg Day"],
  4: ["Push Day", "Pull Day", "Leg Day", "Upper Body"],
  5: ["Push Day", "Pull Day", "Leg Day", "Upper Body", "Core & Cardio"],
  6: ["Push Day 1", "Pull Day 1", "Leg Day 1", "Push Day 2", "Pull Day 2", "Leg Day 2"],
}

function defaultDays(n: number): DayDraft[] {
  return Array.from({ length: n }, (_, i) => ({
    day_number: i + 1,
    day_name: DAY_NAMES[n]?.[i] ?? `Day ${i + 1}`,
    focus: "",
    items: [],
  }))
}

export function emptyPlan(): PlanDraft {
  return {
    name: "",
    goal: "general_fitness",
    difficulty: "beginner",
    daysPerWeek: 3,
    durationWeeks: 4,
    isTemplate: false,
    notes: "",
    days: defaultDays(3),
  }
}

export function isTimed(ex: Pick<WorkoutExercise, "muscle_group" | "movement_type">) {
  return ex.muscle_group === "cardio" || ex.movement_type === "cardio"
}

// ── Persistence ──────────────────────────────────────────────────────────────

async function persistPlan(
  draft: PlanDraft,
  orgId: string,
  userId: string,
  programId?: string,
  assignedMemberId?: string | null,
  assignStartDate?: string
): Promise<string> {
  const meta = {
    name: draft.name.trim(),
    goal: draft.goal,
    difficulty: draft.difficulty,
    days_per_week: draft.daysPerWeek,
    duration_weeks: draft.durationWeeks,
    is_template: draft.isTemplate,
    notes: draft.notes.trim() || null,
  }

  let id = programId
  if (id) {
    const { error } = await supabase
      .from("workout_programs")
      .update({ ...meta, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("org_id", orgId)
    if (error) throw error
    await supabase.from("workout_program_days").delete().eq("program_id", id)
  } else {
    const { data, error } = await supabase
      .from("workout_programs")
      .insert({ ...meta, org_id: orgId, created_by: userId })
      .select("id")
      .single()
    if (error || !data) throw error ?? new Error("Couldn't create the plan")
    id = data.id as string
  }

  for (const day of draft.days) {
    const { data: dayRow, error: dayErr } = await supabase
      .from("workout_program_days")
      .insert({
        program_id: id,
        day_number: day.day_number,
        day_name: day.day_name.trim() || `Day ${day.day_number}`,
        focus: day.focus.trim() || null,
      })
      .select("id")
      .single()
    if (dayErr || !dayRow) throw dayErr ?? new Error("Couldn't save a training day")
    if (!day.items.length) continue
    const { error: itemErr } = await supabase.from("workout_program_items").insert(
      day.items.map((it, idx) => ({
        day_id: dayRow.id,
        exercise_id: it.exercise.id,
        sort_order: idx,
        sets: it.sets,
        reps: it.reps || "10",
        weight_kg: it.weight_kg ? parseFloat(it.weight_kg) : null,
        duration_sec: isTimed(it.exercise) ? parseInt(it.duration_sec) || null : null,
        rest_sec: it.rest_sec,
        notes: it.notes.trim() || null,
      }))
    )
    if (itemErr) throw itemErr
  }

  // Member assignment if selected
  if (assignedMemberId) {
    try {
      await supabase
        .from("member_workout_programs")
        .update({ status: "cancelled" })
        .eq("member_id", assignedMemberId)
        .eq("status", "active")

      const validFrom = assignStartDate || new Date().toISOString().split("T")[0]
      await supabase.from("member_workout_programs").insert({
        org_id: orgId,
        member_id: assignedMemberId,
        program_id: id,
        assigned_by: userId,
        valid_from: validFrom,
        status: "active",
      })
    } catch (assignErr) {
      console.warn("Failed to assign plan to member:", assignErr)
    }
  }

  return id!
}

// ── Member Picker ────────────────────────────────────────────────────────────

function MemberPicker({
  members,
  selected,
  onSelect,
  loading,
  loadError,
}: {
  members: Member[]
  selected: Member | null
  onSelect: (m: Member | null) => void
  loading: boolean
  loadError: string
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    function onDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", onDown)
    return () => document.removeEventListener("pointerdown", onDown)
  }, [])

  const q = query.trim().toLowerCase()
  const matches = members.filter((m) => !q || m.full_name.toLowerCase().includes(q) || (m.phone ?? "").includes(q))

  if (selected) {
    const conditions = selected.medical_conditions ?? []
    return (
      <div className="db-picked-member" style={{ background: "var(--surface-2, #fafbfe)", border: "1.5px solid var(--wk-line)", borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "center", gap: 14 }}>
        <Avatar name={selected.full_name} src={selected.photo_url} size={44} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: 16, color: "var(--text-primary)" }}>{selected.full_name}</strong>
            <span className="ps-badge ps-badge--green" style={{ fontSize: 11, padding: "2px 8px" }}>Selected</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
            {[
              selected.weight_kg ? `${selected.weight_kg} kg` : null,
              selected.height_cm ? `${selected.height_cm} cm` : null,
              selected.primary_goal ? GOAL_LABELS[selected.primary_goal as WorkoutGoal] ?? selected.primary_goal : null,
              selected.sex ? selected.sex : null,
            ].filter(Boolean).join(" · ") || "No vital stats recorded"}
          </div>
          {conditions.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
              {conditions.slice(0, 3).map((c) => (
                <span key={c} style={{ fontSize: 11.5, background: "rgba(255, 149, 0, 0.15)", color: "#d97706", padding: "2px 8px", borderRadius: 6, fontWeight: 600 }}>
                  ⚠️ {c}
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className="ps-btn ps-btn--secondary ps-btn--sm"
          onClick={() => { onSelect(null); requestAnimationFrame(() => inputRef.current?.focus()) }}
        >
          Change
        </button>
      </div>
    )
  }

  return (
    <div
      ref={ref}
      className="ps-combo"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          inputRef.current?.focus()
          setOpen(false)
        }
      }}
    >
      <div className="ps-input-wrap">
        <span className="ps-input-icon"><Search size={16} /></span>
        <input
          ref={inputRef}
          className="ps-input ps-input--icon"
          aria-label="Search members by name or phone"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          placeholder={loading ? "Loading gym members…" : "Search by name or phone"}
          disabled={loading || !!loadError}
        />
      </div>

      {loadError && <p role="alert" className="pb-member-error">{loadError}</p>}
      {open && !loading && !loadError && (
        <div className="ps-combo-menu" style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 60, background: "var(--surface, #fff)", border: "1px solid var(--border-mid, #d5dae2)", borderRadius: 12, boxShadow: "0 10px 25px -8px rgba(0,0,0,0.18)", maxHeight: 320, overflowY: "auto" }}>
          {matches.length === 0 ? (
            <div style={{ padding: "14px 16px", color: "var(--text-tertiary)", fontSize: 13 }}>
              {members.length === 0 ? "No active members in gym." : `No members match "${query.trim()}".`}
            </div>
          ) : (
            matches.map((m) => (
              <button
                key={m.id}
                type="button"
                className="pb-member-option"
                onClick={() => { onSelect(m); setQuery(""); setOpen(false) }}
              >
                <Avatar name={m.full_name} src={m.photo_url} size={34} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 650, fontSize: 14, color: "var(--text-primary)" }}>{m.full_name}</div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    {[m.phone, m.weight_kg ? `${m.weight_kg}kg` : null, m.primary_goal ? GOAL_LABELS[m.primary_goal as WorkoutGoal] ?? m.primary_goal : null].filter(Boolean).join(" · ")}
                  </div>
                </div>
                {m.medical_conditions && m.medical_conditions.length > 0 && (
                  <span style={{ fontSize: 11, background: "rgba(255,149,0,0.12)", color: "#d97706", padding: "2px 7px", borderRadius: 6, fontWeight: 600 }}>
                    {m.medical_conditions.length} condition{m.medical_conditions.length > 1 ? "s" : ""}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

// ── AI Questionnaire Modal ───────────────────────────────────────────────────

function WorkoutQuestionnaireModal({
  open,
  onClose,
  member,
  initialGoal,
  initialDiff,
  initialDays,
  onPlanGenerated,
}: {
  open: boolean
  onClose: () => void
  member: Member | null
  initialGoal: WorkoutGoal
  initialDiff: Difficulty
  initialDays: number
  onPlanGenerated: (plan: PlanDraft) => void
}) {
  const [goal, setGoal] = useState<WorkoutGoal>(initialGoal)
  const [difficulty, setDifficulty] = useState<Difficulty>(initialDiff)
  const [daysPerWeek, setDaysPerWeek] = useState<number>(initialDays)
  const [durationWeeks, setDurationWeeks] = useState<number>(4)
  const [splitType, setSplitType] = useState<SplitType>("push_pull_legs")
  const [equipment, setEquipment] = useState<EquipmentType>("full_gym")
  const [sessionDuration, setSessionDuration] = useState<number>(60)
  const [focusMuscles, setFocusMuscles] = useState<string[]>([])
  const [restrictions, setRestrictions] = useState<string[]>([])
  const [coachNotes, setCoachNotes] = useState<string>("")
  const [loading, setLoading] = useState(false)
  const [stepText, setStepText] = useState("")
  const [error, setError] = useState("")

  // Pre-fill from member profile
  useEffect(() => {
    if (member) {
      if (member.primary_goal && VALID_GOALS_LIST.includes(member.primary_goal as WorkoutGoal)) {
        setGoal(member.primary_goal as WorkoutGoal)
      }
      if (member.exercise_days_per_week && member.exercise_days_per_week >= 2 && member.exercise_days_per_week <= 6) {
        setDaysPerWeek(member.exercise_days_per_week)
      }
      if (member.medical_conditions && member.medical_conditions.length > 0) {
        const mapped = member.medical_conditions.map((c) => c.toLowerCase())
        setRestrictions(mapped)
      }
    }
  }, [member])

  if (!open) return null

  const toggleMuscle = (m: string) => {
    setFocusMuscles((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]))
  }

  const toggleRestriction = (r: string) => {
    setRestrictions((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r]))
  }

  async function handleGenerate() {
    setLoading(true)
    setError("")
    setStepText("Reading member questionnaire & profile...")

    const timer1 = setTimeout(() => setStepText("Analyzing optimal workout split & training volume..."), 1200)
    const timer2 = setTimeout(() => setStepText("Selecting matching exercises from gym catalog..."), 2600)
    const timer3 = setTimeout(() => setStepText("Balancing sets, reps, rest & coaching cues..."), 4500)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch("/api/ai/workout-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          member_id: member?.id ?? null,
          goal,
          difficulty,
          days_per_week: daysPerWeek,
          duration_weeks: durationWeeks,
          split_type: splitType,
          equipment,
          session_duration_mins: sessionDuration,
          focus_muscles: focusMuscles,
          injuries_or_restrictions: restrictions,
          coach_notes: coachNotes,
        }),
      })

      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to generate workout plan")
      }

      const rawPlan = data.plan
      const mappedDays: DayDraft[] = (rawPlan.days || []).map((d: any, dIdx: number) => ({
        day_number: dIdx + 1,
        day_name: d.day_name || `Day ${dIdx + 1}`,
        focus: d.focus || "",
        items: (d.items || []).filter((it: any) => it.exercise).map((it: any) => ({
          uid: uid(),
          exercise: it.exercise,
          sets: it.sets || 3,
          reps: it.reps || "10",
          weight_kg: it.weight_kg ? String(it.weight_kg) : "",
          duration_sec: it.duration_sec ? String(it.duration_sec) : "60",
          rest_sec: it.rest_sec || 60,
          notes: it.notes || "",
        })),
      }))

      const newDraft: PlanDraft = {
        name: rawPlan.plan_name || `${member?.full_name ? `${member.full_name}'s ` : ""}${daysPerWeek}-Day Plan`,
        goal: rawPlan.goal || goal,
        difficulty: rawPlan.difficulty || difficulty,
        daysPerWeek: rawPlan.days_per_week || daysPerWeek,
        durationWeeks: rawPlan.duration_weeks || durationWeeks,
        isTemplate: false,
        notes: rawPlan.notes || "",
        days: mappedDays,
      }

      onPlanGenerated(newDraft)
      onClose()
    } catch (e: any) {
      setError(e.message || "Something went wrong generating the plan. Please try again.")
    } finally {
      clearTimeout(timer1)
      clearTimeout(timer2)
      clearTimeout(timer3)
      setLoading(false)
    }
  }

  const MUSCLES_LIST = ["Chest", "Back", "Shoulders", "Arms", "Legs", "Glutes", "Core"]
  const RESTRICTIONS_LIST = [
    { id: "lower_back_safe", label: "Lower Back Safe", desc: "Avoid heavy axial load / spinal compression" },
    { id: "knee_friendly", label: "Knee Friendly", desc: "Avoid deep aggressive knee flexion" },
    { id: "shoulder_friendly", label: "Shoulder Friendly", desc: "Avoid awkward overhead/behind-neck presses" },
    { id: "wrist_friendly", label: "Wrist Friendly", desc: "Prefer neutral grip and machines" },
  ]

  return (
    <div className="ps-sheet-root" data-open="true" onClick={onClose}>
      <div className="ps-sheet-backdrop" />
      <div
        className="ps-sheet"
        style={{ "--sheet-w": "680px", maxWidth: "94vw" } as React.CSSProperties}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal
        aria-label="Generate AI Workout Plan"
      >
        <div className="ps-sheet-header">
          <div className="ps-sheet-titlebar">
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ display: "inline-flex", padding: "4px 8px", borderRadius: 8, background: "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", fontSize: 12, fontWeight: 700 }}>
                  <Sparkles size={13} style={{ marginRight: 4 }} /> AI Planner
                </span>
                <span className="ps-sheet-title">Fitness Questionnaire</span>
              </div>
              <p className="ps-sheet-desc" style={{ marginTop: 4 }}>
                {member
                  ? `Personalizing routine for ${member.full_name} using clinical & gym parameters`
                  : "Answer key questionnaire items to build an evidence-based training split"}
              </p>
            </div>
            <button type="button" className="ps-btn ps-btn--ghost ps-btn--sm" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="ps-sheet-body" style={{ display: "flex", flexDirection: "column", gap: 20, padding: "20px 24px" }}>
          {error && (
            <div style={{ padding: "12px 14px", borderRadius: 10, background: "var(--red-fill, rgba(239, 68, 68, 0.12))", color: "var(--red, #ef4444)", border: "1px solid var(--red-dim, rgba(239, 68, 68, 0.25))", fontSize: 13, fontWeight: 600 }}>
              {error}
            </div>
          )}

          {/* Member Card Preview */}
          {member && (
            <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: 12, background: "var(--surface-2, #f4f6fa)", border: "1px solid var(--wk-line)" }}>
              <Avatar name={member.full_name} src={member.photo_url} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ fontSize: 15 }}>{member.full_name}</strong>
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  {[member.weight_kg ? `${member.weight_kg} kg` : null, member.sex ? member.sex : null, member.primary_goal ? `Goal: ${member.primary_goal}` : null].filter(Boolean).join(" · ")}
                </div>
              </div>
              <span style={{ fontSize: 11, background: "var(--purple-fill, rgba(124, 58, 237, 0.12))", color: "var(--purple, #7c3aed)", padding: "3px 8px", borderRadius: 6, fontWeight: 700 }}>
                Auto-syncing Profile
              </span>
            </div>
          )}

          {/* Q1: Goal */}
          <div>
            <label className="ps-label" htmlFor="q-goal" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              1. What is the primary fitness goal?
            </label>
            <select
              id="q-goal"
              className="ps-input"
              value={goal}
              onChange={(e) => setGoal(e.target.value as WorkoutGoal)}
            >
              {VALID_GOALS_LIST.map((g) => (
                <option key={g} value={g}>{GOAL_LABELS[g]}</option>
              ))}
            </select>
          </div>

          {/* Q2: Level */}
          <div>
            <label className="ps-label" htmlFor="q-level" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              2. Member experience & fitness level
            </label>
            <select
              id="q-level"
              className="ps-input"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as Difficulty)}
            >
              {(["beginner", "intermediate", "advanced"] as Difficulty[]).map((d) => (
                <option key={d} value={d}>{DIFFICULTY_LABELS[d]}</option>
              ))}
            </select>
          </div>

          {/* Q3: Schedule & Session Duration */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
            <div>
              <label className="ps-label" htmlFor="q-days" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                3. Training days per week
              </label>
              <select
                id="q-days"
                className="ps-input"
                value={String(daysPerWeek)}
                onChange={(e) => setDaysPerWeek(Number(e.target.value))}
              >
                {[2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>{n} days / week</option>
                ))}
              </select>
            </div>
            <div>
              <label className="ps-label" htmlFor="q-duration" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Session target length
              </label>
              <select
                id="q-duration"
                className="ps-input"
                value={sessionDuration}
                onChange={(e) => setSessionDuration(Number(e.target.value))}
              >
                <option value={30}>30 mins (Quick / Express)</option>
                <option value={45}>45 mins (Balanced)</option>
                <option value={60}>60 mins (Standard Gym Session)</option>
                <option value={75}>75 mins (High Volume)</option>
                <option value={90}>90 mins (Strength & Power)</option>
              </select>
            </div>
          </div>

          {/* Q4: Split Type */}
          <div>
            <label className="ps-label" htmlFor="q-split" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              4. Preferred workout split segment
            </label>
            <select
              id="q-split"
              className="ps-input"
              value={splitType}
              onChange={(e) => setSplitType(e.target.value as SplitType)}
            >
              {SPLIT_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>{s.label} — {s.desc}</option>
              ))}
            </select>
          </div>

          {/* Q5: Equipment */}
          <div>
            <label className="ps-label" htmlFor="q-equipment" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              5. Available equipment
            </label>
            <select
              id="q-equipment"
              className="ps-input"
              value={equipment}
              onChange={(e) => setEquipment(e.target.value as EquipmentType)}
            >
              {EQUIPMENT_OPTIONS.map((eq) => (
                <option key={eq.id} value={eq.id}>{eq.label} ({eq.desc})</option>
              ))}
            </select>
          </div>

          {/* Q6: Focus Muscles */}
          <div>
            <label className="ps-label" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              6. Priority muscle groups <span style={{ fontWeight: 400, color: "var(--text-tertiary)" }}>(optional)</span>
            </label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {MUSCLES_LIST.map((m) => {
                const active = focusMuscles.includes(m.toLowerCase())
                return (
                  <button
                    key={m}
                    type="button"
                    style={{
                      padding: "6px 12px",
                      borderRadius: 16,
                      border: active ? "1.5px solid var(--purple, #7c3aed)" : "1px solid var(--wk-line)",
                      background: active ? "var(--purple, #7c3aed)" : "var(--surface, #fff)",
                      color: active ? "var(--accent-fg, #fff)" : "var(--text-secondary)",
                      fontWeight: 650,
                      fontSize: 12.5,
                      cursor: "pointer",
                    }}
                    onClick={() => toggleMuscle(m.toLowerCase())}
                  >
                    {m}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Q7: Health & Injuries */}
          <div>
            <label className="ps-label" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              7. Health & injury movement precautions
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {RESTRICTIONS_LIST.map((r) => {
                const active = restrictions.includes(r.id)
                return (
                  <button
                    key={r.id}
                    type="button"
                    style={{
                      padding: "8px 12px",
                      borderRadius: 9,
                      border: active ? "1.5px solid var(--amber, #d97706)" : "1px solid var(--wk-line)",
                      background: active ? "var(--amber-fill, rgba(217, 119, 6, 0.1))" : "var(--surface, #fff)",
                      color: active ? "var(--amber, #d97706)" : "var(--text-secondary)",
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                    onClick={() => toggleRestriction(r.id)}
                  >
                    <div style={{ fontWeight: 700 }}>{active ? "✓ " : ""}{r.label}</div>
                    <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>{r.desc}</div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Q8: Coach Notes */}
          <div>
            <label className="ps-label" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
              8. Trainer coaching instructions <span style={{ fontWeight: 400, color: "var(--text-tertiary)" }}>(optional)</span>
            </label>
            <textarea
              className="ps-input"
              rows={2}
              value={coachNotes}
              onChange={(e) => setCoachNotes(e.target.value)}
              placeholder="e.g. Include shoulder mobility drills, keep rest under 60 seconds on arm day..."
            />
          </div>
        </div>

        <div className="ps-sheet-footer" style={{ padding: "16px 24px", background: "var(--surface-2, #fafbfe)", borderTop: "1px solid var(--wk-line)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            {loading && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--purple, #7c3aed)", fontWeight: 650 }}>
                <Loader2 size={16} className="ps-spin" /> {stepText}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="ps-btn ps-btn--secondary" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button
              type="button"
              className="ps-btn ps-btn--primary"
              style={{ background: "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", border: "none", minWidth: 160 }}
              onClick={handleGenerate}
              disabled={loading}
            >
              {loading ? <><Loader2 size={16} className="ps-spin" /> Generating…</> : <><Sparkles size={16} /> Generate Plan</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

const VALID_GOALS_LIST: WorkoutGoal[] = ["fat_loss", "muscle_gain", "strength", "endurance", "general_fitness"]

// ── Exercise row in builder ──────────────────────────────────────────────────

function ExerciseRow({
  item,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  item: ItemDraft
  index: number
  count: number
  onChange: (patch: Partial<ItemDraft>) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const [noteOpen, setNoteOpen] = useState(!!item.notes)
  const ex = item.exercise
  const timed = isTimed(ex)

  return (
    <div className="db-exrow">
      <div className="db-exrow-top">
        <span className="db-exrow-num">{index + 1}</span>
        <ExerciseThumb ex={ex} />
        <div className="db-row-text">
          <div className="db-row-title">{ex.name}</div>
          <div className="db-row-sub">
            {MUSCLE_GROUP_LABELS[ex.muscle_group] ?? ex.muscle_group} · {EQUIPMENT_LABELS[ex.equipment] ?? ex.equipment}
          </div>
        </div>
        <div className="db-exrow-tools">
          <button type="button" className="db-icon-btn" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp size={15} />
          </button>
          <button type="button" className="db-icon-btn" aria-label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown size={15} />
          </button>
          <button type="button" className="db-icon-btn" aria-label={`Remove ${ex.name}`} onClick={onRemove}>
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      <div className="db-exrow-fields">
        <div className="db-mini">
          <label htmlFor={`sets-${item.uid}`}>Sets</label>
          <input
            id={`sets-${item.uid}`}
            inputMode="numeric"
            value={item.sets}
            onChange={(e) => onChange({ sets: Math.max(1, Math.min(20, parseInt(e.target.value) || 1)) })}
          />
        </div>
        {timed ? (
          <div className="db-mini">
            <label htmlFor={`time-${item.uid}`}>Seconds</label>
            <input
              id={`time-${item.uid}`}
              inputMode="numeric"
              value={item.duration_sec}
              placeholder="60"
              onChange={(e) => onChange({ duration_sec: e.target.value.replace(/\D/g, "") })}
            />
          </div>
        ) : (
          <div className="db-mini">
            <label htmlFor={`reps-${item.uid}`}>Reps</label>
            <input
              id={`reps-${item.uid}`}
              value={item.reps}
              placeholder="10"
              maxLength={12}
              onChange={(e) => onChange({ reps: e.target.value })}
            />
          </div>
        )}
        <div className="db-mini">
          <label htmlFor={`kg-${item.uid}`}>Kg</label>
          <input
            id={`kg-${item.uid}`}
            inputMode="decimal"
            value={item.weight_kg}
            placeholder={ex.equipment === "bodyweight" ? "BW" : "—"}
            disabled={timed}
            onChange={(e) => onChange({ weight_kg: e.target.value.replace(/[^\d.]/g, "") })}
          />
        </div>
        <div className="db-mini">
          <label htmlFor={`rest-${item.uid}`}>Rest s</label>
          <input
            id={`rest-${item.uid}`}
            inputMode="numeric"
            value={item.rest_sec}
            onChange={(e) => onChange({ rest_sec: Math.min(600, parseInt(e.target.value.replace(/\D/g, "")) || 0) })}
          />
        </div>
      </div>

      {noteOpen ? (
        <div className="db-exrow-note">
          <input
            className="db-note-input"
            value={item.notes}
            placeholder="Coaching cue, e.g. explosive concentric, 2s pause at contraction"
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        </div>
      ) : (
        <button type="button" className="db-note-toggle" onClick={() => setNoteOpen(true)}>
          + Add coaching note
        </button>
      )}
    </div>
  )
}

// ── Main Plan Builder Component ──────────────────────────────────────────────

export function PlanBuilder({ programId, initial, member }: { programId?: string; initial?: PlanDraft; member?: Member }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isEdit = !!programId

  const [plan, setPlan] = useState<PlanDraft>(() => {
    const draft = initial ?? emptyPlan()
    return member?.primary_goal && VALID_GOALS_LIST.includes(member.primary_goal as WorkoutGoal)
      ? { ...draft, goal: member.primary_goal as WorkoutGoal } : draft
  })
  const [activeDay, setActiveDay] = useState(0)
  const [ctx, setCtx] = useState<{ orgId: string; accessToken: string; userId: string } | null>(null)
  const [exercises, setExercises] = useState<WorkoutExercise[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [selectedMember, setSelectedMember] = useState<Member | null>(member ?? null)
  const [assignToMember, setAssignToMember] = useState(true)
  const [assignStartDate, setAssignStartDate] = useState("")

  const [splitSegment, setSplitSegment] = useState<SplitType>("push_pull_legs")
  const [equipmentSegment, setEquipmentSegment] = useState<EquipmentType>("full_gym")

  const [aiModalOpen, setAiModalOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [membersLoading, setMembersLoading] = useState(true)
  const [membersError, setMembersError] = useState("")
  const cats = useExerciseCategories(ctx?.orgId ?? "")

  useEffect(() => {
    setAssignStartDate(new Date().toISOString().split("T")[0])

    async function init() {
      const c = await loadOrgContext()
      if (c && (!member || member.org_id === c.orgId)) setCtx(c)
      if (c && !member) {
        const memberQuery = () => supabase
          .from("members")
          .select("id, org_id, full_name, phone, email, photo_url, weight_kg, height_cm, sex, primary_goal, diet_type, job_activity, exercise_days_per_week, medical_conditions, notes")
          .eq("org_id", c.orgId)
          .eq("status", "active")
        const { data: mems, error: memberError } = await memberQuery().order("full_name")
        setMembersError(memberError ? "Couldn't load gym members. Refresh the page to try again." : "")
        const allMems = (mems as Member[]) || []
        const qMemberId = searchParams.get("member_id")
        if (qMemberId && !allMems.some(m => m.id === qMemberId)) {
          const { data: requested } = await memberQuery().eq("id", qMemberId).maybeSingle()
          if (requested) allMems.push(requested as Member)
        }
        setMembers(allMems)
        setMembersLoading(false)

        // Check if member_id was in search params
        if (qMemberId) {
          const found = allMems.find((m) => m.id === qMemberId)
          if (found) {
            setSelectedMember(found)
            if (found.primary_goal && VALID_GOALS_LIST.includes(found.primary_goal as WorkoutGoal)) {
              setPlan((p) => ({ ...p, goal: found.primary_goal as WorkoutGoal }))
            }
          }
        }

        // Auto open AI if requested
        if (searchParams.get("ai") === "1" && !programId) {
          setAiModalOpen(true)
        }
      } else if (member && c?.orgId === member.org_id) {
        setAiModalOpen(searchParams.get("ai") === "1")
      } else if (!programId) {
        setMembersError("Couldn't load your gym. Refresh the page to try again.")
        setMembersLoading(false)
      }

      // Fetch exercises
      const { data } = await supabase.from("workout_exercises").select("*").order("name")
      if (data) setExercises(data as WorkoutExercise[])
    }
    init()
  }, [searchParams, programId, member])

  const set = <K extends keyof PlanDraft>(k: K, v: PlanDraft[K]) => setPlan((p) => ({ ...p, [k]: v }))

  function changeDays(n: number) {
    const dropping = plan.days.slice(n).filter((d) => d.items.length > 0)
    if (dropping.length && !confirm(`Remove ${dropping.map((d) => d.day_name).join(", ")} and their exercises?`)) return
    setPlan((p) => {
      const kept = p.days.slice(0, n)
      const extra = Array.from({ length: Math.max(0, n - kept.length) }, (_, i) => {
        const num = kept.length + i + 1
        return { day_number: num, day_name: DAY_NAMES[n]?.[num - 1] ?? `Day ${num}`, focus: "", items: [] }
      })
      return { ...p, daysPerWeek: n, days: [...kept, ...extra] }
    })
    setActiveDay((d) => Math.min(d, n - 1))
  }

  function updateDay(patch: Partial<DayDraft>) {
    setPlan((p) => ({ ...p, days: p.days.map((d, i) => (i === activeDay ? { ...d, ...patch } : d)) }))
  }

  function updateItems(fn: (items: ItemDraft[]) => ItemDraft[]) {
    setPlan((p) => ({ ...p, days: p.days.map((d, i) => (i === activeDay ? { ...d, items: fn(d.items) } : d)) }))
  }

  function addExercise(ex: WorkoutExercise) {
    updateItems((items) => [
      ...items,
      {
        uid: uid(),
        exercise: ex,
        sets: 3,
        reps: "10",
        weight_kg: "",
        duration_sec: "60",
        rest_sec: 60,
        notes: "",
      },
    ])
    setPickerOpen(false)
  }

  const stats = useMemo(() => {
    const items = plan.days.flatMap((d) => d.items)
    const secs = (it: ItemDraft) =>
      it.sets * (isTimed(it.exercise) ? parseInt(it.duration_sec) || 60 : 40) + Math.max(0, it.sets - 1) * it.rest_sec + 60
    const perDay = plan.days.map((d) => ({
      sets: d.items.reduce((s, it) => s + it.sets, 0),
      mins: Math.round(d.items.reduce((s, it) => s + secs(it), 0) / 60),
    }))
    const muscles: Record<string, number> = {}
    items.forEach((it) => {
      muscles[it.exercise.muscle_group] = (muscles[it.exercise.muscle_group] ?? 0) + it.sets
    })
    const trained = perDay.filter((x) => x.sets > 0)
    return {
      exercises: items.length,
      sets: items.reduce((s, it) => s + it.sets, 0),
      perDay,
      avgMins: trained.length ? Math.round(trained.reduce((s, x) => s + x.mins, 0) / trained.length) : 0,
      split: Object.entries(muscles).sort((a, b) => b[1] - a[1]) as [MuscleGroup, number][],
    }
  }, [plan.days])

  async function save() {
    if (!plan.name.trim()) {
      setError("Please give this workout plan a name.")
      window.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
    if (!ctx) {
      setError("Still loading your gym context. Please try again.")
      return
    }
    setSaving(true)
    setError("")
    try {
      const assignedId = selectedMember && assignToMember ? selectedMember.id : null
      const id = await persistPlan(plan, ctx.orgId, ctx.userId, programId, assignedId, assignStartDate)
      router.push(`/dashboard/workouts/${id}${origin}`)
    } catch (e: any) {
      setError(e instanceof Error ? e.message : "Couldn't save the plan")
      setSaving(false)
    }
  }

  const day = plan.days[activeDay]
  const originMember = member?.id ?? searchParams.get("from_member")
  const origin = originMember ? `?from_member=${encodeURIComponent(originMember)}` : ""
  const plansHref = memberPlansHref("workouts", originMember)
  const backHref = isEdit ? `/dashboard/workouts/${programId}${origin}` : plansHref
  const gt = goalTheme(plan.goal)
  const maxSplit = stats.split[0]?.[1] ?? 1

  return (
    <div
      className={member ? "pb member-plans-builder" : "ps-page db wk pb"}
      style={
        {
          ["--g1" as string]: gt.from,
          ["--g2" as string]: gt.to,
          ["--gs" as string]: gt.soft,
          ["--gt" as string]: gt.text,
        } as React.CSSProperties
      }
    >
      {!member && <><DesignStyles /><WorkoutStyles /></>}
      <style>{PB_CSS}</style>

      {/* Breadcrumbs */}
      {!member && <div className="wk-crumbs">
        <Link href={plansHref}>
          <ChevronLeft size={16} /> Create plans
        </Link>
        {isEdit && (
          <>
            <span>/</span>
            <Link href={backHref}>{plan.name || "Plan"}</Link>
          </>
        )}
        <span>/</span>
        <b>{isEdit ? "Edit plan" : "New plan"}</b>
      </div>}

      {/* Header */}
      <header className="wk-head">
        <div className="wk-title">
          <div>
            {member ? <h3 className="db-section-title">Create workout plan</h3> : <h1>{isEdit ? "Edit plan" : "Create plan"}</h1>}
            <p>
              {selectedMember
                ? `Custom training plan for ${selectedMember.full_name}`
                : "Select member, choose segments, and configure workout structure"}
            </p>
          </div>
        </div>
        {!isEdit && (
          <div className="wk-actions">
            <button
              type="button"
              className="ps-btn ps-btn--primary"
              style={{ background: "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", border: "none", boxShadow: "0 6px 18px -6px rgba(124, 58, 237, 0.45)" }}
              onClick={() => setAiModalOpen(true)}
            >
              <Sparkles size={16} />
              <span>Generate with AI</span>
            </button>
          </div>
        )}
      </header>

      {(error || (member && membersError)) && <div className="pb-error" role="alert">{error || membersError}</div>}

      <div className="pb-layout">
        <div className="pb-main">
          {/* 1. SELECT MEMBER */}
          {!isEdit && !member && (
            <section className="pb-card pb-card--member">
              <div className="pb-card-h">
                <div>
                  <h2>1. Select member</h2>
                  <p>Choose the athlete or member who will train on this routine</p>
                </div>
              </div>
              <MemberPicker
                members={members}
                selected={selectedMember}
                onSelect={(m) => {
                  setSelectedMember(m)
                  if (m) {
                    if (m.primary_goal && VALID_GOALS_LIST.includes(m.primary_goal as WorkoutGoal)) {
                      set("goal", m.primary_goal as WorkoutGoal)
                    }
                    if (!plan.name) {
                      set("name", `${m.full_name.split(" ")[0]}'s ${plan.daysPerWeek}-Day Routine`)
                    }
                  }
                }}
                loading={membersLoading}
                loadError={membersError}
              />
            </section>
          )}

          {/* AI ASSISTANT BANNER */}
          {!isEdit && (
            <div
              style={{
                borderRadius: 16,
                padding: "16px 20px",
                background: "linear-gradient(135deg, rgba(124, 58, 237, 0.1), rgba(79, 70, 229, 0.12))",
                border: "1.5px solid rgba(124, 58, 237, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span style={{ width: 42, height: 42, borderRadius: 12, background: "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", display: "grid", placeItems: "center" }}>
                  <Wand2 size={20} />
                </span>
                <div>
                  <strong style={{ fontSize: 15, color: "var(--text-primary)" }}>Generate with AI & Questionnaire</strong>
                  <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
                    {selectedMember
                      ? `AI uses ${selectedMember.full_name}'s health metrics, goals and injury history to craft a complete routine`
                      : "Fill a quick 8-question trainer questionnaire to build an optimized program in seconds"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ps-btn ps-btn--primary"
                style={{ background: "linear-gradient(135deg, #7c3aed, #4f46e5)", color: "#fff", border: "none" }}
                onClick={() => setAiModalOpen(true)}
              >
                <Sparkles size={16} /> Open Questionnaire
              </button>
            </div>
          )}

          {/* 2. SELECT SEGMENTS & PLAN DETAILS */}
          <section className="pb-card">
            <div className="pb-card-h">
              <div>
                <h2>{member ? "Plan options" : "2. Select segments & plan options"}</h2>
                <p>Customize split, target goal, training level and duration</p>
              </div>
            </div>

            <div className="db-fieldset">
              <label className="db-fieldset-label" htmlFor="plan-name">
                Plan name
              </label>
              <input
                id="plan-name"
                className="ps-input"
                value={plan.name}
                maxLength={80}
                onChange={(e) => set("name", e.target.value)}
                placeholder="e.g. 4-Day Upper / Lower Hypertrophy"
                style={error && !plan.name.trim() ? { borderColor: "var(--red)" } : undefined}
              />
            </div>

            {/* Goal & Split Segments in Clean Selects */}
            <div className="db-fieldset db-field-row">
              <div>
                <label className="db-fieldset-label" htmlFor="plan-goal">Goal segment</label>
                <select
                  id="plan-goal"
                  className="ps-input"
                  value={plan.goal}
                  onChange={(e) => set("goal", e.target.value as WorkoutGoal)}
                >
                  {(Object.keys(GOAL_LABELS) as WorkoutGoal[]).map((g) => (
                    <option key={g} value={g}>{GOAL_LABELS[g]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="db-fieldset-label" htmlFor="plan-split">Workout split segment</label>
                <select
                  id="plan-split"
                  className="ps-input"
                  value={splitSegment}
                  onChange={(e) => {
                    const s = SPLIT_OPTIONS.find((x) => x.id === e.target.value)
                    if (s) {
                      setSplitSegment(s.id)
                      changeDays(s.days)
                    }
                  }}
                >
                  {SPLIT_OPTIONS.map((s) => (
                    <option key={s.id} value={s.id}>{s.label} ({s.desc})</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Difficulty & Days per week in Clean Selects */}
            <div className="db-fieldset db-field-row">
              <div>
                <label className="db-fieldset-label" htmlFor="plan-diff">Difficulty level</label>
                <select
                  id="plan-diff"
                  className="ps-input"
                  value={plan.difficulty}
                  onChange={(e) => set("difficulty", e.target.value as Difficulty)}
                >
                  {(Object.keys(DIFFICULTY_LABELS) as Difficulty[]).map((d) => (
                    <option key={d} value={d}>{DIFFICULTY_LABELS[d]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="db-fieldset-label" htmlFor="plan-days">Days per week</label>
                <select
                  id="plan-days"
                  className="ps-input"
                  value={String(plan.daysPerWeek)}
                  onChange={(e) => changeDays(Number(e.target.value))}
                >
                  {[2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>{n} days / week</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Equipment & Duration in Clean Selects */}
            <div className="db-fieldset db-field-row">
              <div>
                <label className="db-fieldset-label" htmlFor="plan-eq">Equipment environment</label>
                <select
                  id="plan-eq"
                  className="ps-input"
                  value={equipmentSegment}
                  onChange={(e) => setEquipmentSegment(e.target.value as EquipmentType)}
                >
                  {EQUIPMENT_OPTIONS.map((eq) => (
                    <option key={eq.id} value={eq.id}>{eq.label} ({eq.desc})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="db-fieldset-label" htmlFor="plan-dur">Program duration</label>
                <select
                  id="plan-dur"
                  className="ps-input"
                  value={String(plan.durationWeeks)}
                  onChange={(e) => set("durationWeeks", Number(e.target.value))}
                >
                  {[2, 4, 6, 8, 12, 16].map((n) => (
                    <option key={n} value={n}>{n} weeks duration</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="db-fieldset">
              <label className="db-fieldset-label" htmlFor="plan-notes">
                Trainer coaching notes <span style={{ color: "var(--text-tertiary)", fontWeight: 500 }}>(optional)</span>
              </label>
              <textarea
                id="plan-notes"
                className="ps-input"
                rows={2}
                value={plan.notes}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Warm-up protocols, progressive overload guidelines, tempo notes..."
              />
            </div>

            {/* Assignment Section */}
            {selectedMember && (
              <div
                style={{
                  marginTop: 14,
                  padding: "14px 16px",
                  borderRadius: 12,
                  background: "var(--surface-2, #f5f8ff)",
                  border: "1px solid var(--accent-dim, #c9d6f2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 14,
                  flexWrap: "wrap",
                }}
              >
                <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    className="db-switch"
                    checked={assignToMember}
                    onChange={(e) => setAssignToMember(e.target.checked)}
                  />
                  <div>
                    <strong style={{ fontSize: 14, color: "var(--text-primary)" }}>
                      Assign this plan to {selectedMember.full_name} now
                    </strong>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      Replaces any existing active workout program for this member
                    </div>
                  </div>
                </label>
                {assignToMember && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>Starts on:</span>
                    <input
                      type="date"
                      className="ps-input"
                      value={assignStartDate}
                      onChange={(e) => setAssignStartDate(e.target.value)}
                      style={{ height: 34, width: 145, fontSize: 13 }}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="db-fieldset db-toggles" style={{ marginTop: 14, marginBottom: 0 }}>
              <label className="db-toggle">
                <div>
                  <div className="db-toggle-title">Save as reusable gym template</div>
                  <div className="db-toggle-sub">Shows under your templates so you can start new plans from it</div>
                </div>
                <input
                  type="checkbox"
                  className="db-switch"
                  checked={plan.isTemplate}
                  onChange={(e) => set("isTemplate", e.target.checked)}
                />
              </label>
            </div>
          </section>

          {/* 3. TRAINING DAYS & EXERCISES (ALL OPTIONS) */}
          <section className="pb-card">
            <div className="pb-card-h">
              <div>
                <h2>{member ? "Training days & exercises" : "3. Training days & exercises"}</h2>
                <p>Pick a day, add exercises, and configure sets, reps, weight, and rest</p>
              </div>
            </div>

            <div className="pb-days" role="group" aria-label="Choose a day">
              {plan.days.map((d, i) => (
                <button
                  key={i}
                  type="button"
                  className="pb-day"
                  aria-pressed={i === activeDay}
                  onClick={() => setActiveDay(i)}
                >
                  <small>Day {d.day_number}</small>
                  <b>{d.day_name || `Day ${d.day_number}`}</b>
                  <span>{d.items.length ? `${d.items.length} ex · ~${stats.perDay[i]?.mins ?? 0}m` : "Empty"}</span>
                  {d.items.length > 0 && (
                    <i className="pb-day-done">
                      <Check size={11} strokeWidth={3} />
                    </i>
                  )}
                </button>
              ))}
            </div>

            {day && (
              <>
                <div className="db-field-row" style={{ marginBottom: 16 }}>
                  <div className="ps-field">
                    <label className="ps-label" htmlFor="day-name">
                      Day name
                    </label>
                    <input
                      id="day-name"
                      className="ps-input"
                      value={day.day_name}
                      maxLength={40}
                      onChange={(e) => updateDay({ day_name: e.target.value })}
                    />
                  </div>
                  <div className="ps-field">
                    <label className="ps-label" htmlFor="day-focus">
                      Focus muscles
                    </label>
                    <input
                      id="day-focus"
                      className="ps-input"
                      value={day.focus}
                      maxLength={60}
                      onChange={(e) => updateDay({ focus: e.target.value })}
                      placeholder="e.g. Chest & Triceps"
                    />
                  </div>
                </div>

                {day.items.length > 0 && (
                  <div className="db-exlist">
                    {day.items.map((it, idx) => (
                      <ExerciseRow
                        key={it.uid}
                        item={it}
                        index={idx}
                        count={day.items.length}
                        onChange={(patch) =>
                          updateItems((items) => items.map((x) => (x.uid === it.uid ? { ...x, ...patch } : x)))
                        }
                        onMove={(dir) =>
                          updateItems((items) => {
                            const next = [...items]
                            const j = idx + dir
                            ;[next[idx], next[j]] = [next[j], next[idx]]
                            return next
                          })
                        }
                        onRemove={() => updateItems((items) => items.filter((x) => x.uid !== it.uid))}
                      />
                    ))}
                  </div>
                )}

                <button type="button" className="pb-add" onClick={() => setPickerOpen(true)}>
                  <span>
                    <Plus size={17} strokeWidth={2.4} />
                  </span>
                  {day.items.length ? "Add another exercise" : `Add the first exercise to ${day.day_name || "this day"}`}
                </button>
              </>
            )}
          </section>
        </div>

        {/* SIDEBAR PREVIEW */}
        <aside className="pb-side">
          <div className="pb-preview">
            <span className="pb-preview-kind">{plan.isTemplate ? "Template" : "Workout plan"} preview</span>
            <strong>{plan.name.trim() || "Untitled plan"}</strong>
            {selectedMember && (
              <div style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6, opacity: 0.95 }}>
                <Users size={14} /> For {selectedMember.full_name}
              </div>
            )}
            <div className="pb-preview-tags">
              <span>{GOAL_LABELS[plan.goal]}</span>
              <span>
                <DifficultyBars d={plan.difficulty} />
                {DIFFICULTY_LABELS[plan.difficulty]}
              </span>
            </div>
            <div className="pb-preview-stats">
              <div>
                <Layers size={14} />
                <b>{stats.exercises}</b>
                <small>exercises</small>
              </div>
              <div>
                <Activity size={14} />
                <b>{stats.sets}</b>
                <small>sets / wk</small>
              </div>
              <div>
                <Timer size={14} />
                <b>{stats.avgMins ? `~${stats.avgMins}` : "—"}</b>
                <small>min / session</small>
              </div>
            </div>
          </div>

          <section className="pb-card pb-side-card">
            <h3>Muscle split</h3>
            {stats.split.length === 0 ? (
              <p className="pb-muted">Add exercises to see which muscles this plan works.</p>
            ) : (
              <div className="pb-split">
                {stats.split.map(([m, n]) => (
                  <div key={m}>
                    <span>
                      <i style={{ background: MUSCLE_COLOR[m] }} />
                      {MUSCLE_GROUP_LABELS[m]}
                    </span>
                    <span className="pb-track">
                      <i style={{ width: `${(n / maxSplit) * 100}%`, background: MUSCLE_COLOR[m] }} />
                    </span>
                    <b>{n}</b>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="pb-side-actions">
            <Link href={backHref} className="ps-btn ps-btn--secondary">
              Cancel
            </Link>
            <button type="button" className="ps-btn ps-btn--primary" onClick={save} disabled={saving}>
              {saving ? <Loader2 size={15} className="ps-spin" /> : <Check size={15} />}
              <span>{saving ? "Saving…" : isEdit ? "Save changes" : selectedMember && assignToMember ? "Save & Assign" : "Create plan"}</span>
            </button>
          </div>
        </aside>
      </div>

      <div className="pb-savebar">
        <Link href={backHref} className="ps-btn ps-btn--secondary">
          Cancel
        </Link>
        <button type="button" className="ps-btn ps-btn--primary" onClick={save} disabled={saving}>
          {saving && <Loader2 size={15} className="ps-spin" />}
          <span>{saving ? "Saving…" : isEdit ? "Save changes" : selectedMember && assignToMember ? "Save & Assign" : "Create plan"}</span>
        </button>
      </div>

      {/* Exercise Picker Sheet */}
      <ExercisePicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        exercises={exercises}
        cats={cats}
        onSelect={addExercise}
        onCreateNew={() => {
          setPickerOpen(false)
          setCreateOpen(true)
        }}
      />

      {/* Create Custom Exercise Sheet */}
      <ExerciseSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        mode="create"
        orgId={ctx?.orgId ?? ""}
        accessToken={ctx?.accessToken ?? ""}
        cats={cats}
        onSaved={(ex) => {
          setExercises((p) => [...p, ex])
          addExercise(ex)
          setCreateOpen(false)
        }}
      />

      {/* AI Questionnaire Modal */}
      <WorkoutQuestionnaireModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        member={selectedMember}
        initialGoal={plan.goal}
        initialDiff={plan.difficulty}
        initialDays={plan.daysPerWeek}
        onPlanGenerated={(newPlan) => {
          setPlan(newPlan)
          setActiveDay(0)
        }}
      />
    </div>
  )
}

// NOTE: no backticks inside this CSS.
const PB_CSS = `
.pb-error { margin-bottom: 14px; padding: 11px 14px; border-radius: 12px; background: rgba(255, 69, 58, 0.15); color: #ff6961; border: 1px solid rgba(255, 69, 58, 0.3); font-size: 13.5px; font-weight: 550; }
.pb-layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
.pb-main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.pb-card { position: relative; background: var(--surface, #fff); border: 1px solid var(--wk-line); border-radius: 18px; padding: 18px 20px; overflow: hidden; color: var(--text-primary); }
.pb-card--member { overflow: visible; }
.pb-card--member::before { border-radius: 18px 18px 0 0; }
.pb-member-option { width: 100%; display: flex; align-items: center; gap: 10px; padding: 10px 14px; border: 0; border-bottom: 1px solid var(--separator); background: transparent; cursor: pointer; text-align: left; }
.pb-member-option:hover, .pb-member-option:focus-visible { background: var(--fill, #f5f6f9); }
.pb-member-error { margin: 8px 0 0; color: var(--text-secondary); font-size: 13px; }
.pb-main .pb-card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 4px; background: linear-gradient(90deg, var(--g1), var(--g2)); }
.pb-card-h { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 16px; }
.pb-card-h h2 { margin: 0; font-size: 16.5px; font-weight: 700; letter-spacing: -0.015em; color: var(--text-primary); }
.pb-card-h p { margin: 2px 0 0; font-size: 13px; color: var(--text-tertiary); }
.pb-card-icon { width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center; flex-shrink: 0; color: #fff; background: linear-gradient(135deg, var(--g1), var(--g2)); }

.pb-goals { display: flex; flex-wrap: wrap; gap: 8px; }
.pb-goal { display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 14px; border-radius: 19px; border: 1.5px solid var(--wk-line); background: var(--surface-2, #fff); font: inherit; font-size: 13.5px; font-weight: 620; color: var(--text-secondary); cursor: pointer; transition: all 140ms; }
.pb-goal i { width: 10px; height: 10px; border-radius: 50%; background: linear-gradient(135deg, var(--c1), var(--c2)); }
.pb-goal:hover { border-color: var(--c1); color: var(--text-primary); }
.pb-goal[aria-checked="true"] { background: linear-gradient(135deg, var(--c1), var(--c2)); border-color: transparent; color: #fff; box-shadow: 0 6px 14px -8px var(--c2); }
.pb-goal[aria-checked="true"] i { background: #fff; }
.pb-seg { display: flex; flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 11px; background: var(--surface-2, #f2f3f6); width: fit-content; max-width: 100%; border: 1px solid var(--wk-line); }
.pb-seg button { display: inline-flex; align-items: center; gap: 6px; height: 32px; min-width: 38px; justify-content: center; padding: 0 12px; border: none; border-radius: 8px; background: none; font: inherit; font-size: 13.5px; font-weight: 620; color: var(--text-secondary); cursor: pointer; }
.pb-seg button[aria-checked="true"] { background: var(--surface, #fff); color: var(--gt); box-shadow: 0 1px 3px rgba(0,0,0,0.12); }
.pb-seg .wk-diff { color: var(--gt); }

.pb-days { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin-bottom: 16px; }
.pb-day { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 10px 12px; border-radius: 13px; border: 1.5px solid var(--wk-line); background: var(--surface-2, #fff); font: inherit; text-align: left; cursor: pointer; min-width: 0; color: var(--text-primary); }
.pb-day small { font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-tertiary); }
.pb-day b { font-size: 14px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); }
.pb-day span { font-size: 12px; color: var(--text-tertiary); }
.pb-day-done { position: absolute; top: 9px; right: 9px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: rgba(52, 199, 89, 0.18); color: #34c759; }
.pb-day[aria-pressed="true"] { border-color: transparent; background: linear-gradient(135deg, var(--g1), var(--g2)); color: #fff; box-shadow: 0 8px 18px -10px var(--g2); }
.pb-day[aria-pressed="true"] small, .pb-day[aria-pressed="true"] span { color: rgba(255,255,255,0.85); }
.pb-day[aria-pressed="true"] .pb-day-done { background: rgba(255,255,255,0.25); color: #fff; }
.pb-add { display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; height: 54px; margin-top: 10px; border: 1.5px dashed var(--border-strong, #c9cfda); border-radius: 14px; background: var(--gs); font: inherit; font-size: 14px; font-weight: 650; color: var(--gt); cursor: pointer; transition: border-color 150ms; }
.pb-add:hover { border-color: var(--g1); }
.pb-add span { width: 28px; height: 28px; border-radius: 9px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, var(--g1), var(--g2)); }

.pb-side { position: sticky; top: 16px; display: flex; flex-direction: column; gap: 12px; }
.pb-preview { border-radius: 18px; padding: 16px; color: #fff; background: radial-gradient(260px 120px at 90% -20%, rgba(255,255,255,0.3), transparent 70%), linear-gradient(135deg, var(--g1), var(--g2)); box-shadow: 0 16px 34px -20px var(--g2); display: flex; flex-direction: column; gap: 8px; }
.pb-preview-kind { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.85; }
.pb-preview strong { font-size: 19px; font-weight: 750; letter-spacing: -0.02em; line-height: 1.2; word-break: break-word; }
.pb-preview-tags { display: flex; gap: 6px; flex-wrap: wrap; }
.pb-preview-tags span { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 12px; font-size: 12px; font-weight: 650; background: rgba(255,255,255,0.2); }
.pb-preview-tags .wk-diff { color: #fff; }
.pb-preview-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 4px; }
.pb-preview-stats div { display: flex; flex-direction: column; gap: 1px; padding: 9px 10px; border-radius: 11px; background: rgba(255,255,255,0.15); }
.pb-preview-stats b { font-size: 17px; font-weight: 750; }
.pb-preview-stats small { font-size: 11px; opacity: 0.85; }
.pb-side-card { padding: 14px 16px; }
.pb-side-card h3 { margin: 0 0 10px; display: flex; align-items: center; gap: 7px; font-size: 14.5px; font-weight: 700; }
.pb-side-card h3 svg { color: var(--gt); }
.pb-muted { margin: 0; font-size: 12.5px; color: var(--text-tertiary); }
.pb-split { display: flex; flex-direction: column; gap: 7px; }
.pb-split > div { display: grid; grid-template-columns: 92px minmax(0, 1fr) 24px; align-items: center; gap: 8px; font-size: 13px; }
.pb-split > div > span:first-child { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
.pb-split > div > span:first-child i { width: 8px; height: 8px; border-radius: 50%; }
.pb-track { height: 6px; border-radius: 4px; background: var(--fill-2, #f0f1f4); overflow: hidden; }
.pb-track i { display: block; height: 100%; border-radius: 4px; }
.pb-split b { text-align: right; font-variant-numeric: tabular-nums; }
.pb-side-actions { display: flex; gap: 8px; }
.pb-side-actions .ps-btn { flex: 1; height: 44px; justify-content: center; border-radius: 12px; }
.pb-savebar { display: none; }

@media (max-width: 1100px) {
  .pb-layout { grid-template-columns: minmax(0, 1fr); }
  .pb-side { position: static; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
  .pb-side-actions { display: none; }
  .ps-page.pb { padding-bottom: 96px !important; }
  .pb-savebar { position: fixed; left: var(--sb-w, 72px); right: 0; bottom: 0; z-index: 40; display: flex; justify-content: flex-end; gap: 10px; padding: 12px 18px; background: var(--surface, rgba(255,255,255,0.92)); border-top: 1px solid var(--wk-line); backdrop-filter: blur(16px) saturate(180%); }
  .pb-savebar .ps-btn { height: 42px; border-radius: 12px; }
}
@media (max-width: 899px) {
  .pb-savebar { left: 0; bottom: calc(var(--tabbar-h, 0px) + env(safe-area-inset-bottom, 0px)); }
}
@media (max-width: 760px) {
  .ps-page.pb { padding-bottom: calc(150px + env(safe-area-inset-bottom, 0px)) !important; }
  .pb-card { padding: 16px 14px; border-radius: 16px; }
  .pb-days { display: flex; overflow-x: auto; scrollbar-width: none; }
  .pb-day { flex: 0 0 132px; }
  .pb-savebar .ps-btn { flex: 1; height: 46px; justify-content: center; }
  .pb .ps-input { font-size: 16px; }
}
/* Exercise rows in the builder */
.ps-page.pb { overflow-x: hidden; }
.pb-layout > * { min-width: 0; }
.pb .db-exlist { display: flex; flex-direction: column; gap: 10px; }
.pb .db-exrow { border: 1px solid var(--wk-line); border-radius: 14px; background: var(--surface, #fff); padding: 12px; display: flex; flex-direction: column; gap: 10px; transition: border-color 150ms, box-shadow 150ms; color: var(--text-primary); }
.pb .db-exrow:hover { border-color: var(--border-mid, #c9d6f2); box-shadow: var(--shadow-sm, 0 6px 16px -12px rgba(15,23,42,0.35)); }
.pb .db-exrow-top { display: flex; align-items: center; gap: 12px; min-width: 0; }
.pb .db-exrow-num { width: 26px; height: 26px; flex-shrink: 0; border-radius: 8px; display: grid; place-items: center; font-size: 12.5px; font-weight: 750; color: #fff; background: linear-gradient(135deg, var(--g1), var(--g2)); }
.pb .db-row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.pb .db-row-title { font-size: 14.5px; font-weight: 650; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pb .db-row-sub { font-size: 12.5px; color: var(--text-tertiary); }
.pb .db-exrow-tools { display: flex; gap: 2px; flex-shrink: 0; }
.pb .db-icon-btn { width: 32px; height: 32px; border: none; border-radius: 9px; background: none; display: grid; place-items: center; color: var(--text-tertiary); cursor: pointer; }
.pb .db-icon-btn:hover:not(:disabled) { background: var(--surface-3, var(--wk-soft)); color: var(--text-primary); }
.pb .db-icon-btn:disabled { opacity: 0.3; cursor: default; }
.pb .db-exrow-tools .db-icon-btn:last-child:hover { background: rgba(255,59,48,0.12); color: #ff453a; }
.pb .db-exrow-fields { display: grid; grid-template-columns: repeat(4, minmax(0, 110px)); gap: 8px; padding-left: 38px; }
.pb .db-mini { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.pb .db-mini label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-tertiary); }
.pb .db-mini input { width: 100%; height: 36px; padding: 0 10px; border: 1px solid var(--wk-line); border-radius: 9px; background: var(--surface-2, #fff); font: inherit; font-size: 14.5px; font-weight: 600; color: var(--text-primary); font-variant-numeric: tabular-nums; outline: none; }
.pb .db-mini input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim); }
.pb .db-mini input:disabled { background: var(--surface-3, var(--wk-soft)); color: var(--text-tertiary); }
.pb .db-exrow-note { padding-left: 38px; }
.pb .db-note-input { width: 100%; height: 34px; padding: 0 10px; border: 1px dashed var(--border-mid, #cfd5df); border-radius: 9px; background: var(--surface-2, #fafbfc); font: inherit; font-size: 13px; color: var(--text-primary); outline: none; }
.pb .db-note-input:focus { border-style: solid; border-color: var(--accent); background: var(--surface, #fff); }
.pb .db-note-toggle { align-self: flex-start; margin-left: 38px; border: none; background: none; padding: 0; font: inherit; font-size: 12.5px; font-weight: 650; color: var(--accent); cursor: pointer; }
@media (max-width: 760px) {
  .pb .db-exrow-fields { grid-template-columns: repeat(4, minmax(0, 1fr)); padding-left: 0; gap: 6px; }
  .pb .db-exrow-note { padding-left: 0; }
  .pb .db-note-toggle { margin-left: 0; }
  .pb .db-exrow-top { flex-wrap: wrap; }
  .pb .db-mini input { font-size: 16px; padding: 0 8px; }
}

html[data-theme="dark"] .pb-card, html.dark .pb-card {
  background: var(--surface) !important;
  border-color: var(--border) !important;
  color: var(--text-primary) !important;
}
html[data-theme="dark"] .pb-day, html.dark .pb-day {
  background: var(--surface-2) !important;
  border-color: var(--border) !important;
}
html[data-theme="dark"] .pb-goal, html.dark .pb-goal {
  background: var(--surface-2) !important;
  border-color: var(--border) !important;
}
html[data-theme="dark"] .pb-savebar, html.dark .pb-savebar {
  background: rgba(20, 23, 31, 0.95) !important;
  border-color: var(--border) !important;
}
html[data-theme="dark"] .pb .db-exrow, html.dark .pb .db-exrow {
  background: var(--surface) !important;
  border-color: var(--border) !important;
}
html[data-theme="dark"] .pb .db-mini input, html.dark .pb .db-mini input {
  background: var(--surface-2) !important;
  border-color: var(--border) !important;
  color: var(--text-primary) !important;
}
html[data-theme="dark"] .pb .db-note-input, html.dark .pb .db-note-input {
  background: var(--surface-2) !important;
  border-color: var(--border-mid) !important;
  color: var(--text-primary) !important;
}
`
