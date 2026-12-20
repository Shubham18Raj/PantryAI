const { z } = require("zod");

const FAVORITE_SORT_OPTIONS = Object.freeze(["newest", "oldest"]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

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

const favoriteRecipeIdParamSchema = z.strictObject({
  recipeId: objectIdStringSchema("recipe ID"),
});

const listFavoritesQuerySchema = z.strictObject({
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
    .pipe(z.enum(FAVORITE_SORT_OPTIONS, { error: "Invalid sort option." }))
    .default("newest"),
});

module.exports = {
  FAVORITE_SORT_OPTIONS,
  favoriteRecipeIdParamSchema,
  listFavoritesQuerySchema,
};
