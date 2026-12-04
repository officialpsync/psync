// lib/server/portalPlans.ts
// Normalizes active member_diet_plans records for consistent end-to-end sync
// across the Psync web portal and React Native mobile app.

export type NormalizedMealItem = {
  name: string;
  quantity?: string | number;
  unit?: string;
};

export type NormalizedDietMeal = {
  meal_type?: string;
  time?: string | null;
  name?: string;
  recipe_name?: string | null;
  meal_label?: string | null;
  portion?: string | null;
  calories_kcal: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  items?: NormalizedMealItem[];
  food_items?: Array<Record<string, unknown>>;
  ingredients?: Array<Record<string, unknown>>;
  alternates?: Array<Record<string, unknown>>;
  notes?: string | null;
};

export type NormalizedDietDay = {
  day_number: number;
  label: string;
  meals: NormalizedDietMeal[];
};

const WEEKDAY_ORDER = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

function cleanMealTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  return raw
    .replace(/\s*recipe$/i, "")
    .replace(/^recipe\s*[-–]\s*/i, "")
    .trim();
}

function mapDietMeal(raw: unknown): NormalizedDietMeal | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;

  let items: NormalizedMealItem[] | undefined = Array.isArray(m.items)
    ? (m.items as NormalizedMealItem[])
    : undefined;

  if (!items && Array.isArray(m.food_items) && m.food_items.length > 0) {
    items = (m.food_items as Array<Record<string, unknown>>).map((f) => ({
      name: String(f.food_name || f.name || "Food item"),
      quantity:
        f.natural_quantity != null
          ? String(f.natural_quantity)
          : f.quantity_grams != null
            ? Number(f.quantity_grams)
            : undefined,
      unit:
        f.natural_quantity != null
          ? undefined
          : f.quantity_grams != null
            ? "g"
            : undefined,
    }));
  } else if (!items && Array.isArray(m.ingredients) && m.ingredients.length > 0) {
    items = (m.ingredients as Array<Record<string, unknown>>).map((i) => ({
      name: String(i.ingredient_name || i.name || "Ingredient"),
      quantity: i.quantity_grams != null ? Number(i.quantity_grams) : undefined,
      unit: i.quantity_grams != null ? "g" : undefined,
    }));
  }

  const cal = Number(m.calories_kcal ?? m.calories ?? 0) || 0;
  const pro = Number(m.protein_g ?? 0) || 0;
  const carbs = Number(m.carbs_g ?? 0) || 0;
  const fat = Number(m.fat_g ?? 0) || 0;
  const title = cleanMealTitle(m.recipe_name || m.meal_label || m.name);

  return {
    ...(m as Record<string, unknown>),
    meal_type: typeof m.meal_type === "string" ? m.meal_type : undefined,
    time: typeof m.time === "string" ? m.time : null,
    name: title,
    recipe_name: typeof m.recipe_name === "string" ? m.recipe_name : null,
    meal_label: typeof m.meal_label === "string" ? m.meal_label : null,
    portion:
      typeof m.portion === "string"
        ? m.portion
        : typeof m.serving_size_description === "string"
          ? m.serving_size_description
          : null,
    items,
    calories_kcal: Math.round(cal),
    calories: Math.round(cal),
    protein_g: Math.round(pro),
    carbs_g: Math.round(carbs),
    fat_g: Math.round(fat),
    notes: typeof m.notes === "string" ? m.notes : null,
  };
}

function extractDaysFromPlanJson(
  planJson: Record<string, unknown> | null,
  rawMeals: unknown
): NormalizedDietDay[] {
  if (planJson) {
    if (Array.isArray(planJson.manual_days) && planJson.manual_days.length > 0) {
      return planJson.manual_days.map((day, idx) => {
        const d = (day || {}) as Record<string, unknown>;
        const rawList = Array.isArray(d.slots)
          ? d.slots
          : Array.isArray(d.meals)
            ? d.meals
            : [];
        const meals = rawList.map(mapDietMeal).filter((x): x is NormalizedDietMeal => x !== null);
        return {
          day_number: idx + 1,
          label: typeof d.day_name === "string" && d.day_name.trim() ? d.day_name : `Day ${idx + 1}`,
          meals,
        };
      });
    }

    if (Array.isArray(planJson.weekly_plan) && planJson.weekly_plan.length > 0) {
      return planJson.weekly_plan.map((day, idx) => {
        const d = (day || {}) as Record<string, unknown>;
        const rawList = Array.isArray(d.meals)
          ? d.meals
          : Array.isArray(d.slots)
            ? d.slots
            : [];
        const meals = rawList.map(mapDietMeal).filter((x): x is NormalizedDietMeal => x !== null);
        return {
          day_number: idx + 1,
          label: typeof d.day_name === "string" && d.day_name.trim() ? d.day_name : `Day ${idx + 1}`,
          meals,
        };
      });
    }

    if (planJson.weekly_plan && typeof planJson.weekly_plan === "object") {
      const wp = planJson.weekly_plan as Record<string, unknown>;
      const keys = Object.keys(wp).sort((a, b) => {
        const wa = WEEKDAY_ORDER.indexOf(a.toLowerCase());
        const wb = WEEKDAY_ORDER.indexOf(b.toLowerCase());
        if (wa !== -1 && wb !== -1) return wa - wb;
        const na = parseInt(a.replace(/\D/g, ""), 10);
        const nb = parseInt(b.replace(/\D/g, ""), 10);
        return (Number.isNaN(na) ? 0 : na) - (Number.isNaN(nb) ? 0 : nb);
      });

      const days: NormalizedDietDay[] = [];
      keys.forEach((k, idx) => {
        const dayObj = (wp[k] || {}) as Record<string, unknown>;
        const rawList = Array.isArray(dayObj.meals)
          ? dayObj.meals
          : Array.isArray(dayObj.slots)
            ? dayObj.slots
            : [];
        const meals = rawList.map(mapDietMeal).filter((x): x is NormalizedDietMeal => x !== null);
        days.push({
          day_number: idx + 1,
          label: k.replace(/_/g, " "),
          meals,
        });
      });
      if (days.length > 0) return days;
    }

    if (Array.isArray(planJson.meals) && planJson.meals.length > 0) {
      const meals = planJson.meals.map(mapDietMeal).filter((x): x is NormalizedDietMeal => x !== null);
      return [{ day_number: 1, label: "Day 1", meals }];
    }
  }

  if (Array.isArray(rawMeals) && rawMeals.length > 0) {
    const meals = rawMeals.map(mapDietMeal).filter((x): x is NormalizedDietMeal => x !== null);
    return [{ day_number: 1, label: "Day 1", meals }];
  }

  return [];
}

function computeActiveDayIndex(
  startDateStr: unknown,
  dayCount: number,
  now: Date = new Date()
): number {
  if (dayCount <= 1) return 0;
  if (typeof startDateStr === "string" && startDateStr.trim()) {
    const start = new Date(`${startDateStr.slice(0, 10)}T00:00:00`);
    if (!Number.isNaN(start.getTime())) {
      const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const diffDays = Math.floor((todayMidnight.getTime() - start.getTime()) / 86400000);
      if (diffDays >= 0) {
        return diffDays % dayCount;
      }
    }
  }
  return 0;
}

function derivePlanTitle(raw: Record<string, unknown>): string {
  if (typeof raw.plan_name === "string" && raw.plan_name.trim()) {
    return raw.plan_name.trim();
  }
  const mode = typeof raw.plan_mode === "string" ? raw.plan_mode.toLowerCase() : "";
  if (mode === "manual") return "Custom Nutrition Plan";
  if (mode === "protein_heavy") return "High-Protein Nutrition Plan";
  if (mode === "ingredient") return "Simple Foods Nutrition Plan";
  return "Daily Nutrition Plan";
}

export function normalizePortalDietPlan(
  raw: Record<string, unknown> | null | undefined,
  now: Date = new Date()
): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;

  let planJson: Record<string, unknown> | null = null;
  if (typeof raw.plan_json === "string") {
    try {
      planJson = JSON.parse(raw.plan_json) as Record<string, unknown>;
    } catch {
      planJson = null;
    }
  } else if (raw.plan_json && typeof raw.plan_json === "object") {
    planJson = raw.plan_json as Record<string, unknown>;
  }

  let rawMeals: unknown = raw.meals;
  if (typeof rawMeals === "string") {
    try {
      rawMeals = JSON.parse(rawMeals);
    } catch {
      rawMeals = undefined;
    }
  }

  const days = extractDaysFromPlanJson(planJson, rawMeals);
  const activeDayIndex = computeActiveDayIndex(raw.start_date ?? raw.valid_from, days.length, now);
  const activeDayMeals = days[activeDayIndex]?.meals ?? [];

  const summed = activeDayMeals.reduce(
    (acc, m) => ({
      cal: acc.cal + (Number(m.calories_kcal) || 0),
      pro: acc.pro + (Number(m.protein_g) || 0),
      carbs: acc.carbs + (Number(m.carbs_g) || 0),
      fat: acc.fat + (Number(m.fat_g) || 0),
    }),
    { cal: 0, pro: 0, carbs: 0, fat: 0 }
  );

  const dayTotal = (planJson?.day_total || {}) as Record<string, unknown>;
  const dailyCalories =
    Number(raw.daily_calories ?? raw.target_kcal ?? dayTotal.calories) || Math.round(summed.cal);
  const dailyProtein =
    Number(raw.daily_protein_g ?? raw.target_protein_g ?? dayTotal.protein_g) || Math.round(summed.pro);
  const dailyCarbs =
    Number(raw.daily_carbs_g ?? raw.target_carbs_g ?? dayTotal.carbs_g) || Math.round(summed.carbs);
  const dailyFat =
    Number(raw.daily_fat_g ?? raw.target_fat_g ?? dayTotal.fat_g) || Math.round(summed.fat);

  const guidelines = Array.isArray(planJson?.general_guidelines)
    ? (planJson.general_guidelines as string[])
    : [];

  return {
    ...raw,
    plan_json: planJson ?? raw.plan_json ?? null,
    plan_name: derivePlanTitle(raw),
    days,
    active_day_index: activeDayIndex,
    meals: activeDayMeals,
    daily_calories: dailyCalories,
    daily_protein_g: dailyProtein,
    daily_carbs_g: dailyCarbs,
    daily_fat_g: dailyFat,
    general_guidelines: guidelines,
  };
}
