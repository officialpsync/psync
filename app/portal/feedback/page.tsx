"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  MessageSquareHeart,
  Send,
  Star,
} from "lucide-react";
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from "@/lib/feedback";

type PortalFeedbackPayload = {
  orgName: string;
  memberName: string;
  request: {
    id: string;
    title: string;
    message: string;
    category: FeedbackCategory;
    created_at: string;
  };
  recipient: {
    member_id: string;
    status: "pending" | "submitted";
    submitted_at: string | null;
    rating: number | null;
  };
};

const RATING_LABELS: Record<number, string> = {
  1: "Needs improvement",
  2: "Below expectations",
  3: "Okay",
  4: "Good experience",
  5: "Excellent!",
};

export default function PortalFeedbackPage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg)",
          }}
        >
          <Loader2 size={28} className="ps-spin" style={{ color: "var(--accent)" }} />
        </div>
      }
    >
      <PortalFeedbackForm />
    </Suspense>
  );
}

function PortalFeedbackForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [payload, setPayload] = useState<PortalFeedbackPayload | null>(null);

  const [rating, setRating] = useState(5);
  const [hoveredRating, setHoveredRating] = useState<number | null>(null);
  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [comments, setComments] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;

    async function fetchRequest() {
      if (!token) {
        setLoadError("No feedback link token provided.");
        setLoading(false);
        return;
      }

      setLoading(true);
      setLoadError("");
      try {
        const res = await fetch(`/api/portal/feedback?token=${encodeURIComponent(token)}`);
        const data = await res.json();
        if (!active) return;

        if (!res.ok) {
          setLoadError(data?.error || "This feedback link is invalid or expired.");
        } else {
          setPayload(data as PortalFeedbackPayload);
          if (data?.request?.category) {
            setCategory(data.request.category);
          }
          if (data?.recipient?.status === "submitted") {
            setSubmitted(true);
            if (typeof data.recipient.rating === "number") {
              setRating(data.recipient.rating);
            }
          }
        }
      } catch {
        if (active) {
          setLoadError("Unable to reach the server. Please try again.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    fetchRequest();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!comments.trim()) {
      setSubmitError("Please share a few words before submitting.");
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    try {
      const res = await fetch("/api/portal/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          rating,
          category,
          comments: comments.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data?.error || "Could not submit feedback.");
        return;
      }
      setSubmitted(true);
    } catch {
      setSubmitError("Network error while submitting feedback. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const activeStars = hoveredRating ?? rating;
  const firstName = payload?.memberName?.trim().split(/\s+/)[0] || "Member";

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--bg)",
        color: "var(--text-primary)",
        padding: "28px 16px 48px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 520,
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 16,
          boxShadow: "var(--shadow-md)",
          overflow: "hidden",
        }}
      >
        {loading ? (
          <div style={{ padding: "56px 24px", textAlign: "center" }}>
            <Loader2 size={28} className="ps-spin" style={{ color: "var(--accent)", margin: "0 auto 12px" }} />
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
              Loading your feedback request...
            </p>
          </div>
        ) : loadError ? (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                background: "var(--red-dim)",
                color: "var(--red)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 14,
              }}
            >
              <AlertTriangle size={22} />
            </div>
            <h1 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 700 }}>Feedback Link Unavailable</h1>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {loadError}
            </p>
          </div>
        ) : submitted && payload ? (
          <div style={{ padding: "44px 28px", textAlign: "center" }}>
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                background: "var(--green-dim)",
                color: "var(--green)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 14,
              }}
            >
              <CheckCircle2 size={26} />
            </div>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-tertiary)", marginBottom: 4 }}>
              {payload.orgName}
            </div>
            <h1 style={{ margin: "0 0 8px", fontSize: 22, fontWeight: 700 }}>
              Thank you, {firstName}!
            </h1>
            <p style={{ margin: "0 auto 18px", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.55, maxWidth: 380 }}>
              Your {rating}-star feedback has been shared with the team. We genuinely appreciate you helping us improve.
            </p>
            <div style={{ display: "inline-flex", gap: 4, padding: "8px 14px", borderRadius: 999, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
              {[1, 2, 3, 4, 5].map((s) => (
                <Star
                  key={s}
                  size={18}
                  fill={s <= rating ? "var(--amber-fill)" : "none"}
                  color={s <= rating ? "var(--amber-fill)" : "var(--text-tertiary)"}
                />
              ))}
            </div>
          </div>
        ) : payload ? (
          <>
            <div
              style={{
                padding: "20px 24px",
                borderBottom: "1px solid var(--border)",
                background: "var(--surface-2)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 8 }}>
                <Building2 size={14} style={{ color: "var(--accent)" }} />
                <span>{payload.orgName}</span>
              </div>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: "var(--accent-dim)",
                    color: "var(--accent)",
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                  }}
                >
                  <MessageSquareHeart size={18} />
                </div>
                <div>
                  <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, lineHeight: 1.25 }}>
                    {payload.request.title}
                  </h1>
                  <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
                    Hi {firstName} — {payload.request.message}
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSubmit} style={{ padding: "22px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                  How would you rate your experience?
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setRating(s)}
                      onMouseEnter={() => setHoveredRating(s)}
                      onMouseLeave={() => setHoveredRating(null)}
                      aria-label={`Rate ${s} star${s > 1 ? "s" : ""}`}
                      style={{
                        background: "var(--surface-2)",
                        border: s <= activeStars ? "1px solid var(--amber-fill)" : "1px solid var(--border)",
                        borderRadius: 10,
                        width: 44,
                        height: 44,
                        display: "grid",
                        placeItems: "center",
                        cursor: "pointer",
                      }}
                    >
                      <Star
                        size={22}
                        fill={s <= activeStars ? "var(--amber-fill)" : "none"}
                        color={s <= activeStars ? "var(--amber-fill)" : "var(--text-tertiary)"}
                      />
                    </button>
                  ))}
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--amber)", marginLeft: 6 }}>
                    {RATING_LABELS[activeStars]}
                  </span>
                </div>
              </div>

              <div>
                <label htmlFor="portal-fb-category" style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Feedback Topic
                </label>
                <select
                  id="portal-fb-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                  style={{
                    width: "100%",
                    height: 40,
                    padding: "0 12px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text-primary)",
                    fontSize: 13.5,
                    outline: "none",
                  }}
                >
                  {Object.entries(FEEDBACK_CATEGORIES).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="portal-fb-comments" style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  Your Feedback
                </label>
                <textarea
                  id="portal-fb-comments"
                  rows={4}
                  value={comments}
                  onChange={(e) => {
                    setComments(e.target.value);
                    if (submitError) setSubmitError("");
                  }}
                  placeholder="Share what went well or anything we can make better..."
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text-primary)",
                    fontSize: 13.5,
                    lineHeight: 1.5,
                    outline: "none",
                    resize: "vertical",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              {submitError && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "var(--red-dim)",
                    color: "var(--red)",
                    fontSize: 13,
                    fontWeight: 500,
                  }}
                >
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  height: 42,
                  borderRadius: 10,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--accent-fg)",
                  fontSize: 14,
                  fontWeight: 600,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  cursor: submitting ? "not-allowed" : "pointer",
                  opacity: submitting ? 0.7 : 1,
                }}
              >
                {submitting ? <Loader2 size={16} className="ps-spin" /> : <Send size={15} />}
                <span>{submitting ? "Submitting..." : "Submit Feedback"}</span>
              </button>
            </form>
          </>
        ) : null}
      </div>
    </div>
  );
}
