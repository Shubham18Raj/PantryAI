const { z } = require("zod");
const User = require("../models/User");
const { CANONICAL_ALLERGENS } = require("../utils/allergenNormalization");

// Single source of truth: reuse User.preferences.diet enum values.
const DIET_OPTIONS =
  User.schema.path("preferences")?.schema?.path("diet")?.embeddedSchemaType
    ?.enumValues;

if (!Array.isArray(DIET_OPTIONS) || DIET_OPTIONS.length === 0) {
  throw new Error(
    "Unable to load diet enum values from User.preferences.diet schema."
  );
}

const RATIO_CONFIDENCE_OPTIONS = Object.freeze([
  "exact",
  "approximate",
  "depends_on_recipe",
]);

const SUBSTITUTION_CONTEXT_OPTIONS = Object.freeze([
  "general",
  "baking",
  "sauteing",
  "roasting",
  "frying",
  "stir-fry",
  "boiling",
  "simmering",
  "soup",
  "curry",
  "sauce",
  "salad",
  "dressing",
  "marinade",
  "beverage",
  "dessert",
  "breakfast",
  "bowl",
  "side",
  "thickening",
  "spread",
  "topping",
  "garnish",
  "whipping",
  "scrambling",
  "omelet",
  "raw",
  "breading",
]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

const normalizeText = (value) => value.trim().toLowerCase().replace(/\s+/g, " ");

const hasDuplicates = (items) => new Set(items).size !== items.length;

const normalizedNameSchema = z
  .string({ error: "Normalized ingredient name must be a string." })
  .transform(normalizeText)
  .pipe(
    z
      .string()
      .min(1, "Normalized ingredient name cannot be empty.")
      .max(80, "Normalized ingredient name cannot exceed 80 characters.")
  );

const positiveFiniteNumberSchema = (label) =>
  z
    .number({ error: `${label} must be a positive finite number.` })
    .refine(
      (value) => Number.isFinite(value) && value > 0 && value <= 1_000_000,
      `${label} must be a positive finite number up to 1,000,000.`
    );

const contextEnumSchema = z.enum(SUBSTITUTION_CONTEXT_OPTIONS, {
  error: "Invalid substitution cooking context.",
});

const substitutionRatioSchema = z.strictObject({
  sourceAmount: positiveFiniteNumberSchema("sourceAmount"),
  sourceUnit: z
    .string({ error: "sourceUnit must be a string." })
    .transform(normalizeText)
    .pipe(
      z
        .string()
        .min(1, "sourceUnit cannot be empty.")
        .max(30, "sourceUnit cannot exceed 30 characters.")
    ),
  targetAmount: positiveFiniteNumberSchema("targetAmount"),
  targetUnit: z
    .string({ error: "targetUnit must be a string." })
    .transform(normalizeText)
    .pipe(
      z
        .string()
        .min(1, "targetUnit cannot be empty.")
        .max(30, "targetUnit cannot exceed 30 characters.")
    ),
  confidence: z.enum(RATIO_CONFIDENCE_OPTIONS, {
    error: "confidence must be exact, approximate, or depends_on_recipe.",
  }),
  notes: z
    .string({ error: "Ratio notes must be a string." })
    .trim()
    .min(3, "Ratio notes must be at least 3 characters.")
    .max(240, "Ratio notes cannot exceed 240 characters."),
});

const substitutionCandidateSchema = z
  .strictObject({
    targetNormalizedName: normalizedNameSchema,
    contexts: z
      .array(contextEnumSchema, { error: "contexts must be an array." })
      .min(1, "At least one compatible context is required.")
      .max(15, "contexts cannot contain more than 15 entries.")
      .refine((items) => !hasDuplicates(items), "contexts cannot contain duplicates."),
    excludedContexts: z
      .array(contextEnumSchema, { error: "excludedContexts must be an array." })
      .max(15, "excludedContexts cannot contain more than 15 entries.")
      .refine(
        (items) => !hasDuplicates(items),
        "excludedContexts cannot contain duplicates."
      )
      .default([]),
    ratio: substitutionRatioSchema.nullable(),
    // Explicit canonical allergen declaration required — no default masking missing data.
    verifiedAllergens: z
      .array(
        z.enum(CANONICAL_ALLERGENS, {
          error: "verifiedAllergens entries must be canonical allergen tokens.",
        }),
        { error: "verifiedAllergens must be an array." }
      )
      .max(
        CANONICAL_ALLERGENS.length,
        `verifiedAllergens cannot contain more than ${CANONICAL_ALLERGENS.length} entries.`
      )
      .refine(
        (items) => !hasDuplicates(items),
        "verifiedAllergens cannot contain duplicates."
      ),
    // Must be explicitly true; no default so unverified entries always fail validation.
    allergenMetadataVerified: z.literal(true, {
      error: "allergenMetadataVerified must be explicitly true for catalog entries.",
    }),
    compatibleDiets: z
      .array(
        z.enum(DIET_OPTIONS, {
          error: "compatibleDiets entries must match User diet enum values.",
        }),
        { error: "compatibleDiets must be an array." }
      )
      .min(1, "compatibleDiets must declare at least one compatible diet.")
      .max(
        DIET_OPTIONS.length,
        `compatibleDiets cannot contain more than ${DIET_OPTIONS.length} entries.`
      )
      .refine(
        (items) => !hasDuplicates(items),
        "compatibleDiets cannot contain duplicates."
      ),
    tasteDifference: z
      .string({ error: "tasteDifference must be a string." })
      .trim()
      .min(3, "tasteDifference must be at least 3 characters.")
      .max(240, "tasteDifference cannot exceed 240 characters."),
    textureDifference: z
      .string({ error: "textureDifference must be a string." })
      .trim()
      .min(3, "textureDifference must be at least 3 characters.")
      .max(240, "textureDifference cannot exceed 240 characters."),
    cookingAdjustment: z
      .string({ error: "cookingAdjustment must be a string." })
      .trim()
      .min(3, "cookingAdjustment must be at least 3 characters.")
      .max(240, "cookingAdjustment cannot exceed 240 characters."),
    baseCompatibilityScore: z
      .number({ error: "baseCompatibilityScore must be an integer between 1 and 100." })
      .int("baseCompatibilityScore must be an integer between 1 and 100.")
      .min(1, "baseCompatibilityScore must be an integer between 1 and 100.")
      .max(100, "baseCompatibilityScore must be an integer between 1 and 100."),
  })
  .superRefine((candidate, ctx) => {
    const excludedSet = new Set(candidate.excludedContexts);
    for (const allowedContext of candidate.contexts) {
      if (excludedSet.has(allowedContext)) {
        ctx.addIssue({
          code: "custom",
          message: `Context "${allowedContext}" cannot appear in both contexts and excludedContexts.`,
          path: ["excludedContexts"],
        });
      }
    }
  });

const substitutionRuleSchema = z
  .strictObject({
    sourceNormalizedName: normalizedNameSchema,
    culinaryFunctions: z
      .array(
        z
          .string({ error: "Each culinary function must be a string." })
          .transform(normalizeText)
          .pipe(
            z
              .string()
              .min(2, "Each culinary function must be at least 2 characters.")
              .max(40, "Each culinary function cannot exceed 40 characters.")
          ),
        { error: "culinaryFunctions must be an array." }
      )
      .min(1, "At least one culinary function is required.")
      .max(10, "culinaryFunctions cannot contain more than 10 entries.")
      .refine(
        (items) => !hasDuplicates(items),
        "culinaryFunctions cannot contain duplicates."
      ),
    substitutes: z
      .array(substitutionCandidateSchema, {
        error: "substitutes must be an array.",
      })
      .min(1, "Each rule must define at least one substitute candidate.")
      .max(10, "Each rule cannot contain more than 10 substitute candidates."),
  })
  .superRefine((rule, ctx) => {
    const seenTargets = new Set();
    rule.substitutes.forEach((candidate, index) => {
      if (candidate.targetNormalizedName === rule.sourceNormalizedName) {
        ctx.addIssue({
          code: "custom",
          message: `Ingredient "${rule.sourceNormalizedName}" cannot substitute for itself.`,
          path: ["substitutes", index, "targetNormalizedName"],
        });
      }
      if (seenTargets.has(candidate.targetNormalizedName)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate substitute "${candidate.targetNormalizedName}" in rule "${rule.sourceNormalizedName}".`,
          path: ["substitutes", index, "targetNormalizedName"],
        });
      }
      seenTargets.add(candidate.targetNormalizedName);
    });
  });

const substitutionCatalogSchema = z
  .array(substitutionRuleSchema, {
    error: "Substitution catalog must be an array of rules.",
  })
  .min(1, "Substitution catalog cannot be empty.")
  .superRefine((rules, ctx) => {
    const seenSources = new Set();
    rules.forEach((rule, index) => {
      if (seenSources.has(rule.sourceNormalizedName)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate substitution rule for source "${rule.sourceNormalizedName}".`,
          path: [index, "sourceNormalizedName"],
        });
      }
      seenSources.add(rule.sourceNormalizedName);
    });
  });

const expiringSoonDaysQuerySchema = z
  .string({ error: "expiringSoonDays must be an integer between 1 and 30." })
  .trim()
  .regex(
    STRICT_NON_NEGATIVE_INT_REGEX,
    "expiringSoonDays must be an integer between 1 and 30."
  )
  .transform((value) => Number(value))
  .refine(
    (value) => Number.isSafeInteger(value) && value >= 1 && value <= 30,
    "expiringSoonDays must be an integer between 1 and 30."
  )
  .default(7);

const substitutionIngredientIdParamSchema = z.strictObject({
  id: z
    .string({ error: "Ingredient ID is required." })
    .trim()
    .regex(OBJECT_ID_REGEX, "Invalid ingredient ID."),
});

const recipeSubstitutionQuerySchema = z.strictObject({
  ingredient: z
    .string({ error: "ingredient query parameter is required." })
    .trim()
    .min(1, "ingredient query parameter cannot be empty.")
    .max(80, "ingredient query parameter cannot exceed 80 characters."),
  context: contextEnumSchema.optional(),
  expiringSoonDays: expiringSoonDaysQuerySchema,
});

const ingredientSubstitutionQuerySchema = z
  .strictObject({
    context: contextEnumSchema.default("general"),
    quantity: z
      .string({ error: "quantity must be a positive finite number." })
      .trim()
      .min(1, "quantity cannot be empty.")
      .transform((value, ctx) => {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000) {
          ctx.addIssue({
            code: "custom",
            message: "quantity must be a positive finite number up to 1,000,000.",
          });
          return z.NEVER;
        }
        return parsed;
      })
      .optional(),
    unit: z
      .string({ error: "unit must be a string." })
      .transform(normalizeText)
      .pipe(
        z
          .string()
          .min(1, "unit cannot be empty.")
          .max(30, "unit cannot exceed 30 characters.")
      )
      .optional(),
    expiringSoonDays: expiringSoonDaysQuerySchema,
  })
  .superRefine((query, ctx) => {
    const hasQty = query.quantity !== undefined;
    const hasUnit = query.unit !== undefined;
    if (hasQty !== hasUnit) {
      ctx.addIssue({
        code: "custom",
        message: "quantity and unit must be provided together.",
        path: [hasQty ? "unit" : "quantity"],
      });
    }
  });

module.exports = {
  DIET_OPTIONS,
  CANONICAL_ALLERGENS,
  RATIO_CONFIDENCE_OPTIONS,
  SUBSTITUTION_CONTEXT_OPTIONS,
  substitutionRatioSchema,
  substitutionCandidateSchema,
  substitutionRuleSchema,
  substitutionCatalogSchema,
  substitutionIngredientIdParamSchema,
  recipeSubstitutionQuerySchema,
  ingredientSubstitutionQuerySchema,
};
