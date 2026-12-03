"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Dumbbell,
  ExternalLink,
  FileText,
  HeartPulse,
  Loader2,
  MessageSquare,
  RefreshCw,
  Salad,
  Send,
  Sparkles,
  User,
  Eye,
} from "lucide-react";
import { OnboardingActivityLog } from "./OnboardingActivityLog";

type Member = {
  id: string;
  org_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  sex?: string | null;
  date_of_birth?: string | null;
  height_cm?: number | null;
  weight_kg?: number | null;
  primary_goal?: string | null;
  diet_type?: string | null;
  medical_conditions?: string[] | null;
  notes?: string | null;
  [key: string]: unknown;
};

type Props = {
  member: Member;
  onboardingStatus: string;
  onOpenReview: () => void;
  onOpenSend: () => void;
  onReload: () => void;
};

type OnboardingPayload = {
  status?: string;
  token?: string;
  assigned_trainer?: string;
  submittedData?: Record<string, unknown>;
  draftData?: Record<string, unknown>;
  prefilledData?: Record<string, unknown>;
};

const GOAL_LABELS: Record<string, string> = {
  fat_loss: "Fat Loss",
  muscle_gain: "Muscle Gain",
  weight_gain: "Weight Gain",
  maintenance: "Maintenance",
  general_fitness: "General Fitness",
  athletic_performance: "Athletic Performance",
  rehabilitation: "Rehabilitation",
};

const DIET_LABELS: Record<string, string> = {
  non_vegetarian: "Non-Vegetarian",
  eggetarian: "Eggetarian",
  vegetarian: "Vegetarian",
  vegan: "Vegan",
  jain: "Jain",
};

const GENDER_LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  other: "Other",
  prefer_not_to_say: "Prefer not to say",
};

function formatLabel(value: unknown, dict?: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const key = raw.toLowerCase();
  if (dict && dict[key]) return dict[key];
  if (raw.includes("_") || raw === raw.toLowerCase()) {
    return raw
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return raw;
}

function formatDob(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw);
  if (Number.isNaN(parsed.getTime())) return raw;

  const formatted = parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const now = new Date();
  let age = now.getFullYear() - parsed.getFullYear();
  const mDiff = now.getMonth() - parsed.getMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < parsed.getDate())) age--;
  return age > 0 && age < 120 ? `${formatted} · ${age} yrs` : formatted;
}

function formatEmergencyContact(ec: unknown): string | null {
  if (!ec) return null;
  if (typeof ec === "object") {
    const obj = ec as { name?: string; relation?: string; phone?: string };
    const name = obj.name?.trim();
    const relation = obj.relation?.trim();
    const phone = obj.phone?.trim();
    const left = [name, relation ? `(${relation})` : ""].filter(Boolean).join(" ");
    const combined = [left, phone].filter(Boolean).join(" · ");
    return combined || null;
  }
  const s = String(ec).trim();
  return s || null;
}

function normalizeList(v: unknown): string[] {
  if (!v) return [];
  const raw = Array.isArray(v)
    ? v.map((item) => String(item ?? "").trim())
    : typeof v === "string"
    ? v.split(",").map((s) => s.trim())
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (!item || item.toLowerCase() === "none") continue;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function Field({
  label,
  value,
  span = 1,
  accent = false,
  href,
}: {
  label: string;
  value?: string | null;
  span?: 1 | 2 | 4;
  accent?: boolean;
  href?: string;
}) {
  const display = value && value.trim() ? value.trim() : "—";
  const isEmpty = display === "—";
  return (
    <div className="ob-kv" data-span={span}>
      <span className="ob-kv-label">{label}</span>
      {href && !isEmpty ? (
        <a href={href} className="ob-kv-val ob-kv-link">
          {display}
        </a>
      ) : (
        <span
          className="ob-kv-val"
          data-empty={isEmpty || undefined}
          data-accent={accent && !isEmpty ? true : undefined}
        >
          {display}
        </span>
      )}
    </div>
  );
}

function TagRow({
  label,
  items,
  tone = "grey",
  emptyText,
}: {
  label: string;
  items: string[];
  tone?: "green" | "grey" | "blue" | "purple" | "amber" | "red";
  emptyText?: string;
}) {
  if (items.length === 0 && !emptyText) return null;
  return (
    <div className="ob-tag-row">
      <span className="ob-kv-label">{label}</span>
      {items.length > 0 ? (
        <div className="ps-tags ps-tags--start">
          {items.map((item) => (
            <span key={item} className={`ps-tag ps-tag--${tone}`}>
              {item}
            </span>
          ))}
        </div>
      ) : (
        <span className="ob-kv-val" data-empty>
          {emptyText}
        </span>
      )}
    </div>
  );
}

export function MemberOnboardingTab({
  member,
  onboardingStatus,
  onOpenReview,
  onOpenSend,
  onReload,
}: Props) {
  const [formData, setFormData] = useState<OnboardingPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [activityOpen, setActivityOpen] = useState(true);

  const fetchOnboarding = useCallback(
    async (silent = false) => {
      try {
        if (silent) setRefreshing(true);
        const res = await fetch(`/api/portal/onboarding?m=${member.id}`);
        const data = await res.json();
        if (res.ok) {
          setFormData(data);
        }
      } catch (err) {
        console.error("Failed to load onboarding details:", err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [member.id]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/portal/onboarding?m=${member.id}`);
        const data = await res.json();
        if (res.ok && active) {
          setFormData(data);
        }
      } catch (err) {
        console.error("Failed to load onboarding details:", err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [member.id, onboardingStatus]);

  const sub = useMemo<Record<string, unknown>>(() => {
    return formData?.submittedData || formData?.draftData || {};
  }, [formData]);

  const status = formData?.status || onboardingStatus || "unassigned";

  const getVal = useCallback(
    (key: string): unknown => {
      const sv = sub[key];
      if (sv !== undefined && sv !== null && sv !== "") return sv;
      const mv = member[key];
      if (mv !== undefined && mv !== null && mv !== "") return mv;
      return null;
    },
    [sub, member]
  );

  const getArray = useCallback(
    (key: string): string[] => normalizeList(sub[key] ?? member[key]),
    [sub, member]
  );

  const hasSubmittedData = Boolean(
    (formData?.submittedData && Object.keys(formData.submittedData).length > 0) ||
      (formData?.draftData && Object.keys(formData.draftData).length > 0)
  );

  const hasAnyData =
    hasSubmittedData ||
    Boolean(
      member.primary_goal ||
        member.diet_type ||
        member.medical_conditions?.length ||
        member.height_cm ||
        member.weight_kg
    );

  const height = Number(getVal("height_cm")) || 0;
  const weight = Number(getVal("weight_kg")) || 0;
  const targetWeight = Number(getVal("target_weight")) || 0;
  const bmi = height && weight ? (weight / Math.pow(height / 100, 2)).toFixed(1) : null;
  const bmiBand = bmi
    ? Number(bmi) < 18.5
      ? "Underweight"
      : Number(bmi) < 25
      ? "Healthy"
      : Number(bmi) < 30
      ? "Overweight"
      : "High"
    : null;

  const doctorRestriction = Boolean(
    sub.doctor_exercise_restriction || member.doctor_exercise_restriction
  );

  const medicalReports = getArray("medical_report_urls");

  const universalLink = formData?.token
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/portal/onboarding?token=${formData.token}`
    : "";

  const handleCopyLink = () => {
    if (!universalLink) return;
    navigator.clipboard.writeText(universalLink);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleRefresh = () => {
    fetchOnboarding(true);
    onReload();
  };

  const trainerName =
    (sub.assigned_trainer as string | undefined) ||
    formData?.assigned_trainer ||
    (formData?.prefilledData?.assigned_trainer as string | undefined);

  const phoneVal = getVal("whatsapp_number") || getVal("phone");
  const emailVal = getVal("email");
  const primaryGoalLabel = formatLabel(getVal("primary_goal"), GOAL_LABELS);
  const dietLabel = formatLabel(
    getVal("dietary_preference") || getVal("diet_type"),
    DIET_LABELS
  );
  const addressParts = [getVal("address"), getVal("city"), getVal("state"), getVal("pincode")]
    .map((v) => (v ? String(v).trim() : ""))
    .filter(Boolean);
  const emergencyFormatted = formatEmergencyContact(getVal("emergency_contact"));
  const workoutDays = getVal("workout_days_per_week");
  const workoutTime = formatLabel(getVal("preferred_workout_time"));
  const workoutSchedule = workoutDays
    ? `${workoutDays} days/week${workoutTime ? ` · ${workoutTime}` : ""}`
    : workoutTime;
  const mealsPerDay = getVal("meals_per_day");
  const menstrualStatus = formatLabel(getVal("menstrual_status"));
  const menstrualLen = getVal("menstrual_cycle_length");
  const customAnswers =
    sub.custom_answers && typeof sub.custom_answers === "object"
      ? Object.entries(sub.custom_answers as Record<string, unknown>)
      : [];

  const statusTone =
    status === "submitted"
      ? "amber"
      : status === "synced"
      ? "green"
      : status === "sent" || status === "viewed" || status === "in_progress"
      ? "blue"
      : "neutral";

  const statusTitle =
    status === "submitted"
      ? "Onboarding Questionnaire Submitted"
      : status === "synced"
      ? "Onboarding Synced with Profile"
      : status === "viewed"
      ? "Member Viewed Onboarding Link"
      : status === "in_progress"
      ? "Questionnaire In Progress"
      : status === "sent"
      ? "Onboarding Link Dispatched"
      : "No Onboarding Response Yet";

  const statusDesc =
    status === "submitted"
      ? "Review the member's submitted answers and sync them to their profile."
      : status === "synced"
      ? "Profile, health precautions, and targets are synchronized from their questionnaire."
      : status === "sent" || status === "viewed" || status === "in_progress"
      ? "Waiting for submission. Submitted answers will appear here automatically."
      : "Send an onboarding link to collect fitness history, diet preferences, and health details.";

  return (
    <>
      <style>{OB_CSS}</style>
      <section className="mp-card ob-sheet" aria-label="Onboarding details">
        {/* ── Unified Header Bar ── */}
        <header className="ob-head" data-tone={statusTone}>
          <div className="ob-head-left">
            <span className="ob-status-icon" data-tone={statusTone} aria-hidden>
              {status === "submitted" ? (
                <Clock size={18} />
              ) : status === "synced" ? (
                <CheckCircle2 size={18} />
              ) : status === "sent" || status === "viewed" || status === "in_progress" ? (
                <Send size={16} />
              ) : (
                <FileText size={16} />
              )}
            </span>
            <div className="ob-head-text">
              <div className="ob-head-title-row">
                <h2 className="ob-head-title">{statusTitle}</h2>
                <span className="ob-pill" data-tone={statusTone}>
                  {status.replace(/_/g, " ")}
                </span>
                {trainerName && (
                  <span className="ob-trainer-chip">Trainer: {trainerName}</span>
                )}
              </div>
              <p className="ob-head-sub">{statusDesc}</p>
            </div>
          </div>

          <div className="ob-head-actions">
            {status === "submitted" && (
              <button
                type="button"
                className="ps-btn ps-btn--sm ob-btn-review"
                onClick={onOpenReview}
              >
                <Sparkles size={14} /> Review & Sync
              </button>
            )}
            {status === "synced" && (
              <button
                type="button"
                className="ps-btn ps-btn--secondary ps-btn--sm"
                onClick={onOpenReview}
              >
                <Eye size={14} /> View Review
              </button>
            )}
            <button
              type="button"
              className="ps-btn ps-btn--secondary ps-btn--sm"
              onClick={onOpenSend}
            >
              <Send size={13} /> {hasAnyData ? "Resend" : "Send Form"}
            </button>
            {universalLink && (
              <button
                type="button"
                className="ps-btn ps-btn--secondary ps-btn--sm"
                onClick={handleCopyLink}
                title="Copy universal onboarding link"
              >
                {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                {copiedLink ? "Copied" : "Copy Link"}
              </button>
            )}
            <button
              type="button"
              className="ob-icon-btn"
              onClick={handleRefresh}
              title="Refresh onboarding details"
              aria-label="Refresh onboarding details"
            >
              <RefreshCw size={14} className={refreshing ? "ps-spin" : undefined} />
            </button>
          </div>
        </header>

        {/* ── Doctor Restriction Notice ── */}
        {doctorRestriction && (
          <div className="ob-alert" role="alert">
            <AlertTriangle size={18} className="ob-alert-icon" />
            <div>
              <strong>Doctor Exercise Restriction Declared</strong>
              <p>
                A physician has restricted or modified allowable movements. Generated workouts should follow low-intensity or rehabilitation guidelines.
              </p>
            </div>
          </div>
        )}

        {/* ── Body ── */}
        {loading ? (
          <div className="ob-state">
            <Loader2 size={24} className="ps-spin" style={{ color: "var(--accent)" }} />
            <span>Loading onboarding submission data…</span>
          </div>
        ) : !hasAnyData ? (
          <>
            <div className="ob-state ob-state--empty">
              <span className="mp-empty-icon mp-empty-icon--blue">
                <FileText size={22} />
              </span>
              <strong>No onboarding responses received yet</strong>
              <p>
                Send {member.full_name.split(" ")[0]} an onboarding link via WhatsApp or SMS to collect their fitness history, diet preferences, medical background, and target timeline.
              </p>
              <button type="button" className="ps-btn ps-btn--primary ps-btn--sm" onClick={onOpenSend}>
                <Send size={14} /> Send Onboarding Link
              </button>
            </div>
            <div className="ob-sec">
              <div className="ob-sec-head">
                <Clock size={15} />
                <h3>Activity & Audit Log</h3>
              </div>
              <OnboardingActivityLog memberId={member.id} hideHeader />
            </div>
          </>
        ) : (
          <>
            {/* ── Key Highlights Strip ── */}
            <div className="ob-strip">
              <div className="ob-stat">
                <span className="ob-stat-lbl">Height</span>
                <strong className="ob-stat-val">
                  {height ? (
                    <>
                      {height}
                      <em>cm</em>
                    </>
                  ) : (
                    "—"
                  )}
                </strong>
              </div>
              <div className="ob-stat">
                <span className="ob-stat-lbl">Weight</span>
                <strong className="ob-stat-val">
                  {weight ? (
                    <>
                      {weight}
                      <em>kg</em>
                    </>
                  ) : (
                    "—"
                  )}
                </strong>
              </div>
              {targetWeight > 0 && (
                <div className="ob-stat">
                  <span className="ob-stat-lbl">Target</span>
                  <strong className="ob-stat-val">
                    {targetWeight}
                    <em>kg</em>
                  </strong>
                </div>
              )}
              <div className="ob-stat">
                <span className="ob-stat-lbl">BMI</span>
                <div className="ob-stat-bmi">
                  <strong className="ob-stat-val">{bmi || "—"}</strong>
                  {bmiBand && (
                    <span className="ob-bmi-badge" data-band={bmiBand}>
                      {bmiBand}
                    </span>
                  )}
                </div>
              </div>
              <div className="ob-stat">
                <span className="ob-stat-lbl">Primary Goal</span>
                <strong className="ob-stat-val ob-stat-val--text" data-accent={Boolean(primaryGoalLabel)}>
                  {primaryGoalLabel || "—"}
                </strong>
              </div>
              <div className="ob-stat">
                <span className="ob-stat-lbl">Diet</span>
                <strong className="ob-stat-val ob-stat-val--text">
                  {dietLabel || "—"}
                </strong>
              </div>
            </div>

            {/* ── Section 1: Personal & Contact ── */}
            <div className="ob-sec">
              <div className="ob-sec-head">
                <User size={15} />
                <h3>Personal & Contact</h3>
              </div>
              <div className="ob-kv-grid">
                <Field label="Gender" value={formatLabel(getVal("gender") || getVal("sex"), GENDER_LABELS)} />
                <Field label="Date of Birth" value={formatDob(getVal("date_of_birth"))} />
                <Field label="Marital Status" value={formatLabel(getVal("marital_status"))} />
                <Field label="Occupation" value={formatLabel(getVal("occupation"))} />
                <Field
                  label="WhatsApp / Phone"
                  value={phoneVal ? String(phoneVal) : null}
                  href={phoneVal ? `tel:${String(phoneVal)}` : undefined}
                />
                <Field
                  label="Email"
                  value={emailVal ? String(emailVal) : null}
                  href={emailVal ? `mailto:${String(emailVal)}` : undefined}
                />
                <Field
                  label="Address & Location"
                  value={addressParts.length > 0 ? addressParts.join(", ") : null}
                  span={2}
                />
                {emergencyFormatted && (
                  <Field label="Emergency Contact" value={emergencyFormatted} span={2} />
                )}
              </div>
            </div>

            {/* ── Section 2: Fitness & Lifestyle ── */}
            <div className="ob-sec">
              <div className="ob-sec-head">
                <Dumbbell size={15} />
                <h3>Fitness Profile & Lifestyle</h3>
              </div>
              <div className="ob-kv-grid">
                <Field label="Primary Goal" value={primaryGoalLabel} accent />
                <Field label="Target Timeline" value={formatLabel(getVal("target_timeline"))} />
                <Field label="Training Experience" value={formatLabel(getVal("training_experience"))} />
                <Field label="Workout Schedule" value={workoutSchedule} />
                <Field
                  label="Daily Work Activity"
                  value={formatLabel(getVal("daily_activity_at_work") || getVal("job_activity"))}
                />
                <Field label="Daily Water Intake" value={getVal("daily_water_intake") ? String(getVal("daily_water_intake")) : null} />
                <Field label="Sleep per Night" value={getVal("sleep_per_night") ? String(getVal("sleep_per_night")) : null} />
              </div>
            </div>

            {/* ── Section 3: Nutrition & Eating Habits ── */}
            <div className="ob-sec">
              <div className="ob-sec-head">
                <Salad size={15} />
                <h3>Nutrition & Eating Habits</h3>
              </div>
              <div className="ob-kv-grid">
                <Field label="Dietary Preference" value={dietLabel} />
                <Field
                  label="Meals per Day"
                  value={mealsPerDay ? `${mealsPerDay} meals / day` : null}
                />
                {Boolean(getVal("snacks_and_other_meals")) && (
                  <Field
                    label="Snacks & Other Meals"
                    value={String(getVal("snacks_and_other_meals"))}
                    span={2}
                  />
                )}
              </div>
              {(getArray("foods_enjoyed").length > 0 ||
                getArray("foods_disliked").length > 0 ||
                getArray("preferred_cuisines").length > 0 ||
                getArray("current_supplements").length > 0) && (
                <div className="ob-tags-wrap">
                  <TagRow label="Foods Enjoyed" items={getArray("foods_enjoyed")} tone="green" />
                  <TagRow label="Foods Disliked" items={getArray("foods_disliked")} tone="grey" />
                  <TagRow label="Preferred Cuisines" items={getArray("preferred_cuisines")} tone="blue" />
                  <TagRow label="Current Supplements" items={getArray("current_supplements")} tone="purple" />
                </div>
              )}
            </div>

            {/* ── Section 4: Health, Medical & Reports ── */}
            <div className="ob-sec">
              <div className="ob-sec-head">
                <HeartPulse size={15} />
                <h3>Health & Medical</h3>
              </div>
              <div className="ob-kv-grid">
                <Field label="Blood Group" value={getVal("blood_group") ? String(getVal("blood_group")).toUpperCase() : null} />
                <Field label="Stress Level" value={formatLabel(getVal("stress_level"))} />
                <Field
                  label="Smoking / Alcohol"
                  value={
                    getArray("smoking_alcohol").join(", ") ||
                    formatLabel(getVal("smoking_alcohol")) ||
                    "None"
                  }
                />
                {menstrualStatus && (
                  <Field
                    label="Menstrual Cycle"
                    value={`${menstrualStatus}${menstrualLen ? ` (${menstrualLen})` : ""}`}
                  />
                )}
                {Boolean(getVal("current_medications")) && (
                  <Field
                    label="Current Medications"
                    value={String(getVal("current_medications"))}
                    span={4}
                  />
                )}
              </div>

              <div className="ob-tags-wrap">
                <TagRow
                  label="Medical Conditions"
                  items={getArray("medical_conditions")}
                  tone="amber"
                  emptyText="None reported"
                />
                <TagRow label="Injuries or Joint Pain" items={getArray("injuries_or_pain")} tone="red" />
                <TagRow label="Food Allergies" items={getArray("food_allergies")} tone="red" />
                <TagRow label="Food Intolerances" items={getArray("food_intolerances")} tone="blue" />
              </div>

              {medicalReports.length > 0 && (
                <div className="ob-docs">
                  <span className="ob-kv-label">Attached Medical Reports</span>
                  <div className="ob-docs-list">
                    {medicalReports.map((url, idx) => (
                      <a key={idx} href={url} target="_blank" rel="noreferrer" className="ob-doc-link">
                        <FileText size={14} />
                        <span>Medical Document #{idx + 1}</span>
                        <ExternalLink size={12} />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* ── Section 5: Custom Questionnaire Responses ── */}
            {customAnswers.length > 0 && (
              <div className="ob-sec">
                <div className="ob-sec-head">
                  <MessageSquare size={15} />
                  <h3>Custom Questions</h3>
                  <span className="ob-sec-count">{customAnswers.length}</span>
                </div>
                <div className="ob-qa-list">
                  {customAnswers.map(([question, answer], idx) => (
                    <div key={idx} className="ob-qa-row">
                      <span className="ob-qa-q">
                        <span className="ob-qa-num">{idx + 1}.</span> {question}
                      </span>
                      <span className="ob-qa-a">
                        {answer !== undefined && answer !== null && String(answer).trim() !== ""
                          ? String(answer)
                          : "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── Section 6: Activity & Audit Log ── */}
            <div className="ob-sec">
              <button
                type="button"
                className="ob-sec-toggle"
                onClick={() => setActivityOpen((o) => !o)}
                aria-expanded={activityOpen}
              >
                <span className="ob-sec-head" style={{ marginBottom: 0 }}>
                  <Clock size={15} />
                  <h3>Onboarding Activity Log</h3>
                </span>
                <ChevronDown size={15} className="ob-chev" data-open={activityOpen} />
              </button>
              {activityOpen && (
                <div style={{ marginTop: 12 }}>
                  <OnboardingActivityLog memberId={member.id} hideHeader />
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </>
  );
}

const OB_CSS = `
.ob-sheet {
  padding: 0 !important;
  overflow: hidden;
}

/* Header */
.ob-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px 20px;
  border-bottom: 1px solid var(--mp-line);
  background: var(--fill);
}
.ob-head[data-tone="amber"] { background: color-mix(in srgb, var(--amber) 7%, transparent); }
.ob-head[data-tone="green"] { background: color-mix(in srgb, var(--green) 7%, transparent); }
.ob-head[data-tone="blue"]  { background: color-mix(in srgb, var(--accent) 6%, transparent); }

.ob-head-left {
  display: flex;
  align-items: center;
  gap: 13px;
  min-width: 0;
  flex: 1 1 320px;
}
.ob-status-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  color: #fff;
  background: var(--text-tertiary);
}
.ob-status-icon[data-tone="amber"] { background: #f59e0b; }
.ob-status-icon[data-tone="green"] { background: #10b981; }
.ob-status-icon[data-tone="blue"]  { background: var(--accent); }

.ob-head-text { min-width: 0; }
.ob-head-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ob-head-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 680;
  letter-spacing: -0.015em;
  color: var(--text-primary);
}
.ob-head-sub {
  margin: 3px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.ob-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 680;
  text-transform: capitalize;
  background: var(--fill);
  color: var(--text-secondary);
}
.ob-pill[data-tone="amber"] { background: var(--amber-dim); color: var(--amber); }
.ob-pill[data-tone="green"] { background: var(--green-dim); color: var(--green); }
.ob-pill[data-tone="blue"]  { background: var(--accent-dim); color: var(--accent); }

.ob-trainer-chip {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 7px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-secondary);
  background: var(--fill);
  border: 1px solid var(--mp-line);
}

.ob-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.ob-btn-review {
  background: #d97706;
  color: #ffffff;
  border: none;
}
.ob-btn-review:hover {
  background: #b45309;
}
.ob-icon-btn {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  border: 1px solid var(--mp-line);
  background: transparent;
  color: var(--text-secondary);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}
.ob-icon-btn:hover {
  background: var(--fill);
  color: var(--text-primary);
}

/* Restriction Alert */
.ob-alert {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 13px 20px;
  background: var(--red-dim);
  border-bottom: 1px solid color-mix(in srgb, var(--red) 25%, transparent);
}
.ob-alert-icon {
  color: var(--red);
  flex-shrink: 0;
  margin-top: 2px;
}
.ob-alert strong {
  display: block;
  font-size: 13.5px;
  font-weight: 680;
  color: var(--red);
  margin-bottom: 2px;
}
.ob-alert p {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text-primary);
}

/* Loading & Empty States */
.ob-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  padding: 44px 20px;
  color: var(--text-tertiary);
  font-size: 13.5px;
}
.ob-state--empty strong {
  font-size: 15.5px;
  color: var(--text-primary);
}
.ob-state--empty p {
  margin: 0 0 8px;
  max-width: 440px;
  line-height: 1.5;
  color: var(--text-secondary);
}

/* Key Highlights Strip */
.ob-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 1px;
  background: var(--mp-line);
  border-bottom: 1px solid var(--mp-line);
}
.ob-stat {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  padding: 14px 20px;
  min-width: 0;
  background: #ffffff;
}
.dark .ob-stat,
html[data-theme="dark"] .ob-stat {
  background: var(--surface-2);
}
.ob-stat-lbl {
  font-size: 11px;
  font-weight: 680;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-tertiary);
}
.ob-stat-val {
  font-size: 19px;
  font-weight: 720;
  letter-spacing: -0.02em;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.ob-stat-val em {
  font-style: normal;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-tertiary);
  margin-left: 2px;
}
.ob-stat-val--text {
  font-size: 14.5px;
  font-weight: 660;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ob-stat-val--text[data-accent="true"] {
  color: var(--accent);
}
.ob-stat-bmi {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.ob-bmi-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 680;
  background: var(--fill);
  color: var(--text-secondary);
}
.ob-bmi-badge[data-band="Healthy"] { background: var(--green-dim); color: var(--green); }
.ob-bmi-badge[data-band="Overweight"],
.ob-bmi-badge[data-band="Underweight"] { background: var(--amber-dim); color: var(--amber); }
.ob-bmi-badge[data-band="High"] { background: var(--red-dim); color: var(--red); }

/* Sections inside the single sheet */
.ob-sec {
  padding: 18px 20px;
  border-top: 1px solid var(--mp-line);
}
.ob-strip + .ob-sec { border-top: none; }

.ob-sec-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
  color: var(--accent);
}
.ob-sec-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 680;
  letter-spacing: -0.01em;
  color: var(--text-primary);
}
.ob-sec-count {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 19px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: var(--accent-dim);
  color: var(--accent);
}

.ob-sec-toggle {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.ob-chev {
  color: var(--text-tertiary);
  transition: transform 160ms ease;
}
.ob-chev[data-open="true"] {
  transform: rotate(180deg);
}

/* Key-Value Definition Grid */
.ob-kv-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px 20px;
}
.ob-kv {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.ob-kv[data-span="2"] { grid-column: span 2; }
.ob-kv[data-span="4"] { grid-column: 1 / -1; }

.ob-kv-label {
  font-size: 11px;
  font-weight: 680;
  text-transform: uppercase;
  letter-spacing: 0.045em;
  color: var(--text-tertiary);
}
.ob-kv-val {
  font-size: 13.75px;
  font-weight: 560;
  color: var(--text-primary);
  line-height: 1.4;
  word-break: break-word;
}
.ob-kv-val[data-empty="true"] {
  color: var(--text-tertiary);
  font-weight: 450;
}
.ob-kv-val[data-accent="true"] {
  color: var(--accent);
  font-weight: 650;
}
.ob-kv-link {
  color: var(--accent);
  text-decoration: none;
  font-weight: 600;
}
.ob-kv-link:hover {
  text-decoration: underline;
}

/* Tag Rows */
.ob-tags-wrap {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 20px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px dashed var(--mp-line);
}
.ob-tag-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

/* Attached Medical Docs */
.ob-docs {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px dashed var(--mp-line);
}
.ob-docs-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ob-doc-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 12px;
  border-radius: 10px;
  background: var(--fill);
  border: 1px solid var(--mp-line);
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  transition: border-color 140ms ease, background 140ms ease;
}
.ob-doc-link:hover {
  border-color: var(--accent);
  color: var(--accent);
}

/* Custom Questions Q&A List */
.ob-qa-list {
  display: flex;
  flex-direction: column;
}
.ob-qa-row {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
  gap: 8px 20px;
  padding: 10px 0;
  border-bottom: 1px solid var(--mp-line);
  align-items: baseline;
}
.ob-qa-row:first-child { padding-top: 2px; }
.ob-qa-row:last-child { border-bottom: none; padding-bottom: 2px; }
.ob-qa-q {
  font-size: 13px;
  font-weight: 550;
  color: var(--text-secondary);
  line-height: 1.45;
}
.ob-qa-num {
  color: var(--text-tertiary);
  font-weight: 650;
  margin-right: 3px;
}
.ob-qa-a {
  font-size: 13.75px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.45;
  word-break: break-word;
}

@media (max-width: 960px) {
  .ob-kv-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ob-tags-wrap { grid-template-columns: 1fr; }
  .ob-strip { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 600px) {
  .ob-head { padding: 14px 16px; }
  .ob-sec  { padding: 15px 16px; }
  .ob-stat { padding: 11px 14px; }
  .ob-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ob-kv-grid { grid-template-columns: 1fr; gap: 12px; }
  .ob-kv[data-span="2"],
  .ob-kv[data-span="4"] { grid-column: auto; }
  .ob-qa-row { grid-template-columns: 1fr; gap: 3px; }
}
`;
