const { z } = require("zod");
const Ingredient = require("../models/Ingredient");

// Reuse canonical category enum from Ingredient model.
const INGREDIENT_CATEGORIES =
  Ingredient.schema.path("category")?.enumValues;

if (!Array.isArray(INGREDIENT_CATEGORIES) || INGREDIENT_CATEGORIES.length === 0) {
  throw new Error(
    "Unable to load category enum values from Ingredient.category schema."
  );
}

const INGREDIENT_SORT_OPTIONS = Object.freeze(["name", "newest"]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const DEFAULT_PAGE = 1;
const MAX_PAGE = 1000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const MAX_SEARCH_LENGTH = 80;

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

const baseIngredientFilterFields = {
  category: z
    .string({ error: "category must be a string." })
    .trim()
    .toLowerCase()
    .pipe(
      z.enum(INGREDIENT_CATEGORIES, { error: "Invalid ingredient category." })
    )
    .optional(),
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
    .pipe(z.enum(INGREDIENT_SORT_OPTIONS, { error: "Invalid sort option." }))
    .default("name"),
};

const listIngredientsQuerySchema = z.strictObject({
  ...baseIngredientFilterFields,
});

const searchIngredientsQuerySchema = z.strictObject({
  q: z
    .string({ error: "Search query q is required." })
    .trim()
    .min(1, "Search query q must be at least 1 character.")
    .max(
      MAX_SEARCH_LENGTH,
      `Search query q cannot exceed ${MAX_SEARCH_LENGTH} characters.`
    ),
  ...baseIngredientFilterFields,
});

const ingredientIdParamSchema = z.strictObject({
  id: z
    .string({ error: "Ingredient ID is required." })
    .trim()
    .regex(OBJECT_ID_REGEX, "Invalid ingredient ID."),
});

module.exports = {
  INGREDIENT_SORT_OPTIONS,
  listIngredientsQuerySchema,
  searchIngredientsQuerySchema,
  ingredientIdParamSchema,
};
