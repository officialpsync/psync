"use client"
// app/dashboard/diet/new/page.tsx
// Comprehensive diet plan generator: Member selection -> Segments selection -> All options & generation.

import { useEffect, useMemo, useRef, useState, Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ChefHat, Dumbbell, Salad, Search, Check, Loader2, Sparkles, Flame, Apple,
  Calendar, Info, AlertTriangle, ShieldCheck, HeartPulse, Scale,
} from "lucide-react"
import { supabase } from "@/lib/supabase"
import { Avatar, BackLink, Segmented } from "../../components/ui"
import { DesignStyles } from "../../components/DesignSystem"
import { DietStyles } from "../components/DietTheme"

type PlanMode = "protein_heavy" | "ingredient" | "recipe" | "manual"
type GoalType = "fat_loss" | "muscle_gain" | "maintenance" | "healthy_eating" | "weight_gain"
type DietType = "non_vegetarian" | "eggetarian" | "vegetarian" | "vegan" | "jain"
type FrequencyType = "2" | "3" | "4" | "5"

interface Member {
  id: string
  org_id: string
  full_name: string
  phone?: string | null
  email?: string | null
  weight_kg: number | null
  height_cm: number | null
  sex: string | null
  date_of_birth?: string | null
  primary_goal: string | null
  diet_type: string | null
  job_activity: string | null
  exercise_days_per_week: number | null
  medical_conditions: string[] | null
  meal_frequency?: number | null
  notes?: string | null
}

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

const DIET_LABELS: Record<string, string> = {
  non_vegetarian: "Non-veg",
  eggetarian: "Eggetarian",
  vegetarian: "Veg",
  vegan: "Vegan",
  jain: "Jain",
}

function memberSummary(m: Member) {
  return [
    m.weight_kg ? `${m.weight_kg} kg` : null,
    m.height_cm ? `${m.height_cm} cm` : null,
    m.diet_type ? DIET_LABELS[m.diet_type] ?? m.diet_type : null,
    m.primary_goal ? GOAL_LABELS[m.primary_goal] ?? m.primary_goal : null,
  ].filter(Boolean).join(", ")
}

/* ── Member picker ────────────────────────────────────────────────────────── */
function MemberPicker({
  members,
  selected,
  onSelect,
  loading,
}: {
  members: Member[]
  selected: Member | null
  onSelect: (m: Member | null) => void
  loading: boolean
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
  const matches = members.filter((m) => !q || m.full_name.toLowerCase().includes(q) || (m.phone ?? "").includes(q)).slice(0, 8)

  if (selected) {
    const conditions = selected.medical_conditions ?? []
    return (
      <div className="db-picked-member" style={{ background: "var(--surface-2, #fafbfe)", border: "1.5px solid var(--dt-line)", borderRadius: 14, padding: "14px 16px", display: "flex", alignItems: "center", gap: 14 }}>
        <Avatar name={selected.full_name} size={48} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: 16, color: "var(--text-primary)" }}>{selected.full_name}</strong>
            <span className="ps-badge ps-badge--green" style={{ fontSize: 11, padding: "2px 8px" }}>Selected</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
            {memberSummary(selected) || "No health details yet"}
          </div>
          {conditions.length > 0 && (
            <div className="ps-tags ps-tags--start" style={{ marginTop: 8 }}>
              {conditions.slice(0, 4).map((c) => (
                <span key={c} style={{ fontSize: 11.5, background: "rgba(255, 149, 0, 0.15)", color: "#d97706", padding: "2px 8px", borderRadius: 6, fontWeight: 600 }}>
                  ⚠️ {c}
                </span>
              ))}
              {conditions.length > 4 && <span className="db-pill db-pill--muted">+{conditions.length - 4} more</span>}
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
    <div ref={ref} className="ps-combo" style={{ position: "relative" }}>
      <div className="ps-input-wrap">
        <span className="ps-input-icon"><Search size={16} /></span>
        <input
          ref={inputRef}
          className="ps-input ps-input--icon"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false)
            if (e.key === "Enter" && matches[0]) { onSelect(matches[0]); setQuery(""); setOpen(false) }
          }}
          placeholder={loading ? "Loading members…" : "Search member by name or phone"}
          disabled={loading}
          role="combobox"
          aria-expanded={open}
          aria-controls="member-options"
          aria-autocomplete="list"
          enterKeyHint="search"
        />
      </div>

      {open && !loading && (
        <div className="ps-combo-menu" id="member-options" role="listbox" style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 60, background: "var(--surface, #fff)", border: "1px solid var(--border-mid, #d5dae2)", borderRadius: 12, boxShadow: "0 10px 25px -8px rgba(0,0,0,0.18)", maxHeight: 320, overflowY: "auto" }}>
          {matches.length === 0 ? (
            <div className="ps-cell" style={{ padding: 16, color: "var(--text-tertiary)" }}>
              {members.length === 0 ? "No active members yet." : `No members match "${query.trim()}".`}
            </div>
          ) : (
            matches.map((m) => (
              <button
                key={m.id}
                type="button"
                role="option"
                aria-selected={false}
                className="db-row db-row--link"
                style={{ width: "100%", textAlign: "left", border: "none", font: "inherit", cursor: "pointer", background: "none", padding: "10px 14px", borderBottom: "1px solid var(--dt-line, #f0f2f5)" }}
                onClick={() => { onSelect(m); setQuery(""); setOpen(false) }}
              >
                <Avatar name={m.full_name} size={34} />
                <div className="db-row-text">
                  <div className="db-row-title">{m.full_name}</div>
                  <div className="db-row-sub">{memberSummary(m) || "No health details yet"}</div>
                </div>
                {m.medical_conditions && m.medical_conditions.length > 0 && (
                  <span style={{ fontSize: 11, background: "rgba(255,149,0,0.12)", color: "#d97706", padding: "2px 7px", borderRadius: 6, fontWeight: 600 }}>
                    {m.medical_conditions.length} condition{m.medical_conditions.length > 1 ? "s" : ""}
                  </span>
                )}
              </button>
            ))
          )}
          {members.length > 8 && matches.length === 8 && (
            <div className="ps-combo-foot">Showing 8 of {members.length}. Keep typing to narrow it down.</div>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */
function GeneratePlanForm() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [members, setMembers] = useState<Member[]>([])
  const [selectedMember, setSelectedMember] = useState<Member | null>(null)
  const [orgId, setOrgId] = useState("")

  // Segments State
  const [goalSegment, setGoalSegment] = useState<GoalType>("fat_loss")
  const [dietSegment, setDietSegment] = useState<DietType>("non_vegetarian")
  const [planMode, setPlanMode] = useState<PlanMode>("protein_heavy")
  const [frequencySegment, setFrequencySegment] = useState<FrequencyType>("4")
  const [planDays, setPlanDays] = useState<Duration>("7")

  // Options State
  const [startDate, setStartDate] = useState("")
  const [overrideKcal, setOverrideKcal] = useState("")
  const [coachNotes, setCoachNotes] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [membersLoading, setMembersLoading] = useState(true)

  useEffect(() => {
    setStartDate(new Date().toISOString().split("T")[0])
    async function loadMembers() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: roleData } = await supabase.from("user_roles").select("org_id").eq("user_id", user.id).single()
      if (!roleData) return
      setOrgId(roleData.org_id)

      const memberQuery = () => supabase
        .from("members")
        .select("id, org_id, full_name, phone, email, weight_kg, height_cm, sex, date_of_birth, primary_goal, diet_type, job_activity, exercise_days_per_week, medical_conditions, meal_frequency, notes")
        .eq("org_id", roleData.org_id)
        .eq("status", "active")
      const { data } = await memberQuery().order("full_name")
      const all = (data as Member[]) || []
      const memberId = searchParams.get("member_id")
      if (memberId && !all.some(m => m.id === memberId)) {
        const { data: requested } = await memberQuery().eq("id", memberId).maybeSingle()
        if (requested) all.push(requested as Member)
      }
      setMembers(all)
      setMembersLoading(false)

      if (memberId) {
        const found = all.find((m) => m.id === memberId)
        if (found) {
          applyMemberDefaults(found)
        }
      }
    }
    loadMembers()
  }, [searchParams])

  function applyMemberDefaults(m: Member) {
    setSelectedMember(m)
    if (m.primary_goal && (GOAL_SEGMENTS.some((g) => g.id === m.primary_goal))) {
      setGoalSegment(m.primary_goal as GoalType)
    }
    if (m.diet_type && (DIET_SEGMENTS.some((d) => d.id === m.diet_type))) {
      setDietSegment(m.diet_type as DietType)
    }
    if (m.meal_frequency && [2, 3, 4, 5].includes(m.meal_frequency)) {
      setFrequencySegment(String(m.meal_frequency) as FrequencyType)
    }
  }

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
    if (!selectedMember) { setError("Choose a member to build the plan for."); return }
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
        router.push(`/dashboard/diet/${data.id}/build`)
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
      router.push(`/dashboard/diet/${json.plan_id}`)
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="ps-page db dt">
      <DesignStyles />
      <DietStyles />
      <BackLink onClick={() => router.back()} label="Back" />

      <header className="db-header">
        <div style={{ minWidth: 0 }}>
          <div className="db-kicker">Nutrition & Diet Plans</div>
          <h1 className="db-title">Create diet plan</h1>
          <p className="db-subtitle">
            Select a member, customize diet & schedule segments, and generate a complete personalized meal plan.
          </p>
        </div>
      </header>

      <div className="ps-stack" style={{ gap: 18 }}>
        {/* STEP 1: SELECT MEMBER */}
        <section className="db-card db-pad">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
            <h2 className="db-card-title" style={{ margin: 0 }}>1. Select member</h2>
            {selectedMember && (
              <span style={{ fontSize: 12, color: "var(--accent)", fontWeight: 650 }}>
                ✓ Profile loaded
              </span>
            )}
          </div>
          <MemberPicker
            members={members}
            selected={selectedMember}
            onSelect={(m) => {
              if (m) applyMemberDefaults(m)
              else setSelectedMember(null)
            }}
            loading={membersLoading}
          />
        </section>

        {/* STEP 2: SELECT SEGMENTS */}
        <section className="db-card db-pad">
          <h2 className="db-card-title" style={{ marginBottom: 4 }}>2. Select segments</h2>
          <div className="db-card-sub" style={{ marginBottom: 16 }}>
            Configure goal, diet type, plan mode, and meal frequency segments for this member
          </div>

          {/* Goal & Diet Type Segments in Clean Select Dropdowns */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 16 }}>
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
          <h2 className="db-card-title" style={{ marginBottom: 4 }}>3. All plan options</h2>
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
                background: "var(--surface-2, #fafbfc)",
                border: "1px solid var(--dt-line)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(255, 149, 0, 0.15)", color: "#d97706", display: "grid", placeItems: "center" }}>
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
        <button type="button" className="ps-btn ps-btn--secondary ps-hide-sm" onClick={() => router.back()}>
          Cancel
        </button>
        <button
          type="button"
          className="ps-btn ps-btn--primary"
          onClick={handleSubmit}
          disabled={loading || !selectedMember}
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

export default function GeneratePlanPage() {
  return (
    <Suspense fallback={<div className="ps-page db dt" style={{ padding: 24 }}>Loading planner…</div>}>
      <GeneratePlanForm />
    </Suspense>
  )
}
