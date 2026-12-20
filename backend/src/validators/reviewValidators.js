const { z } = require("zod");

const REVIEW_SORT_OPTIONS = Object.freeze([
  "newest",
  "oldest",
  "highest",
  "lowest",
]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const DEFAULT_PAGE = 1;
const MAX_PAGE = 1000;
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;
const MIN_RATING = 1;
const MAX_RATING = 5;
const MAX_COMMENT_LENGTH = 1000;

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

const ratingSchema = z
  .number({
    error: `Rating must be an integer between ${MIN_RATING} and ${MAX_RATING}.`,
  })
  .int(`Rating must be an integer between ${MIN_RATING} and ${MAX_RATING}.`)
  .min(
    MIN_RATING,
    `Rating must be an integer between ${MIN_RATING} and ${MAX_RATING}.`
  )
  .max(
    MAX_RATING,
    `Rating must be an integer between ${MIN_RATING} and ${MAX_RATING}.`
  );

const commentSchema = z
  .string({ error: "Comment must be a string." })
  .trim()
  .max(
    MAX_COMMENT_LENGTH,
    `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters.`
  )
  .transform((value) => (value.length === 0 ? null : value))
  .nullable();

const reviewRecipeIdParamSchema = z.strictObject({
  recipeId: objectIdStringSchema("recipe ID"),
});

const reviewIdParamSchema = z.strictObject({
  id: objectIdStringSchema("review ID"),
});

const listReviewsQuerySchema = z.strictObject({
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
    .pipe(z.enum(REVIEW_SORT_OPTIONS, { error: "Invalid sort option." }))
    .default("newest"),
});

const createReviewBodySchema = z.strictObject({
  rating: ratingSchema,
  comment: commentSchema.optional().default(null),
});

const updateReviewBodySchema = z
  .strictObject({
    rating: ratingSchema.optional(),
    comment: commentSchema.optional(),
  })
  .refine(
    (data) => data.rating !== undefined || data.comment !== undefined,
    {
      message: "At least one field (rating or comment) must be provided.",
    }
  );

module.exports = {
  REVIEW_SORT_OPTIONS,
  reviewRecipeIdParamSchema,
  reviewIdParamSchema,
  listReviewsQuerySchema,
  createReviewBodySchema,
  updateReviewBodySchema,
};
