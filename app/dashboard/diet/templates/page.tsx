"use client"
// app/dashboard/diet/templates/page.tsx
// Condition-based diet plan template library — browse presets + your own, assign directly to a member

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Activity, BookOpen, ClipboardList, Droplets, Flame, HeartPulse, Leaf, Loader2,
  Plus, Search, Sparkles, Stethoscope, Trash2, User, UserPlus, Zap,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { Avatar, BackLink, Skeleton, useToast } from "../../components/ui"
import { Sheet } from "../../components/Sheet"
import { DesignStyles } from "../../components/DesignSystem"
import { DietStyles } from "../components/DietTheme"

// ── Types ──────────────────────────────────────────────────────────────────

interface Template {
  id: string
  org_id: string | null
  name: string
  conditions: string[]
  description: string | null
  duration_days: number
  template_json: { manual_days?: { slots: unknown[] }[] }
  is_active: boolean
  created_at: string
}

interface MemberOption { id: string; full_name: string }

const CONDITIONS = ["Diabetes", "PCOS", "Hypertension", "Thyroid", "Weight Loss", "GERD"]

// Icon follows the template's first condition; tone cycles by index (design rule: plan cards)
const CONDITION_ICONS: Record<string, LucideIcon> = {
  Diabetes: Droplets,
  PCOS: Sparkles,
  Hypertension: HeartPulse,
  Thyroid: Activity,
  "Weight Loss": Flame,
  GERD: Leaf,
}
const TONES = ["blue", "green", "purple", "amber"] as const

function Stat({ tone, icon: Icon, label, value, note, loading }: {
  tone: (typeof TONES)[number]
  icon: LucideIcon
  label: string
  value: number
  note?: string
  loading: boolean
}) {
  return (
    <div className={`db-stat db-tone-${tone}`}>
      <span className="db-chip"><Icon size={15} strokeWidth={2.3} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="db-stat-label">{label}</div>
        <div className="db-stat-value">
          {loading ? <Skeleton w={28} h={18} r={6} /> : <>{value}{note && <span className="db-stat-note">{note}</span>}</>}
        </div>
      </div>
    </div>
  )
}

// ── Assign to member sheet ──────────────────────────────────────────────────

function AssignTemplateSheet({ template, orgId, onClose, onAssigned }: {
  template: Template
  orgId: string
  onClose: () => void
  onAssigned: (memberName: string) => void
}) {
  const [members, setMembers] = useState<MemberOption[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<MemberOption | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    async function load() {
      const { data } = await supabase
        .from("members")
        .select("id, full_name")
        .eq("org_id", orgId)
        .eq("status", "active")
        .order("full_name")
      setMembers((data as MemberOption[]) || [])
      setLoading(false)
    }
    load()
  }, [orgId])

  const q = query.trim().toLowerCase()
  const filtered = members.filter((m) => !q || m.full_name.toLowerCase().includes(q))

  async function handleAssign() {
    if (!selected) return
    setSaving(true)
    setError("")
    try {
      await supabase
        .from("member_diet_plans")
        .update({ status: "superseded" })
        .eq("member_id", selected.id)
        .eq("status", "active")

      const { error: insertErr } = await supabase.from("member_diet_plans").insert({
        org_id: orgId,
        member_id: selected.id,
        plan_mode: "manual",
        plan_days: template.duration_days,
        start_date: new Date().toISOString().slice(0, 10),
        target_kcal: 0,
        target_protein_g: 0,
        target_carbs_g: 0,
        target_fat_g: 0,
        plan_json: template.template_json,
        coach_notes: template.description,
        status: "active",
        version_number: 1,
      })

      if (insertErr) { setError(insertErr.message); return }
      onAssigned(selected.full_name)
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Assign "${template.name}"`}
      description="Becomes the member's active plan. Their current plan, if any, is kept as an older version."
    >
      <label className="db-search" style={{ display: "block", marginBottom: 12 }}>
        <Search size={16} />
        <input
          placeholder="Search members…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      </label>

      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} style={{ display: "flex", gap: 12, padding: "10px 0" }}>
              <Skeleton w={36} h={36} r={10} />
              <Skeleton w={160} h={13} />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="db-empty">
          <span className="db-empty-icon"><Search size={18} /></span>
          <div className="db-empty-title">No members found</div>
          <div className="db-empty-text">
            {members.length === 0 ? "No active members in your gym yet." : "Try a different name."}
          </div>
        </div>
      ) : (
        <div className="db-rows" style={{ maxHeight: 360, overflowY: "auto" }}>
          {filtered.map((m) => {
            const isSelected = selected?.id === m.id
            return (
              <button
                key={m.id}
                type="button"
                className="db-filter db-tone-blue"
                aria-pressed={isSelected}
                onClick={() => setSelected(m)}
                style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 10px", borderRadius: 12, background: "none" }}
              >
                <Avatar name={m.full_name} size={32} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="db-row-title">{m.full_name}</div>
                </div>
                {isSelected && (
                  <span style={{ width: 20, height: 20, borderRadius: "50%", background: "var(--accent)", color: "var(--accent-fg, #fff)", display: "grid", placeItems: "center", flexShrink: 0 }}>
                    <svg width="10" height="8" viewBox="0 0 10 8" fill="none"><path d="M1 4L4 7L9 1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
      {error && <div className="ps-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}

      <div style={{ display: "flex", gap: 10, marginTop: 18, paddingTop: 16, borderTop: "1px solid var(--db-border)" }}>
        <button type="button" className="ps-btn ps-btn--secondary" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
        <button type="button" className="ps-btn ps-btn--primary" style={{ flex: 1 }} onClick={handleAssign} disabled={!selected || saving}>
          {saving && <Loader2 size={15} className="ps-spin" />}
          {saving ? "Assigning…" : selected ? `Assign to ${selected.full_name.split(" ")[0]}` : "Assign"}
        </button>
      </div>
    </Sheet>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function DietTemplatesPage() {
  const { toast, show } = useToast()
  const [orgId, setOrgId] = useState("")
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [conditionFilter, setConditionFilter] = useState<string | null>(null)
  const [scopeFilter, setScopeFilter] = useState<"all" | "global" | "mine">("all")
  const [query, setQuery] = useState("")
  const [assignTarget, setAssignTarget] = useState<Template | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  async function loadTemplates(org: string) {
    const { data } = await supabase
      .from("diet_plan_templates")
      .select("*")
      .or(`org_id.is.null,org_id.eq.${org}`)
      .eq("is_active", true)
      .order("name")
    setTemplates((data as Template[]) || [])
    setLoading(false)
  }

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data: roleData } = await supabase.from("user_roles").select("org_id").eq("user_id", user.id).single()
      if (!roleData) return
      setOrgId(roleData.org_id)
      await loadTemplates(roleData.org_id)
    }
    load()
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return templates.filter((t) => {
      const matchesCondition = !conditionFilter || t.conditions.includes(conditionFilter)
      const matchesScope = scopeFilter === "all" || (scopeFilter === "global" ? t.org_id === null : t.org_id === orgId)
      const matchesQuery =
        !q ||
        t.name.toLowerCase().includes(q) ||
        (t.description ?? "").toLowerCase().includes(q) ||
        t.conditions.some((c) => c.toLowerCase().includes(q))
      return matchesCondition && matchesScope && matchesQuery
    })
  }, [templates, conditionFilter, scopeFilter, query, orgId])

  const presetCount = templates.filter((t) => t.org_id === null).length
  const mineCount = templates.length - presetCount
  const coveredCount = CONDITIONS.filter((c) => templates.some((t) => t.conditions.includes(c))).length
  const hasFilters = !!conditionFilter || scopeFilter !== "all" || query.trim() !== ""

  function clearFilters() {
    setConditionFilter(null)
    setScopeFilter("all")
    setQuery("")
  }

  async function handleNewTemplate() {
    if (!orgId) return
    setCreating(true)
    try {
      const { data, error } = await supabase
        .from("diet_plan_templates")
        .insert({
          org_id: orgId,
          name: "New template",
          conditions: conditionFilter ? [conditionFilter] : [],
          duration_days: 7,
          template_json: { manual_days: [], engine_version: "manual" },
        })
        .select("id")
        .single()
      if (error || !data) { show("Couldn't create the template. Try again.", "error"); return }
      window.location.href = `/dashboard/diet/templates/${data.id}/build`
    } finally {
      setCreating(false)
    }
  }

  async function handleDelete(t: Template) {
    if (t.org_id === null) return // can't delete global presets
    if (!confirm(`Delete "${t.name}"? This cannot be undone.`)) return
    setDeleting(t.id)
    const { error } = await supabase.from("diet_plan_templates").delete().eq("id", t.id)
    if (error) { show("Couldn't delete the template", "error") }
    else { await loadTemplates(orgId); show("Template deleted") }
    setDeleting(null)
  }

  return (
    <div className="ps-page db dt">
      <DesignStyles /><DietStyles />
      <style>{TPL_CSS}</style>
      {/* <BackLink href="/dashboard/diet" label="Diet plans" /> */}

      <header className="db-header">
        <div style={{ minWidth: 0 }}>
          <div className="db-kicker">Coaching</div>
          <h1 className="db-title">Diet plan templates</h1>
          {/* <p className="db-subtitle">Condition-based plans you can assign to any member in one click.</p> */}
        </div>
        <div className="db-header-actions">
          <button type="button" className="ps-btn ps-btn--primary" onClick={handleNewTemplate} disabled={creating}>
            {creating ? <Loader2 size={16} className="ps-spin" /> : <Plus size={16} strokeWidth={2.4} />}
            <span>New template</span>
          </button>
        </div>
      </header>

      {/* <div className="db-section-head">
        <h2 className="db-section-title" style={{ margin: 0 }}>Library</h2>
        {!loading && (
          <span className="db-card-sub">
            {hasFilters ? `${filtered.length} of ${templates.length}` : `${templates.length} total`}
          </span>
        )}
      </div> */}

      {/* Filters: search, scope, conditions all in a clean row */}
      <div className="db-card db-toolbar" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <label className="db-search" style={{ flex: "1 1 240px" }}>
          <Search size={16} />
          <input
            placeholder="Search templates…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search templates"
          />
        </label>
        <select
          className="ps-input"
          style={{ width: "auto", minWidth: 150, height: 38, padding: "0 12px", borderRadius: 10, fontSize: 13.5, fontWeight: 600 }}
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value as "all" | "global" | "mine")}
          aria-label="Scope filter"
        >
          <option value="all">All templates ({templates.length})</option>
          <option value="global">Presets ({presetCount})</option>
          <option value="mine">My templates ({mineCount})</option>
        </select>
        <select
          className="ps-input"
          style={{ width: "auto", minWidth: 200, height: 38, padding: "0 12px", borderRadius: 10, fontSize: 13.5, fontWeight: 600 }}
          value={conditionFilter ?? "all"}
          onChange={(e) => setConditionFilter(e.target.value === "all" ? null : e.target.value)}
          aria-label="Filter by condition"
        >
          <option value="all">All health & dietary conditions</option>
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        {hasFilters && (
          <button type="button" className="ps-btn ps-btn--ghost ps-btn--sm" onClick={clearFilters}>
            Clear filters
          </button>
        )}
      </div>

      {loading ? (
         <div className="tpl-list">
           {Array.from({ length: 6 }).map((_, i) => <div key={i} className="tpl-skeleton" />)}
         </div>
      ) : filtered.length === 0 ? (
        <div className="db-card db-pad">
          <div className="db-empty">
            <span className="db-empty-icon"><Search size={18} /></span>
            <div className="db-empty-title">No templates match</div>
            <div className="db-empty-text">
              {templates.length === 0 ? "No templates yet. Create your first one." : "Try a different condition, scope or search."}
            </div>
            {hasFilters && (
              <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm" style={{ marginTop: 14 }} onClick={clearFilters}>
                <span>Clear filters</span>
              </button>
            )}
          </div>
        </div>
       ) : (
         <div className="tpl-list">
           {filtered.map((t, i) => {
             const mealCount = (t.template_json?.manual_days ?? []).reduce((sum, d) => sum + (d.slots?.length ?? 0), 0)
             const isGlobal = t.org_id === null
             const tone = TONES[i % TONES.length]
             const Icon = CONDITION_ICONS[t.conditions[0]] ?? ClipboardList
             return (
               <article key={t.id} className={`tpl-row db-tone-${tone}`}>
                 <span className={`tpl-icon tpl-icon--${tone}`}><Icon size={16} /></span>
                 <div className="tpl-main">
                   <div className="tpl-top">
                     <span className="tpl-name" title={t.name}>{t.name}</span>
                     <span className={`tpl-scope ${isGlobal ? "tpl-scope--global" : "tpl-scope--mine"}`}>{isGlobal ? "Preset" : "Yours"}</span>
                     {t.conditions.length > 0 && (
                       <span className="tpl-conds">
                         {t.conditions.map((c) => <i key={c}>{c}</i>)}
                       </span>
                     )}
                   </div>
                   <div className="tpl-sub">
                     <span className="tpl-stat"><b>{t.duration_days}</b> {t.duration_days === 1 ? "day" : "days"}</span>
                     <span className="tpl-dot">·</span>
                     <span className="tpl-stat"><b>{mealCount}</b> meal{mealCount !== 1 ? "s" : ""}</span>
                     {t.description && <><span className="tpl-dot">·</span><span className="tpl-desc">{t.description}</span></>}
                   </div>
                 </div>
                 <div className="tpl-actions">
                   <Link
                     href={`/dashboard/diet/templates/${t.id}/build`}
                     className="ps-btn ps-btn--secondary ps-btn--sm"
                     title={isGlobal ? "Opens the builder with your own copy" : undefined}
                   >
                     <span>{isGlobal ? "Customize" : "Edit"}</span>
                   </Link>
                   {!isGlobal && (
                     <button
                       type="button"
                       className="tpl-icon-btn tpl-icon-btn--danger"
                       title="Delete template"
                       aria-label={`Delete ${t.name}`}
                       onClick={() => handleDelete(t)}
                       disabled={deleting === t.id}
                     >
                       {deleting === t.id ? <Loader2 size={14} className="ps-spin" /> : <Trash2 size={14} />}
                     </button>
                   )}
                   <button
                     type="button"
                     className="ps-btn ps-btn--primary ps-btn--sm"
                     onClick={() => setAssignTarget(t)}
                   >
                     <UserPlus size={14} /> <span>Assign</span>
                   </button>
                 </div>
               </article>
             )
           })}

           <button type="button" className="tpl-add" onClick={handleNewTemplate} disabled={creating}>
             <span className="tpl-add-icon">
               {creating ? <Loader2 size={16} className="ps-spin" /> : <Plus size={16} />}
             </span>
             <div className="tpl-add-text">
               <div className="tpl-add-title">New template</div>
               <div className="tpl-add-sub">{conditionFilter ? `Start a ${conditionFilter} plan from scratch.` : "Build your own plan from scratch."}</div>
             </div>
           </button>
         </div>
       )}

      {assignTarget && orgId && (
        <AssignTemplateSheet
          template={assignTarget}
          orgId={orgId}
          onClose={() => setAssignTarget(null)}
          onAssigned={(memberName) => {
            setAssignTarget(null)
            show(`Assigned to ${memberName}`)
          }}
        />
      )}

      {toast}
    </div>
  )
}

// NOTE: no backticks inside this CSS.
const TPL_CSS = `
.tpl-list { display: flex; flex-direction: column; gap: 0; background: var(--surface, #fff); border: 1px solid var(--db-border, #eef0f3); border-radius: 18px; overflow: hidden; }
.tpl-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border: none; border-bottom: 1px solid var(--db-border, #eef0f3); background: transparent; transition: background 120ms, border-left-color 120ms; border-left: 3px solid transparent; }
.tpl-row:last-child { border-bottom: none; }
.tpl-row:hover { background: var(--fill, rgba(0,0,0,0.025)); border-left-color: var(--t, var(--accent)); }
.tpl-icon { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; flex-shrink: 0; color: var(--t, var(--accent)); background: var(--t-dim, var(--accent-dim)); }
.tpl-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.tpl-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.tpl-name { font-size: 14.5px; font-weight: 700; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
.tpl-scope { font-size: 10.5px; font-weight: 700; padding: 2px 8px; border-radius: 8px; text-transform: uppercase; letter-spacing: 0.04em; }
.tpl-scope--global { background: var(--surface-2, #f0f2f5); color: var(--text-secondary); border: 1px solid var(--db-border); }
.tpl-scope--mine { background: var(--accent-dim, #e8f1ff); color: var(--accent); }
.tpl-conds { display: flex; gap: 4px; flex-wrap: wrap; }
.tpl-conds i { font-style: normal; font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 8px; background: var(--surface-2, #f0f2f5); color: var(--text-secondary); border: 1px solid var(--db-border); }
.tpl-sub { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12.5px; color: var(--text-tertiary); }
.tpl-stat { font-variant-numeric: tabular-nums; }
.tpl-stat b { color: var(--text-primary); font-weight: 700; margin-right: 2px; }
.tpl-dot { color: var(--border); }
.tpl-desc { color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }
.tpl-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.tpl-icon-btn { width: 32px; height: 32px; border-radius: 9px; border: 1px solid var(--db-border); background: var(--surface-2, #fff); display: grid; place-items: center; cursor: pointer; color: var(--text-secondary); }
.tpl-icon-btn:hover { background: var(--surface-3); }
.tpl-icon-btn--danger { color: #ff453a; }
.tpl-icon-btn--danger:hover { background: rgba(255,59,48,0.12); border-color: rgba(255,59,48,0.3); }
.tpl-add { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border: none; border-top: 1px dashed var(--db-border); background: transparent; cursor: pointer; font: inherit; text-align: left; width: 100%; transition: background 120ms; }
.tpl-add:hover { background: color-mix(in srgb, var(--accent) 4%, transparent); }
.tpl-add-icon { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; background: var(--accent-dim); color: var(--accent); flex-shrink: 0; }
.tpl-add-text { min-width: 0; }
.tpl-add-title { font-size: 14px; font-weight: 700; color: var(--accent); }
.tpl-add-sub { font-size: 12px; color: var(--text-tertiary); }
.tpl-skeleton { height: 58px; border-bottom: 1px solid var(--db-border); background: linear-gradient(90deg, var(--surface-2), var(--surface-3), var(--surface-2)); background-size: 200% 100%; animation: tpl-shimmer 1.2s linear infinite; }
@keyframes tpl-shimmer { to { background-position: -200% 0; } }
@media (max-width: 900px) {
  .tpl-name { max-width: none; }
  .tpl-desc { max-width: none; white-space: normal; }
  .tpl-row { flex-wrap: wrap; }
  .tpl-actions { width: 100%; justify-content: flex-end; padding-top: 8px; border-top: 1px solid var(--db-border); margin-top: 4px; }
}
@media (max-width: 640px) {
  .tpl-list { border-radius: 14px; }
  .tpl-row { padding: 10px 12px; gap: 10px; }
  .tpl-icon { width: 30px; height: 30px; }
  .tpl-name { font-size: 13.5px; }
  .tpl-actions .ps-btn { flex: 1; justify-content: center; }
  .tpl-actions .tpl-icon-btn { flex: 0 0 auto; }
}
html[data-theme="dark"] .tpl-list, html.dark .tpl-list { background: var(--surface) !important; border-color: var(--border) !important; }
html[data-theme="dark"] .tpl-row, html.dark .tpl-row { border-bottom-color: var(--border) !important; }
html[data-theme="dark"] .tpl-row:hover, html.dark .tpl-row:hover { background: rgba(255,255,255,0.03) !important; }
html[data-theme="dark"] .tpl-skeleton, html.dark .tpl-skeleton { background: linear-gradient(90deg, var(--surface-2), var(--surface-3), var(--surface-2)) !important; }
`;
