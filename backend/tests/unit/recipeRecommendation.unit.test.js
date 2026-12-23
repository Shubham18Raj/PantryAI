const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  recommendRecipesQuerySchema,
} = require("../../src/validators/recipeValidators");
const {
  SCORE_WEIGHTS,
  buildRecommendationFilter,
  scoreRecommendation,
  compareRecommendations,
  rankRecipesWithContext,
} = require("../../src/services/recipeRecommendationService");

describe("Recipe recommendation unit tests", () => {
  const now = new Date("2026-12-20T12:00:00.000Z");

  const baseRecipe = (overrides = {}) => ({
    _id: "6765f1a2b3c4d5e6f7a8b9c0",
    slug: "test-dish",
    name: "Test Dish",
    description: "A simple test dish for scoring validation.",
    category: "dinner",
    cuisine: "indian",
    difficulty: "easy",
    prepTime: 10,
    cookingTime: 20,
    servings: 2,
    dietaryTags: ["vegan", "vegetarian"],
    allergens: [],
    imageUrl: null,
    isCurated: true,
    ...overrides,
  });

  it("exposes the approved scoring weights", () => {
    assert.deepEqual(SCORE_WEIGHTS, {
      AVAILABILITY_MULTIPLIER: 0.6,
      COOKABLE_BONUS: 25,
      EXPIRING_REQUIRED_BONUS: 10,
      EXPIRING_OPTIONAL_BONUS: 3,
      EXPIRING_BONUS_CAP: 25,
      CUISINE_PREFERENCE_BONUS: 5,
      MISSING_REQUIRED_PENALTY: 8,
      INSUFFICIENT_REQUIRED_PENALTY: 4,
      EXPIRED_REQUIRED_PENALTY: 6,
      UNIT_MISMATCH_REQUIRED_PENALTY: 2,
      AMBIGUOUS_REQUIRED_PENALTY: 2,
    });
  });

  it("validates recommendRecipesQuerySchema defaults, booleans, bounds, and rejects unknown keys", () => {
    const defaults = recommendRecipesQuerySchema.safeParse({});
    assert.equal(defaults.success, true);
    assert.deepEqual(defaults.data, {
      page: 1,
      limit: 12,
      expiringSoonDays: 7,
      onlyCookable: false,
      usePreferences: true,
    });

    const full = recommendRecipesQuerySchema.safeParse({
      cuisine: "  Indian ",
      category: "DINNER",
      diet: "vegetarian",
      difficulty: "easy",
      maxCookingTime: "30",
      excludeAllergens: "Peanuts, dairy",
      expiringSoonDays: "14",
      onlyCookable: "true",
      usePreferences: "false",
      page: "2",
      limit: "25",
    });
    assert.equal(full.success, true);
    assert.equal(full.data.expiringSoonDays, 14);
    assert.equal(full.data.onlyCookable, true);
    assert.equal(full.data.usePreferences, false);
    assert.deepEqual(full.data.excludeAllergens, ["peanuts", "dairy"]);

    for (const bad of [
      { expiringSoonDays: "0" },
      { expiringSoonDays: "91" },
      { onlyCookable: "yes" },
      { usePreferences: "0" },
      { sort: "score" },
      { page: "1001" },
      { limit: "51" },
      { unknown: "1" },
    ]) {
      assert.equal(
        recommendRecipesQuerySchema.safeParse(bad).success,
        false,
        `Expected rejection for ${JSON.stringify(bad)}`
      );
    }
  });

  it("always enforces saved allergies and intersects saved diet with query diet", () => {
    const preferences = {
      diet: ["vegan"],
      allergies: ["peanuts"],
      excludedIngredients: ["onion"],
      cuisines: ["indian"],
    };

    const withPrefs = buildRecommendationFilter(
      {
        diet: "vegetarian",
        excludeAllergens: ["dairy"],
        usePreferences: true,
      },
      preferences
    );
    assert.deepEqual(withPrefs.effectiveAllergens, ["peanuts", "dairy"]);
    assert.deepEqual(withPrefs.filter.allergens, { $nin: ["peanuts", "dairy"] });
    assert.deepEqual(withPrefs.filter.$and, [
      { dietaryTags: "vegan" },
      { dietaryTags: { $in: ["vegetarian", "vegan"] } },
    ]);
    assert.deepEqual(withPrefs.filter["ingredients.name"], { $nin: ["onion"] });

    // usePreferences=false disables diet & excludedIngredients, NEVER saved allergies
    const withoutPrefs = buildRecommendationFilter(
      { usePreferences: false },
      preferences
    );
    assert.deepEqual(withoutPrefs.effectiveAllergens, ["peanuts"]);
    assert.deepEqual(withoutPrefs.filter.allergens, { $nin: ["peanuts"] });
    assert.equal(withoutPrefs.filter.$and, undefined);
    assert.equal(withoutPrefs.filter["ingredients.name"], undefined);
  });

  it("excludes zero-required recipes and caps/deduplicates expiring pantry item bonuses", () => {
    const zeroReq = scoreRecommendation({
      recipe: baseRecipe(),
      availability: {
        isCookable: false,
        availabilityPercent: 0,
        summary: {
          requiredCount: 0,
          missingRequiredCount: 0,
          insufficientRequiredCount: 0,
          expiredRequiredCount: 0,
          unitMismatchRequiredCount: 0,
          ambiguousRequiredCount: 0,
        },
        ingredients: [],
      },
      preferredCuisines: new Set(["indian"]),
      expiringSoonDays: 7,
      now,
    });
    assert.equal(zeroReq, null);

    // 3 unique expiring required items + 1 optional sharing an already-counted item + 1 expired item
    // Raw expiry bonus = 3*10 = 30 -> capped at 25!
    const scored = scoreRecommendation({
      recipe: baseRecipe(),
      availability: {
        isCookable: true,
        availabilityPercent: 100,
        summary: {
          requiredCount: 3,
          optionalCount: 1,
          availableRequiredCount: 3,
          missingRequiredCount: 0,
          insufficientRequiredCount: 0,
          expiredRequiredCount: 0,
          unitMismatchRequiredCount: 0,
          ambiguousRequiredCount: 0,
          missingOptionalCount: 0,
        },
        ingredients: [
          {
            status: "available",
            required: true,
            pantryItem: { id: "p1", ingredientId: "i1", ingredientName: "Item 1", expiryDate: new Date("2026-12-21T00:00:00.000Z") },
          },
          {
            status: "available",
            required: false,
            pantryItem: { id: "p1", ingredientId: "i1", ingredientName: "Item 1", expiryDate: new Date("2026-12-21T00:00:00.000Z") },
          },
          {
            status: "available",
            required: true,
            pantryItem: { id: "p2", ingredientId: "i2", ingredientName: "Item 2", expiryDate: new Date("2026-12-22T00:00:00.000Z") },
          },
          {
            status: "available",
            required: true,
            pantryItem: { id: "p3", ingredientId: "i3", ingredientName: "Item 3", expiryDate: new Date("2026-12-23T00:00:00.000Z") },
          },
          {
            status: "expired",
            required: false,
            pantryItem: { id: "p4", ingredientId: "i4", ingredientName: "Item 4", expiryDate: new Date("2026-12-19T00:00:00.000Z") },
          },
        ],
      },
      preferredCuisines: new Set(["indian"]),
      expiringSoonDays: 7,
      now,
    });

    assert.equal(scored.recommendation.scoreBreakdown.availabilityScore, 60);
    assert.equal(scored.recommendation.scoreBreakdown.cookableBonus, 25);
    assert.equal(scored.recommendation.scoreBreakdown.expiryBonus, 25);
    assert.equal(scored.recommendation.scoreBreakdown.cuisinePreferenceBonus, 5);
    assert.equal(scored.recommendation.score, 115);
    assert.equal(scored.recommendation.expiringIngredientsUsed.length, 3);
  });

  it("applies exact penalties for missing, insufficient, expired, unit_mismatch, and ambiguous required lines", () => {
    const scored = scoreRecommendation({
      recipe: baseRecipe({ cuisine: "italian" }),
      availability: {
        isCookable: false,
        availabilityPercent: 0,
        summary: {
          requiredCount: 5,
          optionalCount: 0,
          availableRequiredCount: 0,
          missingRequiredCount: 1,
          insufficientRequiredCount: 1,
          expiredRequiredCount: 1,
          unitMismatchRequiredCount: 1,
          ambiguousRequiredCount: 1,
          missingOptionalCount: 0,
        },
        ingredients: [],
      },
      preferredCuisines: new Set(["indian"]),
      expiringSoonDays: 7,
      now,
    });

    assert.equal(scored.recommendation.scoreBreakdown.missingPenalty, 8);
    assert.equal(scored.recommendation.scoreBreakdown.insufficientPenalty, 4);
    assert.equal(scored.recommendation.scoreBreakdown.expiredPenalty, 6);
    assert.equal(scored.recommendation.scoreBreakdown.unitMismatchPenalty, 2);
    assert.equal(scored.recommendation.scoreBreakdown.ambiguousPenalty, 2);
    assert.equal(scored.recommendation.score, -22);
  });

  it("sorts deterministically across every tie-breaking level", () => {
    const entry = (id, name, cookingTime, missing, avail, cookable, score) => ({
      recipe: { id, name, cookingTime },
      recommendation: {
        score,
        isCookable: cookable,
        availabilityPercent: avail,
        summary: { missingRequiredCount: missing },
      },
    });

    const items = [
      entry("b", "Alpha", 20, 0, 100, true, 85),
      entry("a", "Alpha", 20, 0, 100, true, 85),
      entry("c", "Beta", 20, 0, 100, true, 85),
      entry("d", "Fast", 10, 0, 100, true, 85),
      entry("e", "FewMissing", 5, 1, 50, false, 85),
      entry("f", "HigherAvail", 5, 1, 60, false, 85),
      entry("g", "TopScore", 60, 0, 100, true, 90),
    ];

    items.sort(compareRecommendations);
    assert.deepEqual(
      items.map((x) => x.recipe.id),
      ["g", "d", "a", "b", "c", "f", "e"]
    );
  });

  it("rankRecipesWithContext enforces unconditional allergy exclusion, diet/excluded filtering, availability scoring, and pagination without DB access", () => {
    const potatoId = "6765f1a2b3c4d5e6f7a8b901";
    const peanutId = "6765f1a2b3c4d5e6f7a8b902";
    const pantryItems = [
      {
        _id: "6765f1a2b3c4d5e6f7a8b9a1",
        ingredientId: {
          _id: potatoId,
          name: "Potato",
          normalizedName: "potato",
          category: "vegetable",
          aliases: ["aloo"],
          unitType: "mass",
          canonicalUnit: "g",
          defaultUnit: "g",
          unitConversions: { kg: 1000 },
          allergens: [],
        },
        quantity: 500,
        unit: "g",
        expiryDate: new Date("2026-12-22T00:00:00.000Z"), // expiring_soon (2 days)
      },
    ];

    const candidateRecipes = [
      baseRecipe({
        _id: "6765f1a2b3c4d5e6f7a8b911",
        slug: "peanut-potato",
        name: "Peanut Potato",
        allergens: ["peanuts"],
        ingredients: [
          { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
          { ingredientId: peanutId, name: "peanuts", quantity: 50, unit: "g", required: true },
        ],
      }),
      baseRecipe({
        _id: "6765f1a2b3c4d5e6f7a8b912",
        slug: "cilantro-potato",
        name: "Cilantro Potato",
        ingredients: [
          { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
          { ingredientId: null, name: "cilantro", quantity: 10, unit: "g", required: false },
        ],
      }),
      baseRecipe({
        _id: "6765f1a2b3c4d5e6f7a8b913",
        slug: "jeera-aloo",
        name: "Jeera Aloo",
        cuisine: "indian",
        dietaryTags: ["vegan"],
        ingredients: [
          { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
        ],
      }),
      baseRecipe({
        _id: "6765f1a2b3c4d5e6f7a8b914",
        slug: "egg-potato",
        name: "Egg Potato",
        cuisine: "continental",
        dietaryTags: ["eggetarian"],
        ingredients: [
          { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
        ],
      }),
      baseRecipe({
        _id: "6765f1a2b3c4d5e6f7a8b915",
        slug: "draft-potato",
        name: "Draft Potato",
        isPublished: false,
        ingredients: [
          { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
        ],
      }),
    ];

    const preferences = {
      diet: ["vegetarian"],
      allergies: ["peanuts"],
      excludedIngredients: ["cilantro"],
      cuisines: ["indian"],
    };

    // With usePreferences=true: excludes peanuts, cilantro, eggetarian, and unpublished draft
    const withPrefs = rankRecipesWithContext({
      candidateRecipes,
      preferences,
      pantryItems,
      params: { page: 1, limit: 10, expiringSoonDays: 7, usePreferences: true },
      now,
    });
    assert.deepEqual(
      withPrefs.data.map((entry) => entry.recipe.slug),
      ["jeera-aloo"]
    );
    assert.equal(withPrefs.data[0].recommendation.isCookable, true);
    assert.equal(withPrefs.data[0].recommendation.scoreBreakdown.expiryBonus, 10);
    assert.equal(withPrefs.data[0].recommendation.scoreBreakdown.cuisinePreferenceBonus, 5);
    assert.deepEqual(withPrefs.meta, {
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
      expiringSoonDays: 7,
      preferencesApplied: true,
      effectiveAllergens: ["peanuts"],
    });

    // With usePreferences=false: allergies STILL unconditionally excluded, while excludedIngredients and diet are relaxed
    const withoutPrefs = rankRecipesWithContext({
      candidateRecipes,
      preferences,
      pantryItems,
      params: { page: 1, limit: 2, expiringSoonDays: 7, usePreferences: false },
      now,
    });
    const returnedSlugs = withoutPrefs.data.map((entry) => entry.recipe.slug);
    assert.equal(returnedSlugs.includes("peanut-potato"), false);
    assert.equal(returnedSlugs.includes("draft-potato"), false);
    assert.equal(withoutPrefs.meta.total, 3);
    assert.equal(withoutPrefs.meta.totalPages, 2);
    assert.equal(withoutPrefs.meta.preferencesApplied, false);
    assert.deepEqual(withoutPrefs.meta.effectiveAllergens, ["peanuts"]);
    assert.equal(withoutPrefs.data.length, 2);

    // onlyCookable + maxCookingTime filtering
    const cookableFast = rankRecipesWithContext({
      candidateRecipes,
      preferences,
      pantryItems,
      params: {
        page: 1,
        limit: 10,
        maxCookingTime: 10,
        onlyCookable: true,
        usePreferences: true,
      },
      now,
    });
    assert.equal(cookableFast.meta.total, 0);
    assert.equal(cookableFast.meta.totalPages, 0);
  });

  it("normalizes allergen aliases and preserves custom allergens unconditionally across recommendations", () => {
    const potatoId = "6765f1a2b3c4d5e6f7a8b901";
    const baseIng = [
      { ingredientId: potatoId, name: "potato", quantity: 200, unit: "g", required: true },
    ];
    const candidateRecipes = [
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b921", slug: "tree-nut-dish", name: "Tree Nut Dish", allergens: ["tree-nuts"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b922", slug: "peanut-dish", name: "Peanut Dish", allergens: ["peanuts"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b923", slug: "dairy-dish", name: "Dairy Dish", allergens: ["dairy"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b924", slug: "egg-dish", name: "Egg Dish", allergens: ["eggs"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b925", slug: "gluten-dish", name: "Gluten Dish", allergens: ["gluten"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b926", slug: "shellfish-dish", name: "Shellfish Dish", allergens: ["shellfish"], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b927", slug: "safe-dish", name: "Safe Dish", allergens: [], ingredients: baseIng }),
      baseRecipe({ _id: "6765f1a2b3c4d5e6f7a8b928", slug: "unnormalized-recipe-tag", name: "Unnormalized Tag Dish", allergens: ["tree nuts"], ingredients: baseIng }),
    ];

    const preferences = {
      allergies: ["Tree Nuts", "peanut", "milk", "egg", "wheat", "Shellfish"],
    };

    const filterInfo = buildRecommendationFilter({ usePreferences: false }, preferences);
    assert.deepEqual(filterInfo.effectiveAllergens, [
      "tree-nuts",
      "peanuts",
      "dairy",
      "eggs",
      "gluten",
      "shellfish",
    ]);
    assert.ok(filterInfo.filter.allergens.$nin.includes("tree-nuts"));
    assert.ok(filterInfo.filter.allergens.$nin.includes("tree nuts"));

    const ranked = rankRecipesWithContext({
      candidateRecipes,
      preferences,
      pantryItems: [],
      params: { page: 1, limit: 20, usePreferences: false },
      now,
    });
    assert.deepEqual(
      ranked.data.map((entry) => entry.recipe.slug),
      ["safe-dish"]
    );
    assert.deepEqual(ranked.meta.effectiveAllergens, [
      "tree-nuts",
      "peanuts",
      "dairy",
      "eggs",
      "gluten",
      "shellfish",
    ]);
  });
});
