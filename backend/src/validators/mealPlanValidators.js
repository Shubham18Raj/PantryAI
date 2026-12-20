const { z } = require("zod");
const MealPlan = require("../models/MealPlan");
const { toUtcStartOfDay } = require("../utils/pantryStatus");

const MEAL_TYPES = MealPlan.schema
  .path("meals")
  ?.schema?.path("mealType")?.enumValues;

const MEAL_STATUSES = MealPlan.schema
  .path("meals")
  ?.schema?.path("status")?.enumValues;

if (!Array.isArray(MEAL_TYPES) || MEAL_TYPES.length === 0) {
  throw new Error(
    "Unable to load mealType enum values from MealPlan.meals.mealType schema."
  );
}

if (!Array.isArray(MEAL_STATUSES) || MEAL_STATUSES.length === 0) {
  throw new Error(
    "Unable to load status enum values from MealPlan.meals.status schema."
  );
}

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const MAX_PLAN_DAYS = 31;
const MAX_SERVINGS = 50;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_PAGE = 1;
const MAX_PAGE = 1000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;

const objectIdStringSchema = (label) =>
  z
    .string({ error: `${label} must be a string.` })
    .trim()
    .regex(OBJECT_ID_REGEX, `Invalid ${label}.`);

const strictIntQuerySchema = ({ label, min, max, defaultValue }) => {
  const base = z
    .string({ error: `${label} must be a valid integer.` })
    .trim()
    .regex(
      STRICT_NON_NEGATIVE_INT_REGEX,
      `${label} must be an integer between ${min} and ${max}.`
    )
    .transform((value) => Number(value))
    .refine(
      (value) => Number.isSafeInteger(value) && value >= min && value <= max,
      `${label} must be an integer between ${min} and ${max}.`
    );

  return defaultValue !== undefined ? base.default(defaultValue) : base.optional();
};

const booleanQuerySchema = (label, defaultValue) =>
  z
    .string({ error: `${label} must be "true" or "false".` })
    .trim()
    .transform((value, ctx) => {
      const normalized = value.toLowerCase();
      if (normalized === "true") return true;
      if (normalized === "false") return false;
      ctx.addIssue({
        code: "custom",
        message: `${label} must be "true" or "false".`,
      });
      return z.NEVER;
    })
    .default(defaultValue);

const strictUtcDateSchema = (label) =>
  z
    .string({
      error: `${label} must be a valid ISO date string (YYYY-MM-DD or ISO-8601).`,
    })
    .trim()
    .min(1, `${label} cannot be empty.`)
    .transform((value, ctx) => {
      const normalized = toUtcStartOfDay(value);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message: `${label} must be a valid calendar date in YYYY-MM-DD or ISO-8601 format.`,
        });
        return z.NEVER;
      }
      return normalized;
    });

const planNameSchema = z
  .string({ error: "name is required." })
  .trim()
  .min(1, "name cannot be empty.")
  .max(100, "name cannot exceed 100 characters.");

const mealTypeSchema = z
  .string({ error: "mealType is required." })
  .trim()
  .toLowerCase()
  .pipe(z.enum(MEAL_TYPES, { error: "Invalid meal type." }));

const mealStatusSchema = z
  .string({ error: "status must be a string." })
  .trim()
  .toLowerCase()
  .pipe(z.enum(MEAL_STATUSES, { error: "Invalid meal status." }));

const servingsSchema = z
  .number({ error: "servings must be a number." })
  .int("servings must be an integer between 1 and 50.")
  .min(1, "servings must be an integer between 1 and 50.")
  .max(MAX_SERVINGS, "servings must be an integer between 1 and 50.");

const nullableNotesSchema = z
  .string({ error: "notes must be a string or null." })
  .trim()
  .max(200, "notes cannot exceed 200 characters.")
  .nullable();

const getInclusiveDaySpan = (startDate, endDate) =>
  Math.round((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1;

const validateDateRange = (data, ctx) => {
  if (data.startDate === undefined || data.endDate === undefined) {
    return;
  }

  if (data.endDate.getTime() < data.startDate.getTime()) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "endDate must be on or after startDate.",
    });
    return;
  }

  if (getInclusiveDaySpan(data.startDate, data.endDate) > MAX_PLAN_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: `Meal plan duration cannot exceed ${MAX_PLAN_DAYS} inclusive calendar dates.`,
    });
  }
};

const createMealPlanSchema = z
  .strictObject({
    name: planNameSchema,
    startDate: strictUtcDateSchema("startDate"),
    endDate: strictUtcDateSchema("endDate"),
  })
  .superRefine(validateDateRange);

const updateMealPlanSchema = z
  .strictObject({
    name: planNameSchema.optional(),
    startDate: strictUtcDateSchema("startDate").optional(),
    endDate: strictUtcDateSchema("endDate").optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    "Provide at least one meal plan field to update."
  )
  .superRefine(validateDateRange);

const mealPlanIdParamSchema = z.strictObject({
  id: objectIdStringSchema("meal plan ID"),
});

const mealSlotParamsSchema = z.strictObject({
  id: objectIdStringSchema("meal plan ID"),
  mealId: objectIdStringSchema("meal ID"),
});

const addMealSchema = z.strictObject({
  date: strictUtcDateSchema("date"),
  mealType: mealTypeSchema,
  recipeId: objectIdStringSchema("recipeId"),
  servings: servingsSchema.optional(),
  notes: nullableNotesSchema.default(null),
});

const updateMealSchema = z
  .strictObject({
    date: strictUtcDateSchema("date").optional(),
    mealType: mealTypeSchema.optional(),
    servings: servingsSchema.optional(),
    status: mealStatusSchema.optional(),
    notes: nullableNotesSchema.optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    "Provide at least one meal field to update."
  );

const listMealPlansQuerySchema = z.strictObject({
  activeOn: strictUtcDateSchema("activeOn").optional(),
  page: strictIntQuerySchema({
    label: "page",
    min: 1,
    max: MAX_PAGE,
    defaultValue: DEFAULT_PAGE,
  }),
  limit: strictIntQuerySchema({
    label: "limit",
    min: 1,
    max: MAX_LIMIT,
    defaultValue: DEFAULT_LIMIT,
  }),
});

const shoppingListQuerySchema = z.strictObject({
  includeOptional: booleanQuerySchema("includeOptional", false),
});

module.exports = {
  createMealPlanSchema,
  updateMealPlanSchema,
  mealPlanIdParamSchema,
  mealSlotParamsSchema,
  addMealSchema,
  updateMealSchema,
  listMealPlansQuerySchema,
  shoppingListQuerySchema,
};
