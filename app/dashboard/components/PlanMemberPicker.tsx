"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ChevronDown, Search } from "lucide-react"
import { loadOrgContext, supabase } from "../workouts/components/shared"
import { planTitles, readAllPages, type PlanArea } from "./planHistoryData"
import "./member-plans.css"

type Member = { id: string; full_name: string; phone: string | null }

export function PlanMemberPicker({ area }: { area: PlanArea }) {
  const router = useRouter()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [highlight, setHighlight] = useState(-1)
  const field = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const listId = useId()
  useEffect(() => {
    let current = true
    async function load() {
      const ctx = await loadOrgContext()
      if (!ctx) throw new Error("Missing gym")
      const rows = await readAllPages((from, to) => supabase.from("members").select("id, full_name, phone")
        .eq("org_id", ctx.orgId).order("full_name").order("id").range(from, to))
      if (current) setMembers(rows)
    }
    load().catch(() => { if (current) setError(true) })
    return () => { current = false }
  }, [attempt])

  useEffect(() => {
    if (!open) return
    search.current?.focus()
    function outside(event: PointerEvent) {
      if (!field.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", outside)
    return () => document.removeEventListener("pointerdown", outside)
  }, [open])

  const term = query.trim().toLowerCase()
  const digits = /^[+\d\s().-]+$/.test(term) ? term.replace(/\D/g, "") : ""
  const matches = (members ?? []).filter(m => !term || m.full_name.toLowerCase().includes(term)
    || (digits && m.phone?.replace(/\D/g, "").includes(digits)))

  function choose(member: Member) {
    setOpen(false)
    router.push(`/dashboard/${area}/members/${encodeURIComponent(member.id)}`)
  }

  return <div className="ps-page">
    <section className="member-plans-picker">
      <h1 className="ps-title">{planTitles[area]}</h1>
      <div className="member-plans-field" ref={field} onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}>
        <label htmlFor={listId + "-trigger"}>Member</label>
        <button id={listId + "-trigger"} ref={trigger} type="button" className="ps-input member-plans-trigger"
          aria-expanded={open} disabled={!members?.length} onClick={() => {
            setQuery("")
            setHighlight(-1)
            setOpen(!open)
          }}>
          {error ? "Members unavailable" : !members ? "Loading members…" : members.length ? "Select a member" : "No members available"}
          <ChevronDown size={16} aria-hidden />
        </button>
        {open && <div className="member-plans-menu">
          <div className="member-plans-search">
            <Search size={16} aria-hidden />
            <input ref={search} type="text" role="combobox" aria-label="Search members" aria-expanded={open}
              aria-controls={listId} aria-autocomplete="list" autoComplete="off" placeholder="Search by name or phone"
              aria-activedescendant={highlight >= 0 ? `${listId}-${highlight}` : undefined} value={query}
              onChange={e => { setQuery(e.target.value); setHighlight(-1) }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === "Escape") {
                  setOpen(false)
                  trigger.current?.focus()
                } else if (matches.length && e.key === "Enter") {
                  e.preventDefault()
                  choose(matches[Math.max(0, highlight)])
                } else if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault()
                  const next = e.key === "ArrowDown" ? Math.min(matches.length - 1, highlight + 1)
                    : highlight < 0 ? matches.length - 1 : Math.max(0, highlight - 1)
                  setHighlight(next)
                  document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" })
                }
              }} />
          </div>
          <ul id={listId} role="listbox" aria-label="Members" className="member-plans-options">
            {matches.map((m, i) => <li key={m.id} id={`${listId}-${i}`} role="option" aria-selected={highlight === i}
              onMouseDown={e => e.preventDefault()} onClick={() => choose(m)}>
              <span>{m.full_name}</span>{m.phone && <small>{m.phone}</small>}
            </li>)}
          </ul>
          {!matches.length && <p role="status">No matching members</p>}
        </div>}
      </div>
      {error && <button className="ps-btn ps-btn--secondary" onClick={() => { setError(false); setAttempt(n => n + 1) }}>Retry loading members</button>}
    </section>
  </div>
}
