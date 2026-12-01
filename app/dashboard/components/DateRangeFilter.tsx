"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, ChevronDown } from "lucide-react";
import { dateBounds, parseSelection, rangeOptions, utcDay, validCustom, type DateSelection } from "@/lib/reportDateRange";

import "./date-range-filter.css";

const key = "psync.reports.date-range";
let fallback = "";

function snapshot() {
  try { return sessionStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function subscribe(update: () => void) {
  window.addEventListener(key, update);
  return () => window.removeEventListener(key, update);
}

function commit(selection: DateSelection) {
  fallback = JSON.stringify(selection);
  try { sessionStorage.setItem(key, fallback); } catch { /* Keep the in-memory selection. */ }
  window.dispatchEvent(new Event(key));
}

const serverSnapshot = () => "";
const daySnapshot = () => utcDay(new Date());
function subscribeDay(update: () => void) {
  const timer = window.setInterval(update, 60_000);
  return () => window.clearInterval(timer);
}

export function useReportRange() {
  const raw = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const today = useSyncExternalStore(subscribeDay, daySnapshot, daySnapshot);
  return useMemo(() => {
    const selection = parseSelection(raw);
    return { selection, bounds: dateBounds(selection, new Date(today)) };
  }, [raw, today]);
}

export function DateRangeFilter() {
  const { selection, bounds } = useReportRange();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const label = selection.preset === "custom"
    ? `${selection.start} – ${selection.end}`
    : rangeOptions[selection.preset].label;

  useLayoutEffect(() => {
    const button = trigger.current;
    const menu = panel.current;
    if (!open || !button || !menu) return;

    function position() {
      if (!button || !menu) return;
      const anchor = button.getBoundingClientRect();
      const gap = 6, gutter = 8;
      const below = window.innerHeight - anchor.bottom - gap - gutter;
      const above = anchor.top - gap - gutter;
      const flip = below < menu.scrollHeight + 2 && above > below;
      menu.style.maxHeight = Math.max(0, flip ? above : below) + "px";
      menu.style.left = Math.max(gutter, Math.min(anchor.right - menu.offsetWidth,
        document.documentElement.clientWidth - menu.offsetWidth - gutter)) + "px";
      menu.style.top = (flip ? anchor.top - gap - menu.offsetHeight : anchor.bottom + gap) + "px";
    }
    position();
    if (!editing) menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, editing]);

  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }

  function choose(preset: DateSelection["preset"]) {
    if (preset === "custom") {
      setStart(bounds?.start ?? utcDay(new Date()));
      setEnd(bounds ? utcDay(new Date(Date.parse(bounds.until) - 1)) : utcDay(new Date()));
      setEditing(true);
    } else {
      commit({ preset });
      close();
    }
  }

  return (
    <>
      <button ref={trigger} type="button" popoverTarget={id} className="ps-btn ps-btn--secondary ps-btn--sm report-range-trigger"
        aria-label={`Report date range (UTC): ${label}`} aria-expanded={open} aria-controls={id}>
        <span className="report-range-value">{label}</span><ChevronDown size={14} aria-hidden />
      </button>
      <div ref={panel} id={id} popover="auto" className="report-range-panel" data-open={open} data-editing={editing}
        aria-label="Report date range (UTC)" role="group"
        onToggle={event => {
          const shown = event.newState === "open";
          setOpen(shown);
          if (!shown) setEditing(false);
        }}
        onBlur={event => {
          if (event.relatedTarget && event.relatedTarget !== trigger.current &&
              !event.currentTarget.contains(event.relatedTarget)) panel.current?.hidePopover();
        }}>
        {editing ? (
          <form onSubmit={event => {
            event.preventDefault();
            if (!validCustom(start, end)) return;
            commit({ preset: "custom", start, end });
            close();
          }}>
            <div className="report-range-heading"><strong>Custom range</strong><span>UTC</span></div>
            <label>Start date<input autoFocus className="ps-input" type="date" required value={start}
              onChange={event => setStart(event.target.value)} /></label>
            <label>End date<input className="ps-input" type="date" required min={start} value={end}
              onChange={event => setEnd(event.target.value)} /></label>
            <div className="report-range-actions">
              <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm" onClick={close}>Cancel</button>
              <button type="submit" className="ps-btn ps-btn--primary ps-btn--sm" disabled={!validCustom(start, end)}>Apply</button>
            </div>
          </form>
        ) : (Object.keys(rangeOptions) as DateSelection["preset"][]).map(preset => (
          <button className="report-range-option" key={preset} type="button"
            aria-pressed={selection.preset === preset} onClick={() => choose(preset)}>
            {rangeOptions[preset].label}
            {selection.preset === preset && <Check size={15} aria-hidden />}
          </button>
        ))}
      </div>
    </>
  );
}
