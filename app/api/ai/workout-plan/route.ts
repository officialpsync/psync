// app/api/ai/workout-plan/route.ts
// AI Workout Plan Generator for Psync.
// Uses OpenRouter with structured JSON schema to generate tailored workout routines
// matching the gym's real exercise database, with intelligent deterministic fallback.

import { NextRequest, NextResponse } from "next/server"
import { getStaffContext, adminClient } from "@/lib/server/auth"
import { chatJSON, AIError } from "@/lib/server/openrouter"
import type { WorkoutGoal, Difficulty, MuscleGroup } from "@/lib/workout/types"

export const maxDuration = 45

const VALID_GOALS: WorkoutGoal[] = ["fat_loss", "muscle_gain", "strength", "endurance", "general_fitness"]
const VALID_LEVELS: Difficulty[] = ["beginner", "intermediate", "advanced"]

interface RawExercise {
  id: string
  name: string
  muscle_group: MuscleGroup
  equipment: string
  movement_type: string
}

interface ItemOutput {
  exercise_id: string
  exercise_name?: string
  sets: number
  reps: string
  weight_kg: number | null
  duration_sec: number | null
  rest_sec: number
  notes: string
}

interface DayOutput {
  day_number: number
  day_name: string
  focus: string
  items: ItemOutput[]
}

interface PlanOutput {
  plan_name: string
  goal: WorkoutGoal
  difficulty: Difficulty
  days_per_week: number
  duration_weeks: number
  notes: string
  days: DayOutput[]
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["plan_name", "goal", "difficulty", "days_per_week", "duration_weeks", "notes", "days"],
  properties: {
    plan_name: { type: "string" },
    goal: { type: "string", enum: VALID_GOALS },
    difficulty: { type: "string", enum: VALID_LEVELS },
    days_per_week: { type: "integer" },
    duration_weeks: { type: "integer" },
    notes: { type: "string" },
    days: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["day_number", "day_name", "focus", "items"],
        properties: {
          day_number: { type: "integer" },
          day_name: { type: "string" },
          focus: { type: "string" },
          items: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["exercise_id", "sets", "reps", "weight_kg", "duration_sec", "rest_sec", "notes"],
              properties: {
                exercise_id: { type: "string" },
                sets: { type: "integer" },
                reps: { type: "string" },
                weight_kg: { type: ["number", "null"] },
                duration_sec: { type: ["integer", "null"] },
                rest_sec: { type: "integer" },
                notes: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const

// ── Smart Fallback Program Generator ──────────────────────────────────────────
function buildFallbackPlan(opts: {
  memberName?: string
  goal: WorkoutGoal
  difficulty: Difficulty
  daysPerWeek: number
  durationWeeks: number
  splitType?: string
  catalog: RawExercise[]
  focusMuscles: string[]
  restrictions: string[]
}): PlanOutput {
  const { memberName, goal, difficulty, daysPerWeek, durationWeeks, catalog, focusMuscles, restrictions } = opts
  const n = Math.min(6, Math.max(2, daysPerWeek || 3))

  // Muscle group pools from catalog
  const byMuscle: Record<string, RawExercise[]> = {}
  for (const ex of catalog) {
    if (!byMuscle[ex.muscle_group]) byMuscle[ex.muscle_group] = []
    byMuscle[ex.muscle_group].push(ex)
  }

  // Filter out exercises that conflict with injury restrictions
  const isSafe = (ex: RawExercise) => {
    const name = ex.name.toLowerCase()
    if (restrictions.some((r) => r.includes("knee") || r.includes("lower_body")) && (name.includes("squat") || name.includes("lunge"))) {
      return ex.equipment === "machine" || ex.name.includes("Leg Extension") || ex.name.includes("Calf")
    }
    if (restrictions.some((r) => r.includes("back") || r.includes("spine")) && (name.includes("deadlift") || name.includes("bent over"))) {
      return false
    }
    if (restrictions.some((r) => r.includes("shoulder")) && name.includes("overhead")) {
      return false
    }
    return true
  }

  const pick = (muscle: string, count: number, avoidIds: Set<string>): RawExercise[] => {
    const pool = (byMuscle[muscle] || []).filter(isSafe).filter((e) => !avoidIds.has(e.id))
    return pool.slice(0, count)
  }

  const defaultSets = difficulty === "beginner" ? 3 : difficulty === "advanced" ? 4 : 3
  const defaultReps = goal === "strength" ? "5-6" : goal === "fat_loss" ? "12-15" : "8-12"
  const defaultRest = goal === "strength" ? 120 : goal === "fat_loss" ? 45 : 75

  const dayTemplates: { name: string; focus: string; muscles: [string, number][] }[][] = {
    2: [
      { name: "Upper Body", focus: "Chest, Back, Shoulders & Arms", muscles: [["chest", 2], ["back", 2], ["shoulders", 1], ["arms", 1]] },
      { name: "Lower Body & Core", focus: "Quads, Hamstrings, Glutes & Abs", muscles: [["legs", 4], ["core", 2]] },
    ],
    3: [
      { name: "Push Day", focus: "Chest, Shoulders & Triceps", muscles: [["chest", 2], ["shoulders", 2], ["arms", 1]] },
      { name: "Pull Day", focus: "Back & Biceps", muscles: [["back", 3], ["arms", 2]] },
      { name: "Legs & Core", focus: "Quads, Hamstrings & Abs", muscles: [["legs", 4], ["core", 2]] },
    ],
    4: [
      { name: "Upper Power", focus: "Heavy Chest & Back", muscles: [["chest", 2], ["back", 2], ["shoulders", 1]] },
      { name: "Lower Power", focus: "Squats, Hinges & Calves", muscles: [["legs", 4], ["core", 1]] },
      { name: "Upper Hypertrophy", focus: "Shoulders, Arms & Upper Back", muscles: [["back", 2], ["chest", 1], ["arms", 2], ["shoulders", 1]] },
      { name: "Lower Hypertrophy & Core", focus: "Glutes, Hamstrings & Core", muscles: [["legs", 3], ["core", 2], ["cardio", 1]] },
    ],
    5: [
      { name: "Chest & Triceps", focus: "Chest & Triceps Focus", muscles: [["chest", 3], ["arms", 2]] },
      { name: "Back & Biceps", focus: "Lats & Biceps Focus", muscles: [["back", 3], ["arms", 2]] },
      { name: "Legs Day", focus: "Quads, Hamstrings & Calves", muscles: [["legs", 4], ["core", 1]] },
      { name: "Shoulders & Traps", focus: "Delts & Upper Traps", muscles: [["shoulders", 3], ["core", 1]] },
      { name: "Full Body & Conditioning", focus: "Functional & Core", muscles: [["full_body", 2], ["core", 2], ["cardio", 1]] },
    ],
    6: [
      { name: "Push Day 1", focus: "Chest & Triceps Heavy", muscles: [["chest", 3], ["shoulders", 1], ["arms", 1]] },
      { name: "Pull Day 1", focus: "Back & Biceps Heavy", muscles: [["back", 3], ["arms", 2]] },
      { name: "Legs Day 1", focus: "Quad Dominant & Calves", muscles: [["legs", 4], ["core", 1]] },
      { name: "Push Day 2", focus: "Shoulders & Upper Chest", muscles: [["shoulders", 3], ["chest", 2]] },
      { name: "Pull Day 2", focus: "Mid-back & Arms", muscles: [["back", 3], ["arms", 2]] },
      { name: "Legs Day 2 & Core", focus: "Hamstrings, Glutes & Abs", muscles: [["legs", 3], ["core", 2]] },
    ],
  }

  const selectedDays = dayTemplates[n] || dayTemplates[3]
  const planDays: DayOutput[] = []

  selectedDays.forEach((dt, idx) => {
    const used = new Set<string>()
    const items: ItemOutput[] = []

    for (const [m, count] of dt.muscles) {
      const picked = pick(m, count, used)
      for (const ex of picked) {
        used.add(ex.id)
        const isCardio = ex.muscle_group === "cardio" || ex.movement_type === "cardio"
        items.push({
          exercise_id: ex.id,
          exercise_name: ex.name,
          sets: isCardio ? 1 : defaultSets,
          reps: isCardio ? "1" : defaultReps,
          weight_kg: ex.equipment === "bodyweight" ? null : difficulty === "beginner" ? 15 : 25,
          duration_sec: isCardio ? 300 : null,
          rest_sec: isCardio ? 30 : defaultRest,
          notes: isCardio
            ? "Maintain steady conversational pace"
            : difficulty === "beginner"
            ? "Focus on form and controlled descent (2-3s negative)"
            : "Explosive concentric with strict lockout",
        })
      }
    }

    planDays.push({
      day_number: idx + 1,
      day_name: dt.name,
      focus: dt.focus,
      items,
    })
  })

  const goalName = goal === "fat_loss" ? "Fat Loss & Conditioning" : goal === "muscle_gain" ? "Hypertrophy & Muscle Gain" : "Strength & Fitness"
  const memberPrefix = memberName ? `${memberName}'s ` : ""

  return {
    plan_name: `${memberPrefix}${n}-Day ${goalName}`,
    goal,
    difficulty,
    days_per_week: n,
    duration_weeks: durationWeeks || 4,
    notes: `Personalized ${n}-day routine created for ${memberName || "member"}. Focus on gradual progressive overload and proper rest.`,
    days: planDays,
  }
}

// ── Main Route Handler ────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization")
    const authRes = await getStaffContext(authHeader)
    if (!authRes.ok) {
      return NextResponse.json({ error: authRes.error }, { status: authRes.status })
    }

    const { ctx } = authRes
    if (!ctx.permissions.workouts) {
      return NextResponse.json({ error: "You don't have permission to create workout plans." }, { status: 403 })
    }

    let body: any
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON in request body." }, { status: 400 })
    }

    const {
      member_id,
      goal: rawGoal = "muscle_gain",
      difficulty: rawDiff = "intermediate",
      days_per_week: rawDays = 3,
      duration_weeks: rawWeeks = 4,
      split_type = "push_pull_legs",
      equipment = "full_gym",
      session_duration_mins = 60,
      focus_muscles = [],
      injuries_or_restrictions = [],
      coach_notes = "",
    } = body

    const goal: WorkoutGoal = VALID_GOALS.includes(rawGoal) ? rawGoal : "muscle_gain"
    const difficulty: Difficulty = VALID_LEVELS.includes(rawDiff) ? rawDiff : "intermediate"
    const daysPerWeek = Math.min(6, Math.max(2, Number(rawDays) || 3))
    const durationWeeks = Math.min(16, Math.max(2, Number(rawWeeks) || 4))

    const db = adminClient()

    // 1. Fetch member details if provided
    let memberData: any = null
    if (member_id) {
      const { data: m } = await db.from("members").select("*").eq("id", member_id).single()
      if (m && m.org_id === ctx.orgId) {
        memberData = m
      }
    }

    // 2. Fetch available gym exercise catalog
    const { data: exercises, error: exErr } = await db
      .from("workout_exercises")
      .select("id, name, muscle_group, equipment, movement_type")
      .or(`org_id.eq.${ctx.orgId},org_id.is.null`)
      .order("muscle_group")

    if (exErr || !exercises || exercises.length === 0) {
      return NextResponse.json({ error: "No exercises found in your exercise database." }, { status: 404 })
    }

    const catalog: RawExercise[] = exercises as RawExercise[]
    const catalogMap = new Map(catalog.map((e) => [e.id, e]))

    // 3. Prepare AI Prompt
    const exerciseListFormatted = catalog.map((e) => `${e.id} | ${e.name} | ${e.muscle_group} | ${e.equipment} | ${e.movement_type}`).join("\n")

    const memberDetailsText = memberData
      ? `Member: ${memberData.full_name}, Sex: ${memberData.sex || "N/A"}, Weight: ${memberData.weight_kg ? `${memberData.weight_kg}kg` : "N/A"}, Height: ${memberData.height_cm ? `${memberData.height_cm}cm` : "N/A"}, Goal: ${memberData.primary_goal || goal}, Medical: ${(memberData.medical_conditions || []).join(", ") || "None declared"}`
      : `Client Goal: ${goal}, Level: ${difficulty}`

    const systemPrompt = `You are an elite certified strength and conditioning coach and personal trainer.
You create structured, highly-effective, evidence-based workout programs for gym members.

RULES:
1. You MUST select exercise_id STRICTLY from the provided Exercise Catalog below. Do NOT invent UUIDs or exercise names.
2. Structure the program for exactly ${daysPerWeek} training days.
3. Target Goal: ${goal} (${goal === "muscle_gain" ? "hypertrophy, 8-12 reps, 3-4 sets" : goal === "fat_loss" ? "high caloric expenditure, supersets/cardio intervals, 12-15 reps" : goal === "strength" ? "heavy compound lifts, 5-8 reps, longer rest" : "balanced conditioning"}).
4. Experience Level: ${difficulty}.
5. Preferred Split: ${split_type}. Session duration: ~${session_duration_mins} minutes.
6. Focus Muscles: ${focus_muscles.length ? focus_muscles.join(", ") : "Balanced full body development"}.
7. Health & Injury Restrictions: ${injuries_or_restrictions.length ? injuries_or_restrictions.join(", ") : "None declared"}. If any restrictions exist, avoid aggravating exercises!
8. Each day must contain 4 to 7 exercises with logical sequence (compounds first, isolations/finishers later).
9. Include practical coaching cues in the "notes" field for each exercise (e.g. "Control negative, pause 1s at bottom").

AVAILABLE EXERCISE CATALOG (id | name | muscle_group | equipment | movement_type):
${exerciseListFormatted}`

    const userPrompt = `Create a ${daysPerWeek}-day workout program for this client:
${memberDetailsText}

Additional Trainer Instructions: ${coach_notes || "Ensure optimal volume and recovery."}`

    let generatedPlan: PlanOutput | null = null

    // Try AI generation first
    try {
      const { data: aiData } = await chatJSON<PlanOutput>({
        system: systemPrompt,
        user: userPrompt,
        schemaName: "WorkoutPlan",
        schema: SCHEMA,
        maxTokens: 4000,
        timeoutMs: 16000,
      })

      // Validate that exercise_ids exist in catalog
      if (aiData && aiData.days && aiData.days.length > 0) {
        let validIdsCount = 0
        let totalItems = 0

        aiData.days.forEach((day, dIdx) => {
          day.day_number = dIdx + 1
          day.items = (day.items || []).filter((it) => {
            totalItems++
            if (catalogMap.has(it.exercise_id)) {
              validIdsCount++
              it.exercise_name = catalogMap.get(it.exercise_id)!.name
              return true
            }
            return false
          })
        })

        // If at least 70% of items mapped to valid catalog exercises, accept the AI plan
        if (totalItems > 0 && validIdsCount / totalItems >= 0.7) {
          generatedPlan = aiData
        }
      }
    } catch (aiErr) {
      console.warn("AI workout generation OpenRouter failed, using algorithmic fallback:", aiErr instanceof Error ? aiErr.message : aiErr)
    }

    // If AI failed or returned invalid IDs, use our reliable fallback generator
    if (!generatedPlan) {
      generatedPlan = buildFallbackPlan({
        memberName: memberData?.full_name,
        goal,
        difficulty,
        daysPerWeek,
        durationWeeks,
        splitType: split_type,
        catalog,
        focusMuscles,
        restrictions: injuries_or_restrictions,
      })
    }

    // Attach exercise objects to items for frontend convenience
    const enrichedDays = generatedPlan.days.map((d) => ({
      ...d,
      items: d.items.map((it) => ({
        ...it,
        exercise: catalogMap.get(it.exercise_id) || null,
      })),
    }))

    return NextResponse.json({
      success: true,
      plan: {
        ...generatedPlan,
        days: enrichedDays,
      },
      member: memberData
        ? {
            id: memberData.id,
            full_name: memberData.full_name,
            weight_kg: memberData.weight_kg,
            height_cm: memberData.height_cm,
            sex: memberData.sex,
            primary_goal: memberData.primary_goal,
            medical_conditions: memberData.medical_conditions,
          }
        : null,
    })
  } catch (error: any) {
    console.error("Workout plan generation error:", error)
    return NextResponse.json({ error: error?.message || "Failed to generate workout plan." }, { status: 500 })
  }
}
