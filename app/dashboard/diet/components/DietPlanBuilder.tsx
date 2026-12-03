"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Apple, ChefHat, Dumbbell, Flame, Loader2, Salad, Sparkles } from "lucide-react"
import { supabase } from "@/lib/supabase"
import type { Member } from "../../workouts/components/PlanBuilder"
import { memberOriginQuery, memberPlansHref } from "../../components/planRoutes"

type PlanMode = "protein_heavy" | "ingredient" | "recipe" | "manual"
type GoalType = "fat_loss" | "muscle_gain" | "maintenance" | "healthy_eating" | "weight_gain"
type DietType = "non_vegetarian" | "eggetarian" | "vegetarian" | "vegan" | "jain"
type FrequencyType = "2" | "3" | "4" | "5"

const PLAN_MODES: { id: PlanMode; label: string; desc: string; icon: React.ElementType; tone: string }[] = [
  { id: "protein_heavy", label: "Protein heavy", desc: "2.4 g protein per kg bodyweight, from high-protein dishes.", icon: Dumbbell, tone: "purple" },
  { id: "ingredient", label: "Simple foods", desc: "Home-style clean meals from single ingredients. Best for Jain diets.", icon: Salad, tone: "green" },
  { id: "recipe", label: "Curated recipes", desc: "Balanced culinary meals from your gym's recipe library.", icon: Apple, tone: "amber" },
  { id: "manual", label: "Manual builder", desc: "Build the plan yourself by hand-picking meals from food library.", icon: ChefHat, tone: "blue" },
]

const GOAL_SEGMENTS: { id: GoalType; label: string; desc: string }[] = [
  { id: "fat_loss", label: "Fat loss", desc: "Caloric deficit & high satiety" },
  { id: "muscle_gain", label: "Muscle gain", desc: "Hypertrophy surplus & high protein" },
  { id: "maintenance", label: "Maintenance", desc: "Balanced daily energy & vitality" },
  { id: "healthy_eating", label: "Healthy eating", desc: "Whole foods & metabolic health" },
  { id: "weight_gain", label: "Weight gain", desc: "Nutrient-dense caloric surplus" },
]

const DIET_SEGMENTS: { id: DietType; label: string; desc: string }[] = [
  { id: "non_vegetarian", label: "Non-veg", desc: "Chicken, fish, eggs & dairy" },
  { id: "eggetarian", label: "Eggetarian", desc: "Vegetarian with whole eggs" },
  { id: "vegetarian", label: "Vegetarian", desc: "Plant foods, paneer & dairy" },
  { id: "vegan", label: "Vegan", desc: "100% plant-based, no dairy" },
  { id: "jain", label: "Jain", desc: "No root veg, onion or garlic" },
]

const FREQUENCY_SEGMENTS: { id: FrequencyType; label: string; desc: string }[] = [
  { id: "2", label: "2 meals", desc: "Intermittent Fasting (Lunch, Dinner)" },
  { id: "3", label: "3 meals", desc: "Classic (Breakfast, Lunch, Dinner)" },
  { id: "4", label: "4 meals", desc: "Fitness (Breakfast, Lunch, Snack, Dinner)" },
  { id: "5", label: "5 meals", desc: "Athletic (Frequent feedings)" },
]

const DURATIONS = ["1", "3", "5", "7", "10", "14"] as const
type Duration = (typeof DURATIONS)[number]

const GOAL_LABELS: Record<string, string> = {
  fat_loss: "Fat loss",
  muscle_gain: "Muscle gain",
  weight_gain: "Weight gain",
  maintenance: "Maintenance",
  healthy_eating: "Healthy eating",
}

export function DietPlanBuilder({ member: selectedMember }: { member: Member & { meal_frequency: number | null } }) {
  const router = useRouter()
  const orgId = selectedMember.org_id
  const origin = memberOriginQuery(selectedMember.id)
  // Segments State
  const [goalSegment, setGoalSegment] = useState<GoalType>(GOAL_SEGMENTS.find(g => g.id === selectedMember.primary_goal)?.id ?? "fat_loss")
  const [dietSegment, setDietSegment] = useState<DietType>(DIET_SEGMENTS.find(d => d.id === selectedMember.diet_type)?.id ?? "non_vegetarian")
  const [planMode, setPlanMode] = useState<PlanMode>("protein_heavy")
  const [frequencySegment, setFrequencySegment] = useState<FrequencyType>(FREQUENCY_SEGMENTS.find(f => Number(f.id) === selectedMember.meal_frequency)?.id ?? "4")
  const [planDays, setPlanDays] = useState<Duration>("7")

  // Options State
  const [startDate, setStartDate] = useState(() => new Date().toISOString().split("T")[0])
  const [overrideKcal, setOverrideKcal] = useState("")
  const [coachNotes, setCoachNotes] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  // Estimated Calories Calculation
  const estimatedKcal = useMemo(() => {
    if (!selectedMember || !selectedMember.weight_kg) return null
    const w = selectedMember.weight_kg
    const h = selectedMember.height_cm || 170
    const isMale = selectedMember.sex?.toLowerCase() !== "female"
    // Mifflin-St Jeor
    const bmr = 10 * w + 6.25 * h - 5 * 28 + (isMale ? 5 : -161)
    const mult = selectedMember.job_activity === "physical" ? 1.55 : selectedMember.job_activity === "on_feet" ? 1.4 : 1.25
    const tdee = Math.round(bmr * mult)

    let target = tdee
    if (goalSegment === "fat_loss") target = Math.round(tdee * 0.8)
    else if (goalSegment === "muscle_gain" || goalSegment === "weight_gain") target = Math.round(tdee * 1.15)
    return { bmr: Math.round(bmr), tdee, target }
  }, [selectedMember, goalSegment])

  const kcalNum = overrideKcal ? parseInt(overrideKcal) : undefined
  const kcalInvalid = kcalNum !== undefined && (isNaN(kcalNum) || kcalNum < 800 || kcalNum > 5000)
  const isManual = planMode === "manual"

  async function handleSubmit() {
    if (!orgId) { setError("Your session has expired. Refresh the page and try again."); return }

    // Manual mode — create a blank plan record then open builder
    if (isManual) {
      setLoading(true)
      setError("")
      try {
        const { data, error: insertErr } = await supabase
          .from("member_diet_plans")
          .insert({
            member_id: selectedMember.id,
            org_id: orgId,
            plan_mode: "manual",
            start_date: startDate,
            plan_days: parseInt(planDays),
            coach_notes: coachNotes || null,
            status: "draft",
            version_number: 1,
            target_kcal: 0,
            target_protein_g: 0,
            target_carbs_g: 0,
            target_fat_g: 0,
          })
          .select("id")
          .single()

        if (insertErr || !data) { setError("Couldn't create the plan. Try again."); return }
        router.push(`/dashboard/diet/${data.id}/build${origin}`)
      } catch {
        setError("Couldn't reach the server. Check your connection and try again.")
      } finally {
        setLoading(false)
      }
      return
    }

    // AI-generated modes
    if (kcalInvalid) { setError("Calorie target must be between 800 and 5,000 kcal."); return }
    setError("")
    setLoading(true)

    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch("/api/generate-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          member_id: selectedMember.id,
          org_id: orgId,
          plan_mode: planMode,
          plan_days: parseInt(planDays),
          start_date: startDate,
          override_kcal: kcalNum,
          primary_goal: goalSegment,
          diet_type: dietSegment,
          meal_frequency: parseInt(frequencySegment),
          coach_notes: coachNotes || undefined,
        }),
      })

      const json = await res.json()
      if (!res.ok) { setError(json.error ?? "The plan couldn't be generated. Try again."); return }
      if (!json.plan_id) { setError("The plan was saved but no ID came back. Find it in Diet plans."); return }
      router.push(`/dashboard/diet/${json.plan_id}${origin}`)
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="member-plans-builder">
      <h3 className="db-section-title">Create diet plan</h3>
      <div className="ps-stack" style={{ gap: 18 }}>
        {/* STEP 2: SELECT SEGMENTS */}
        <section className="db-card db-pad">
          <h2 className="db-card-title" style={{ marginBottom: 4 }}>Plan options</h2>
          <div className="db-card-sub" style={{ marginBottom: 16 }}>
            Configure goal, diet type, plan mode, and meal frequency segments for this member
          </div>

          {/* Goal & Diet Type Segments in Clean Select Dropdowns */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))", gap: 14, marginBottom: 16 }}>
            <div>
              <label className="ps-label" htmlFor="diet-goal" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Goal segment
              </label>
              <select
                id="diet-goal"
                className="ps-input"
                value={goalSegment}
                onChange={(e) => setGoalSegment(e.target.value as GoalType)}
              >
                {GOAL_SEGMENTS.map((g) => (
                  <option key={g.id} value={g.id}>{g.label} ({g.desc})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="ps-label" htmlFor="diet-type" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Diet type segment
              </label>
              <select
                id="diet-type"
                className="ps-input"
                value={dietSegment}
                onChange={(e) => setDietSegment(e.target.value as DietType)}
              >
                {DIET_SEGMENTS.map((d) => (
                  <option key={d.id} value={d.id}>{d.label} ({d.desc})</option>
                ))}
              </select>
            </div>
          </div>

          {/* Plan Mode & Meal Schedule & Duration in Clean Select Dropdowns */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
            <div>
              <label className="ps-label" htmlFor="diet-mode" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Plan mode segment
              </label>
              <select
                id="diet-mode"
                className="ps-input"
                value={planMode}
                onChange={(e) => setPlanMode(e.target.value as PlanMode)}
              >
                {PLAN_MODES.map((m) => (
                  <option key={m.id} value={m.id}>{m.label} ({m.desc})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="ps-label" htmlFor="diet-freq" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Meal schedule segment
              </label>
              <select
                id="diet-freq"
                className="ps-input"
                value={frequencySegment}
                onChange={(e) => setFrequencySegment(e.target.value as FrequencyType)}
              >
                {FREQUENCY_SEGMENTS.map((f) => (
                  <option key={f.id} value={f.id}>{f.label} ({f.desc})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="ps-label" htmlFor="diet-days" style={{ fontWeight: 700, marginBottom: 8, display: "block" }}>
                Duration segment
              </label>
              <select
                id="diet-days"
                className="ps-input"
                value={planDays}
                onChange={(e) => setPlanDays(e.target.value as Duration)}
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>{d} days</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* STEP 3: ALL OPTIONS & TARGETS */}
        <section className="db-card db-pad">
          <h2 className="db-card-title" style={{ marginBottom: 4 }}>All plan options</h2>
          <div className="db-card-sub" style={{ marginBottom: 16 }}>
            Fine-tune daily calorie target, start date, and coach instructions
          </div>

          {/* Live Calorie Preview Card */}
          {estimatedKcal && !isManual && (
            <div
              style={{
                marginBottom: 16,
                padding: "12px 16px",
                borderRadius: 12,
                background: "var(--surface-2)",
                border: "1px solid var(--dt-line, var(--separator))",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--amber-dim)", color: "var(--amber)", display: "grid", placeItems: "center" }}>
                  <Flame size={18} />
                </span>
                <div>
                  <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                    Estimated TDEE: <b>{estimatedKcal.tdee.toLocaleString("en-IN")} kcal</b>
                  </div>
                  <strong style={{ fontSize: 15, color: "var(--text-primary)" }}>
                    Calculated Target: ~{estimatedKcal.target.toLocaleString("en-IN")} kcal / day
                  </strong>
                </div>
              </div>
              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                Adjusts for {GOAL_LABELS[goalSegment]}
              </span>
            </div>
          )}

          <div className="ps-form-grid">
            <label className="ps-field">
              <span className="ps-label">Starts on</span>
              <input className="ps-input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>

            {!isManual && (
              <label className="ps-field">
                <span className="ps-label">
                  Daily calories override <span style={{ color: "var(--text-tertiary)", fontWeight: 400 }}>(optional)</span>
                </span>
                <input
                  className="ps-input ps-num"
                  type="text"
                  inputMode="numeric"
                  placeholder={estimatedKcal ? `Auto (~${estimatedKcal.target} kcal)` : "Auto-calculated"}
                  value={overrideKcal}
                  onChange={(e) => setOverrideKcal(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  aria-invalid={kcalInvalid}
                  style={kcalInvalid ? { borderColor: "var(--red)" } : undefined}
                />
                <span className="ps-hint" style={kcalInvalid ? { color: "var(--red)" } : undefined}>
                  Between 800 and 5,000 kcal. Leave blank for auto calculated target.
                </span>
              </label>
            )}

            <label className={`ps-field ${isManual ? "ps-span-2" : "ps-span-2"}`}>
              <span className="ps-label">
                Coach notes for member <span style={{ color: "var(--text-tertiary)", fontWeight: 400 }}>(optional)</span>
              </span>
              <textarea
                className="ps-input"
                rows={3}
                placeholder="Drink 3-4 litres of water, consume post-workout shake within 45 mins, avoid heavy sodium at dinner..."
                value={coachNotes}
                onChange={(e) => setCoachNotes(e.target.value)}
              />
            </label>
          </div>
        </section>

        {error && <div className="ps-error" role="alert">{error}</div>}
      </div>

      <div className="db-actionbar-spacer" />

      <div className="ps-actionbar">
        <button type="button" className="ps-btn ps-btn--secondary ps-hide-sm" onClick={() => router.push(memberPlansHref("diet", selectedMember.id), { scroll: false })}>
          Cancel
        </button>
        <button
          type="button"
          className="ps-btn ps-btn--primary"
          onClick={handleSubmit}
          disabled={loading}
          style={{ minWidth: 200 }}
        >
          {loading ? (
            <>
              <Loader2 size={16} className="ps-spin" /> {isManual ? "Creating…" : "Generating plan…"}
            </>
          ) : isManual ? (
            "Create & Build Meals"
          ) : (
            <>
              <Sparkles size={16} /> Generate & Assign Plan
            </>
          )}
        </button>
      </div>
    </div>
  )
}
