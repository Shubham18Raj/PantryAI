const { z } = require("zod");
const User = require("../models/User");
const Recipe = require("../models/Recipe");

// Reuse canonical enum definitions from User and Recipe models.
const DIET_OPTIONS =
  User.schema.path("preferences")?.schema?.path("diet")?.embeddedSchemaType
    ?.enumValues;

const RECIPE_CATEGORIES = Recipe.schema
  .path("category")
  ?.enumValues?.filter((value) => typeof value === "string");

const RECIPE_DIFFICULTIES = Recipe.schema.path("difficulty")?.enumValues;

if (!Array.isArray(DIET_OPTIONS) || DIET_OPTIONS.length === 0) {
  throw new Error(
    "Unable to load diet enum values from User.preferences.diet schema."
  );
}

if (!Array.isArray(RECIPE_CATEGORIES) || RECIPE_CATEGORIES.length === 0) {
  throw new Error(
    "Unable to load category enum values from Recipe.category schema."
  );
}

if (!Array.isArray(RECIPE_DIFFICULTIES) || RECIPE_DIFFICULTIES.length === 0) {
  throw new Error(
    "Unable to load difficulty enum values from Recipe.difficulty schema."
  );
}

const RECIPE_SORT_OPTIONS = Object.freeze(["newest", "cookingTime", "name"]);

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const MAX_PAGE = 1000;
const MAX_LIMIT = 50;
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 12;
const MAX_COOKING_TIME = 1440;
const MAX_EXCLUDE_ALLERGENS = 20;
const DEFAULT_EXPIRING_SOON_DAYS = 7;
const MAX_EXPIRING_SOON_DAYS = 90;

const dedupe = (items) => [...new Set(items)];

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

const isValidHttpUrl = (value) => {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
};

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

const excludeAllergensQuerySchema = z
  .string({ error: "excludeAllergens must be a comma-separated string." })
  .trim()
  .min(1, "excludeAllergens cannot be empty.")
  .transform((value) => value.split(",").map((entry) => entry.trim().toLowerCase()))
  .superRefine((entries, ctx) => {
    if (entries.length > MAX_EXCLUDE_ALLERGENS) {
      ctx.addIssue({
        code: "custom",
        message: `excludeAllergens cannot contain more than ${MAX_EXCLUDE_ALLERGENS} entries.`,
      });
    }

    entries.forEach((entry, index) => {
      if (entry.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "excludeAllergens cannot contain empty entries.",
          path: [index],
        });
      } else if (entry.length < 2 || entry.length > 40) {
        ctx.addIssue({
          code: "custom",
          message: "Each excluded allergen must be between 2 and 40 characters.",
          path: [index],
        });
      }
    });
  })
  .transform(dedupe)
  .optional();

const baseRecipeFilterFields = {
  cuisine: z
    .string({ error: "cuisine must be a string." })
    .trim()
    .toLowerCase()
    .min(2, "cuisine must be at least 2 characters.")
    .max(50, "cuisine cannot exceed 50 characters.")
    .optional(),
  category: z
    .string({ error: "category must be a string." })
    .trim()
    .toLowerCase()
    .pipe(z.enum(RECIPE_CATEGORIES, { error: "Invalid recipe category." }))
    .optional(),
  diet: z
    .string({ error: "diet must be a string." })
    .trim()
    .toLowerCase()
    .pipe(z.enum(DIET_OPTIONS, { error: "Invalid dietary preference value." }))
    .optional(),
  difficulty: z
    .string({ error: "difficulty must be a string." })
    .trim()
    .toLowerCase()
    .pipe(z.enum(RECIPE_DIFFICULTIES, { error: "Invalid recipe difficulty." }))
    .optional(),
  maxCookingTime: strictIntQuerySchema({
    label: "maxCookingTime",
    min: 0,
    max: MAX_COOKING_TIME,
  }),
  excludeAllergens: excludeAllergensQuerySchema,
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
    .pipe(z.enum(RECIPE_SORT_OPTIONS, { error: "Invalid sort option." }))
    .default("newest"),
};

const listRecipesQuerySchema = z.strictObject({
  ...baseRecipeFilterFields,
});

const searchRecipesQuerySchema = z.strictObject({
  q: z
    .string({ error: "Search query q is required." })
    .trim()
    .min(1, "Search query q must be at least 1 character.")
    .max(100, "Search query q cannot exceed 100 characters."),
  ...baseRecipeFilterFields,
});

const { sort: _unusedSort, ...recommendFilterFields } = baseRecipeFilterFields;

const recommendRecipesQuerySchema = z.strictObject({
  ...recommendFilterFields,
  expiringSoonDays: strictIntQuerySchema({
    label: "expiringSoonDays",
    min: 1,
    max: MAX_EXPIRING_SOON_DAYS,
    defaultValue: DEFAULT_EXPIRING_SOON_DAYS,
  }),
  onlyCookable: booleanQuerySchema("onlyCookable", false),
  usePreferences: booleanQuerySchema("usePreferences", true),
});

const objectIdStringSchema = (label) =>
  z
    .string({ error: `${label} must be a string.` })
    .trim()
    .regex(OBJECT_ID_REGEX, `Invalid ${label}.`);

const recipeIdParamSchema = z.strictObject({
  id: objectIdStringSchema("recipe ID"),
});

const optionalNullableHttpUrlSchema = (label) =>
  z
    .string({ error: `${label} must be a string.` })
    .trim()
    .max(500, `${label} cannot exceed 500 characters.`)
    .refine(isValidHttpUrl, `${label} must be a valid HTTP or HTTPS URL.`)
    .nullable()
    .default(null);

const optionalNullableNonNegativeNumberSchema = (label) =>
  z
    .number({ error: `${label} must be a number.` })
    .finite(`${label} must be a finite number.`)
    .min(0, `${label} must be a non-negative number.`)
    .nullable()
    .default(null);

const seedIngredientSchema = z.strictObject({
  ingredientId: objectIdStringSchema("ingredientId").nullable().default(null),
  name: z
    .string({ error: "Ingredient name is required." })
    .trim()
    .toLowerCase()
    .min(1, "Ingredient name cannot be empty.")
    .max(100, "Ingredient name cannot exceed 100 characters."),
  quantity: z
    .number({ error: "Ingredient quantity must be a number." })
    .finite("Ingredient quantity must be a finite number.")
    .positive("Ingredient quantity must be a positive number.")
    .nullable()
    .default(null),
  unit: z
    .string({ error: "Ingredient unit must be a string." })
    .trim()
    .toLowerCase()
    .min(1, "Ingredient unit cannot be empty when provided.")
    .max(30, "Ingredient unit cannot exceed 30 characters.")
    .nullable()
    .default(null),
  notes: z
    .string({ error: "Ingredient notes must be a string." })
    .trim()
    .max(100, "Ingredient notes cannot exceed 100 characters.")
    .nullable()
    .default(null),
  required: z.boolean({ error: "required must be a boolean." }).default(true),
});

const seedNutritionSchema = z.strictObject({
  perServing: z.boolean({ error: "perServing must be a boolean." }).default(true),
  calories: optionalNullableNonNegativeNumberSchema("Calories"),
  protein: optionalNullableNonNegativeNumberSchema("Protein"),
  carbohydrates: optionalNullableNonNegativeNumberSchema("Carbohydrates"),
  fat: optionalNullableNonNegativeNumberSchema("Fat"),
  source: z
    .string({ error: "Nutrition source must be a string." })
    .trim()
    .max(120, "Nutrition source cannot exceed 120 characters.")
    .nullable()
    .default(null),
});

const seedSourceSchema = z.strictObject({
  name: z
    .string({ error: "Source name must be a string." })
    .trim()
    .max(120, "Source name cannot exceed 120 characters.")
    .nullable()
    .default(null),
  url: optionalNullableHttpUrlSchema("Source URL"),
  license: z
    .string({ error: "Source license must be a string." })
    .trim()
    .max(80, "Source license cannot exceed 80 characters.")
    .nullable()
    .default(null),
  attribution: z
    .string({ error: "Source attribution must be a string." })
    .trim()
    .max(300, "Source attribution cannot exceed 300 characters.")
    .nullable()
    .default(null),
});

const seedRecipeSchema = z.strictObject({
  slug: z
    .string({ error: "Recipe slug is required." })
    .trim()
    .toLowerCase()
    .min(2, "Recipe slug must be at least 2 characters.")
    .max(140, "Recipe slug cannot exceed 140 characters.")
    .regex(
      SLUG_REGEX,
      "Recipe slug must contain only lowercase letters, numbers, and single hyphens."
    ),
  name: z
    .string({ error: "Recipe name is required." })
    .trim()
    .min(2, "Recipe name must be at least 2 characters.")
    .max(120, "Recipe name cannot exceed 120 characters."),
  description: z
    .string({ error: "Recipe description is required." })
    .trim()
    .min(10, "Recipe description must be at least 10 characters.")
    .max(1000, "Recipe description cannot exceed 1000 characters."),
  category: z
    .string({ error: "Recipe category must be a string." })
    .trim()
    .toLowerCase()
    .pipe(z.enum(RECIPE_CATEGORIES, { error: "Invalid recipe category." }))
    .nullable()
    .default(null),
  cuisine: z
    .string({ error: "Recipe cuisine is required." })
    .trim()
    .toLowerCase()
    .min(2, "Recipe cuisine must be at least 2 characters.")
    .max(50, "Recipe cuisine cannot exceed 50 characters."),
  difficulty: z
    .string({ error: "Recipe difficulty is required." })
    .trim()
    .toLowerCase()
    .pipe(z.enum(RECIPE_DIFFICULTIES, { error: "Invalid recipe difficulty." })),
  prepTime: z
    .number({ error: "Preparation time must be a number." })
    .int("Preparation time must be an integer between 0 and 1440 minutes.")
    .min(0, "Preparation time must be an integer between 0 and 1440 minutes.")
    .max(
      MAX_COOKING_TIME,
      "Preparation time must be an integer between 0 and 1440 minutes."
    )
    .nullable()
    .default(null),
  cookingTime: z
    .number({ error: "Cooking time is required." })
    .int("Cooking time must be an integer between 0 and 1440 minutes.")
    .min(0, "Cooking time must be an integer between 0 and 1440 minutes.")
    .max(
      MAX_COOKING_TIME,
      "Cooking time must be an integer between 0 and 1440 minutes."
    ),
  servings: z
    .number({ error: "Servings count is required." })
    .int("Servings must be an integer between 1 and 50.")
    .min(1, "Servings must be an integer between 1 and 50.")
    .max(50, "Servings must be an integer between 1 and 50."),
  dietaryTags: z
    .array(
      z
        .string({ error: "Each dietary tag must be a string." })
        .trim()
        .toLowerCase()
        .pipe(z.enum(DIET_OPTIONS, { error: "Invalid dietary tag value." })),
      { error: "dietaryTags must be an array." }
    )
    .transform(dedupe)
    .refine(
      (items) => items.length <= DIET_OPTIONS.length,
      `dietaryTags cannot contain more than ${DIET_OPTIONS.length} unique entries.`
    )
    .default([]),
  allergens: z
    .array(
      z
        .string({ error: "Each allergen must be a string." })
        .trim()
        .toLowerCase()
        .min(2, "Each allergen must be at least 2 characters.")
        .max(40, "Each allergen cannot exceed 40 characters."),
      { error: "allergens must be an array." }
    )
    .transform(dedupe)
    .default([]),
  ingredients: z
    .array(seedIngredientSchema, { error: "ingredients must be an array." })
    .min(1, "Recipe must include between 1 and 100 ingredients.")
    .max(100, "Recipe must include between 1 and 100 ingredients."),
  instructions: z
    .array(
      z
        .string({ error: "Each instruction step must be a string." })
        .trim()
        .min(3, "Each instruction step must be at least 3 characters.")
        .max(1000, "Each instruction step cannot exceed 1000 characters."),
      { error: "instructions must be an array." }
    )
    .min(1, "Recipe must include between 1 and 50 instruction steps.")
    .max(50, "Recipe must include between 1 and 50 instruction steps."),
  nutrition: seedNutritionSchema.nullable().default(null),
  imageUrl: optionalNullableHttpUrlSchema("Image URL"),
  source: seedSourceSchema.nullable().default(null),
  createdBy: objectIdStringSchema("createdBy").nullable().default(null),
  isCurated: z.boolean({ error: "isCurated must be a boolean." }).default(true),
  isPublished: z
    .boolean({ error: "isPublished must be a boolean." })
    .default(true),
});

module.exports = {
  RECIPE_SORT_OPTIONS,
  listRecipesQuerySchema,
  searchRecipesQuerySchema,
  recommendRecipesQuerySchema,
  recipeIdParamSchema,
  seedRecipeSchema,
};
