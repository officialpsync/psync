export const rangeOptions = {
  week: { label: "7 Days", days: 7 },
  month: { label: "30 Days", days: 30 },
  quarter: { label: "90 Days", days: 90 },
  all: { label: "All Time" },
  custom: { label: "Custom" },
} as const;

export type DateSelection = { preset: Exclude<keyof typeof rangeOptions, "custom"> }
  | { preset: "custom"; start: string; end: string };

export type DateBounds = { start: string; until: string } | null;
const DAY = 86_400_000;
export const utcDay = (date: Date) => date.toISOString().split("T")[0];

function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && utcDay(date) === value;
}

export function validCustom(start: unknown, end: unknown) {
  return validDay(start) && validDay(end) && start <= end;
}

export function parseSelection(raw: string): DateSelection {
  try {
    const value = JSON.parse(raw);
    if (value?.preset === "custom" && validCustom(value.start, value.end)) return value;
    if (typeof value?.preset === "string" && value.preset !== "custom" && Object.hasOwn(rangeOptions, value.preset)) return { preset: value.preset };
  } catch { /* Missing or stale session preference. */ }
  return { preset: "month" };
}

// Reporting days use UTC. An exclusive upper bound includes the final database microsecond.
export function dateBounds(selection: DateSelection, today = new Date()): DateBounds {
  if (selection.preset === "all") return null;
  const end = selection.preset === "custom" ? selection.end : utcDay(today);
  const midnight = Date.parse(end + "T00:00:00Z");
  const start = selection.preset === "custom" ? selection.start : utcDay(new Date(midnight - (rangeOptions[selection.preset].days - 1) * DAY));
  return { start, until: utcDay(new Date(midnight + DAY)) };
}

export function previousPeriod(bounds: DateBounds): DateBounds {
  if (!bounds) return null;
  const duration = Date.parse(bounds.until) - Date.parse(bounds.start);
  return { start: utcDay(new Date(Date.parse(bounds.start) - duration)), until: bounds.start };
}

export function withinRange(value: string, bounds: DateBounds) {
  if (!bounds) return true;
  const instant = Date.parse(value);
  return instant >= Date.parse(bounds.start) && instant < Date.parse(bounds.until);
}

type Filterable<Q> = { filter(column: string, operator: string, value: string): Q };
export function withDateBounds<Q extends Filterable<Q>>(query: Q, column: string, bounds: DateBounds, dateOnly = false): Q {
  if (!bounds) return query;
  const suffix = dateOnly ? "" : "T00:00:00Z";
  return query.filter(column, "gte", bounds.start + suffix).filter(column, "lt", bounds.until + suffix);
}

// Older payments can have only a creation timestamp. Match the date the report displays.
export function withPaymentDateBounds<Q extends { or(expression: string): Q }>(query: Q, bounds: DateBounds): Q {
  if (!bounds) return query;
  const start = bounds.start + "T00:00:00Z";
  const until = bounds.until + "T00:00:00Z";
  return query.or([
    `and(paid_at.gte.${start},paid_at.lt.${until})`,
    `and(paid_at.is.null,created_at.gte.${start},created_at.lt.${until})`,
  ].join(","));
}

type PageResult<T> = { data: T[] | null; error: { message: string } | null };
type ReportQuery<T> = {
  order(column: string): ReportQuery<T>;
  range(from: number, to: number): PromiseLike<PageResult<T>>;
};

// Callers build a fresh tenant-scoped query for each page. A primary-key tiebreaker
// keeps pagination deterministic even when many records have the same event time.
export async function reportRows<T>(build: () => ReportQuery<T>, signal?: AbortSignal, primaryKey = "id") {
  const data = await readAllPages((from, to) => {
    signal?.throwIfAborted();
    return build().order(primaryKey).range(from, to);
  });
  return { data, error: null };
}

export async function readAllPages<T>(query: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  const size = 250;
  while (true) {
    const { data, error } = await query(rows.length, rows.length + size - 1);
    // PostgREST can return 416 when the final offset is exactly the result size.
    if (rows.length && error && typeof error === "object" && "code" in error && error.code === "PGRST103") return rows;
    if (error) throw error;
    if (!data?.length) return rows;
    rows.push(...data);
    // The server may enforce a smaller page size. Only exhaustion ends the scan.
  }
}
