export type FeedbackCategory =
  | "facility"
  | "equipment"
  | "trainers"
  | "classes"
  | "billing"
  | "general";

export type FeedbackStatus = "open" | "under_review" | "resolved";

export type FeedbackEntry = {
  id: string;
  member_id: string;
  member_name: string;
  rating: number; // 1 to 5
  category: FeedbackCategory;
  comments: string;
  status: FeedbackStatus;
  created_at: string;
  resolved_at?: string;
  resolution_note?: string;
  source?: "staff_log" | "member_request" | "member_app";
  request_id?: string;
};

export type FeedbackAudienceType = "single" | "multiple" | "active" | "all";

export type FeedbackChannel = "link" | "whatsapp" | "chat" | "app_notification";

export type FeedbackRecipient = {
  member_id: string;
  member_name: string;
  phone: string | null;
  whatsapp_number: string | null;
  token: string;
  status: "pending" | "submitted";
  sent_at: string;
  submitted_at?: string;
  feedback_id?: string;
  rating?: number;
  last_reminded_at?: string;
};

export type FeedbackRequest = {
  id: string;
  title: string;
  message: string;
  category: FeedbackCategory;
  audience_type: FeedbackAudienceType;
  channels: FeedbackChannel[];
  created_at: string;
  created_by?: string;
  recipients: FeedbackRecipient[];
};

export const FEEDBACK_CATEGORIES: Record<FeedbackCategory, string> = {
  facility: "Facility & Cleanliness",
  equipment: "Gym Equipment",
  trainers: "Trainers & Coaching",
  classes: "Group Classes",
  billing: "Billing & Reception",
  general: "General Atmosphere",
};

export function isFeedbackCategory(value: unknown): value is FeedbackCategory {
  return typeof value === "string" && value in FEEDBACK_CATEGORIES;
}

export function buildFeedbackMessage(
  template: string,
  memberName: string,
  link: string,
  gymName?: string
): string {
  const firstName = memberName.trim().split(/\s+/)[0] || memberName || "there";
  let text = template
    .replace(/\{member_name\}/g, memberName)
    .replace(/\{first_name\}/g, firstName)
    .replace(/\{gym_name\}/g, gymName || "our gym");

  if (text.includes("{link}")) {
    text = text.replace(/\{link\}/g, link);
  } else {
    text = `${text.trim()}\n\nShare your feedback here: ${link}`;
  }
  return text.trim();
}

export function formatWhatsAppHref(rawPhone: string | null | undefined, message?: string): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${normalized}${message ? `?text=${encodeURIComponent(message)}` : ""}`;
}
