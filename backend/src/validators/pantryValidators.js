const { z } = require("zod");
const Ingredient = require("../models/Ingredient");
const { normalizeUnit } = require("../utils/unitConversion");
const {
  DEFAULT_EXPIRING_SOON_DAYS,
  EXPIRY_STATUSES,
  toUtcStartOfDay,
} = require("../utils/pantryStatus");

const INGREDIENT_CATEGORIES =
  Ingredient.schema.path("category")?.enumValues;

if (!Array.isArray(INGREDIENT_CATEGORIES) || INGREDIENT_CATEGORIES.length === 0) {
  throw new Error(
    "Unable to load category enum values from Ingredient.category schema."
  );
}

const PANTRY_SORT_OPTIONS = Object.freeze(["updated", "expiry", "name"]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const MAX_PANTRY_QUANTITY = 1_000_000;
const DEFAULT_PAGE = 1;
const MAX_PAGE = 1000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const MAX_EXPIRING_DAYS = 90;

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

const booleanQuerySchema = (label) =>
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
    .optional();

const quantitySchema = z
  .number({ error: "quantity must be a number." })
  .finite("quantity must be a finite number.")
  .positive("quantity must be greater than 0.")
  .max(
    MAX_PANTRY_QUANTITY,
    "quantity cannot exceed 1,000,000."
  );

// Unit compatibility against the referenced Ingredient is checked in the service/API layer.
// Validators normalize only and never silently convert units.
const unitSchema = z
  .string({ error: "unit must be a string." })
  .transform(normalizeUnit)
  .pipe(
    z
      .string()
      .min(1, "unit cannot be empty.")
      .max(30, "unit cannot exceed 30 characters.")
  );

const expiryDateStringSchema = z
  .string({
    error: "expiryDate must be a valid ISO date string (YYYY-MM-DD or ISO-8601) or null.",
  })
  .trim()
  .min(1, "expiryDate cannot be empty.")
  .transform((value, ctx) => {
    const normalized = toUtcStartOfDay(value);
    if (!normalized) {
      ctx.addIssue({
        code: "custom",
        message: "expiryDate must be a valid calendar date in YYYY-MM-DD or ISO-8601 format.",
      });
      return z.NEVER;
    }
    return normalized;
  });

const nullableExpiryDateSchema = expiryDateStringSchema.nullable();

// Interpreted in the same unit as quantity; null disables low-stock alerts.
const nullableLowStockThresholdSchema = z
  .number({ error: "lowStockThreshold must be a number or null." })
  .finite("lowStockThreshold must be a finite number.")
  .min(0, "lowStockThreshold cannot be negative.")
  .nullable();

const nullableNotesSchema = z
  .string({ error: "notes must be a string or null." })
  .trim()
  .max(200, "notes cannot exceed 200 characters.")
  .nullable();

const pantryItemIdParamSchema = z.strictObject({
  id: objectIdStringSchema("pantry item ID"),
});

// userId and ownership fields are strictly rejected via z.strictObject.
const createPantryItemSchema = z.strictObject({
  ingredientId: objectIdStringSchema("ingredientId"),
  quantity: quantitySchema,
  unit: unitSchema,
  expiryDate: nullableExpiryDateSchema.default(null),
  lowStockThreshold: nullableLowStockThresholdSchema.default(null),
  notes: nullableNotesSchema.default(null),
});

// ingredientId and userId are immutable and strictly rejected on updates.
const updatePantryItemSchema = z
  .strictObject({
    quantity: quantitySchema.optional(),
    unit: unitSchema.optional(),
    expiryDate: nullableExpiryDateSchema.optional(),
    lowStockThreshold: nullableLowStockThresholdSchema.optional(),
    notes: nullableNotesSchema.optional(),
  })
  .refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    "Provide at least one pantry item field to update."
  );

const listPantryQuerySchema = z.strictObject({
  category: z
    .string({ error: "category must be a string." })
    .trim()
    .toLowerCase()
    .pipe(
      z.enum(INGREDIENT_CATEGORIES, { error: "Invalid ingredient category." })
    )
    .optional(),
  expiryStatus: z
    .string({ error: "expiryStatus must be a string." })
    .trim()
    .toLowerCase()
    .pipe(
      z.enum(EXPIRY_STATUSES, { error: "Invalid expiry status filter." })
    )
    .optional(),
  lowStock: booleanQuerySchema("lowStock"),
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
  sort: z
    .string({ error: "sort must be a string." })
    .trim()
    .pipe(z.enum(PANTRY_SORT_OPTIONS, { error: "Invalid sort option." }))
    .default("updated"),
});

const expiringPantryQuerySchema = z.strictObject({
  days: strictIntQuerySchema({
    label: "days",
    min: 1,
    max: MAX_EXPIRING_DAYS,
    defaultValue: DEFAULT_EXPIRING_SOON_DAYS,
  }),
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

module.exports = {
  PANTRY_SORT_OPTIONS,
  MAX_PANTRY_QUANTITY,
  pantryItemIdParamSchema,
  createPantryItemSchema,
  updatePantryItemSchema,
  listPantryQuerySchema,
  expiringPantryQuerySchema,
};
