const User = require("../models/User");
const Recipe = require("../models/Recipe");
const PantryItem = require("../models/PantryItem");
const { getExpiryStatus } = require("../utils/pantryStatus");
const { normalizeAllergenList } = require("../utils/allergenNormalization");
const {
  buildPantryIndex,
  evaluateRecipeAgainstPantryIndex,
} = require("./recipeAvailabilityService");

// Transparent deterministic scoring weights for MVP recipe recommendations.
const SCORE_WEIGHTS = Object.freeze({
  AVAILABILITY_MULTIPLIER: 0.6, // Rounded required-line availability % * 0.6 (0..60)
  COOKABLE_BONUS: 25, // Awarded when all required lines are available
  EXPIRING_REQUIRED_BONUS: 10, // Per unique expiring-soon required pantry item used
  EXPIRING_OPTIONAL_BONUS: 3, // Per unique expiring-soon optional pantry item used
  EXPIRING_BONUS_CAP: 25, // Prevents expiry bonuses from outweighing missing staples
  CUISINE_PREFERENCE_BONUS: 5, // Awarded when recipe.cuisine matches saved preferences
  MISSING_REQUIRED_PENALTY: 8, // Per missing required ingredient line
  INSUFFICIENT_REQUIRED_PENALTY: 4, // Per insufficient required ingredient line
  EXPIRED_REQUIRED_PENALTY: 6, // Per required ingredient only found expired
  UNIT_MISMATCH_REQUIRED_PENALTY: 2, // Per required line with ambiguous/incompatible unit
  AMBIGUOUS_REQUIRED_PENALTY: 2, // Per required line with ambiguous fallback match
});

const RECOMMENDATION_RECIPE_PROJECTION = Object.freeze({
  _id: 1,
  slug: 1,
  name: 1,
  description: 1,
  category: 1,
  cuisine: 1,
  difficulty: 1,
  prepTime: 1,
  cookingTime: 1,
  servings: 1,
  dietaryTags: 1,
  allergens: 1,
  imageUrl: 1,
  isCurated: 1,
  ingredients: 1,
});

const normalizeTagList = (values) => {
  if (!Array.isArray(values)) {
    return [];
  }
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized.length > 0 && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
  }
  return result;
};

const roundScore = (value) => Math.round(value * 100) / 100;

const resolveRecommendationConstraints = (params = {}, preferences = {}) => {
  const safeParams = params || {};
  const safePreferences = preferences || {};
  const usePreferences = safeParams.usePreferences !== false;

  const rawAllergenInputs = [
    ...(Array.isArray(safePreferences.allergies) ? safePreferences.allergies : []),
    ...(Array.isArray(safeParams.excludeAllergens)
      ? safeParams.excludeAllergens
      : []),
  ];

  // Hard safety rule: declared user allergies are ALWAYS enforced even when usePreferences=false.
  // Normalize canonical aliases (e.g. "tree nuts" -> "tree-nuts") while preserving custom raw values.
  // Note: relies strictly on declared recipe allergen metadata (not undeclared cross-contamination).
  const effectiveAllergens = normalizeAllergenList(rawAllergenInputs) || [];
  // Keep raw normalized strings alongside canonical tokens for MongoDB $nin defense-in-depth
  // in case any stored recipe document carries an unnormalized alias string.
  const allergenQueryValues = normalizeTagList([
    ...effectiveAllergens,
    ...rawAllergenInputs,
  ]);

  // Intersect saved dietary restrictions with any query diet (never weaken saved restrictions).
  const effectiveDiets = normalizeTagList([
    ...(usePreferences && Array.isArray(safePreferences.diet)
      ? safePreferences.diet
      : []),
    ...(safeParams.diet !== undefined ? [safeParams.diet] : []),
  ]);

  // Enforce saved excludedIngredients with exact normalized matching when usePreferences=true.
  const excludedIngredients = usePreferences
    ? normalizeTagList(safePreferences.excludedIngredients)
    : [];

  return {
    usePreferences,
    effectiveAllergens,
    allergenQueryValues,
    effectiveDiets,
    excludedIngredients,
    cuisine:
      safeParams.cuisine !== undefined
        ? String(safeParams.cuisine).trim().toLowerCase()
        : undefined,
    category:
      safeParams.category !== undefined
        ? String(safeParams.category).trim().toLowerCase()
        : undefined,
    difficulty:
      safeParams.difficulty !== undefined
        ? String(safeParams.difficulty).trim().toLowerCase()
        : undefined,
    maxCookingTime: safeParams.maxCookingTime,
  };
};

const matchesRecommendationConstraints = (recipe, constraints) => {
  if (!recipe || typeof recipe !== "object") {
    return false;
  }

  // Respect explicit unpublished flag while allowing projected docs where isPublished is omitted.
  if (recipe.isPublished === false) {
    return false;
  }

  if (constraints.effectiveAllergens.length > 0) {
    const recipeAllergens = new Set(
      normalizeAllergenList(Array.isArray(recipe.allergens) ? recipe.allergens : []) ||
        []
    );
    for (const allergen of constraints.effectiveAllergens) {
      if (recipeAllergens.has(allergen)) {
        return false;
      }
    }
  }

  if (constraints.effectiveDiets.length > 0) {
    const recipeTags = new Set(normalizeTagList(recipe.dietaryTags));
    for (const diet of constraints.effectiveDiets) {
      if (diet === "vegetarian") {
        // Vegan recipes satisfy vegetarian filtering; eggetarian remains distinct.
        if (!recipeTags.has("vegetarian") && !recipeTags.has("vegan")) {
          return false;
        }
      } else if (!recipeTags.has(diet)) {
        return false;
      }
    }
  }

  if (constraints.excludedIngredients.length > 0) {
    const excludedSet = new Set(constraints.excludedIngredients);
    const ingredients = Array.isArray(recipe.ingredients)
      ? recipe.ingredients
      : [];
    for (const ing of ingredients) {
      const normalizedName =
        typeof ing?.name === "string" ? ing.name.trim().toLowerCase() : "";
      if (normalizedName && excludedSet.has(normalizedName)) {
        return false;
      }
    }
  }

  if (
    constraints.cuisine !== undefined &&
    (typeof recipe.cuisine !== "string" ||
      recipe.cuisine.trim().toLowerCase() !== constraints.cuisine)
  ) {
    return false;
  }

  if (
    constraints.category !== undefined &&
    (typeof recipe.category !== "string" ||
      recipe.category.trim().toLowerCase() !== constraints.category)
  ) {
    return false;
  }

  if (
    constraints.difficulty !== undefined &&
    (typeof recipe.difficulty !== "string" ||
      recipe.difficulty.trim().toLowerCase() !== constraints.difficulty)
  ) {
    return false;
  }

  if (
    constraints.maxCookingTime !== undefined &&
    (typeof recipe.cookingTime !== "number" ||
      recipe.cookingTime > constraints.maxCookingTime)
  ) {
    return false;
  }

  return true;
};

const buildRecommendationFilter = (params, preferences = {}) => {
  const constraints = resolveRecommendationConstraints(params, preferences);
  const filter = { isPublished: true };
  const andClauses = [];

  if (constraints.effectiveAllergens.length > 0) {
    const filterValues =
      Array.isArray(constraints.allergenQueryValues) &&
      constraints.allergenQueryValues.length > 0
        ? constraints.allergenQueryValues
        : constraints.effectiveAllergens;
    filter.allergens = { $nin: filterValues };
  }

  for (const diet of constraints.effectiveDiets) {
    if (diet === "vegetarian") {
      // Vegan recipes satisfy vegetarian filtering; eggetarian remains distinct.
      andClauses.push({ dietaryTags: { $in: ["vegetarian", "vegan"] } });
    } else {
      andClauses.push({ dietaryTags: diet });
    }
  }

  if (constraints.excludedIngredients.length > 0) {
    filter["ingredients.name"] = { $nin: constraints.excludedIngredients };
  }

  if (constraints.cuisine !== undefined) {
    filter.cuisine = constraints.cuisine;
  }

  if (constraints.category !== undefined) {
    filter.category = constraints.category;
  }

  if (constraints.difficulty !== undefined) {
    filter.difficulty = constraints.difficulty;
  }

  if (constraints.maxCookingTime !== undefined) {
    filter.cookingTime = { $lte: constraints.maxCookingTime };
  }

  if (andClauses.length > 0) {
    filter.$and = andClauses;
  }

  return {
    filter,
    effectiveAllergens: constraints.effectiveAllergens,
    usePreferences: constraints.usePreferences,
  };
};

const formatPublicRecipe = (doc) => ({
  id: String(doc._id),
  slug: doc.slug,
  name: doc.name,
  description: doc.description,
  category: doc.category ?? null,
  cuisine: doc.cuisine,
  difficulty: doc.difficulty,
  prepTime: doc.prepTime ?? null,
  cookingTime: doc.cookingTime,
  servings: doc.servings,
  dietaryTags: Array.isArray(doc.dietaryTags) ? doc.dietaryTags : [],
  allergens: Array.isArray(doc.allergens) ? doc.allergens : [],
  imageUrl: doc.imageUrl ?? null,
  isCurated: Boolean(doc.isCurated),
});

const scoreRecommendation = ({
  recipe,
  availability,
  preferredCuisines,
  expiringSoonDays,
  now,
}) => {
  const { summary } = availability;

  // Exclude recipes with zero required ingredients from recommendations.
  if (summary.requiredCount === 0) {
    return null;
  }

  // Deduplicate expiring pantry items by pantryItem.id so one item never earns bonus twice.
  const expiringUsedByPantryId = new Map();
  for (const line of availability.ingredients) {
    if (line.status !== "available" || !line.pantryItem) {
      continue;
    }

    const expiryInfo = getExpiryStatus(line.pantryItem.expiryDate, {
      now,
      expiringSoonDays,
    });
    if (expiryInfo.expiryStatus !== "expiring_soon") {
      continue;
    }

    const pantryItemId = line.pantryItem.id;
    const existing = expiringUsedByPantryId.get(pantryItemId);
    if (existing) {
      // Upgrade to required tier if shared between required and optional lines.
      if (line.required) {
        existing.usedByRequired = true;
      }
      continue;
    }

    expiringUsedByPantryId.set(pantryItemId, {
      pantryItemId,
      ingredientId: line.pantryItem.ingredientId,
      ingredientName: line.pantryItem.ingredientName,
      expiryDate: line.pantryItem.expiryDate,
      daysRemaining: expiryInfo.daysRemaining,
      usedByRequired: line.required,
    });
  }

  let expiringRequiredCount = 0;
  let expiringOptionalCount = 0;
  const expiringIngredientsUsed = [];

  for (const item of expiringUsedByPantryId.values()) {
    if (item.usedByRequired) {
      expiringRequiredCount += 1;
    } else {
      expiringOptionalCount += 1;
    }
    expiringIngredientsUsed.push({
      pantryItemId: item.pantryItemId,
      ingredientId: item.ingredientId,
      ingredientName: item.ingredientName,
      expiryDate: item.expiryDate,
      daysRemaining: item.daysRemaining,
    });
  }

  // Deterministic ordering for expiringIngredientsUsed
  expiringIngredientsUsed.sort((a, b) => {
    const dayDiff = a.daysRemaining - b.daysRemaining;
    if (dayDiff !== 0) return dayDiff;
    return a.ingredientName.localeCompare(b.ingredientName);
  });

  const availabilityScore = roundScore(
    availability.availabilityPercent * SCORE_WEIGHTS.AVAILABILITY_MULTIPLIER
  );
  const cookableBonus = availability.isCookable
    ? SCORE_WEIGHTS.COOKABLE_BONUS
    : 0;
  const expiryBonus = Math.min(
    SCORE_WEIGHTS.EXPIRING_BONUS_CAP,
    expiringRequiredCount * SCORE_WEIGHTS.EXPIRING_REQUIRED_BONUS +
      expiringOptionalCount * SCORE_WEIGHTS.EXPIRING_OPTIONAL_BONUS
  );
  const cuisinePreferenceBonus =
    preferredCuisines && preferredCuisines.has(recipe.cuisine)
      ? SCORE_WEIGHTS.CUISINE_PREFERENCE_BONUS
      : 0;

  const missingPenalty =
    summary.missingRequiredCount * SCORE_WEIGHTS.MISSING_REQUIRED_PENALTY;
  const insufficientPenalty =
    summary.insufficientRequiredCount *
    SCORE_WEIGHTS.INSUFFICIENT_REQUIRED_PENALTY;
  const expiredPenalty =
    summary.expiredRequiredCount * SCORE_WEIGHTS.EXPIRED_REQUIRED_PENALTY;
  const unitMismatchPenalty =
    summary.unitMismatchRequiredCount *
    SCORE_WEIGHTS.UNIT_MISMATCH_REQUIRED_PENALTY;
  const ambiguousPenalty =
    summary.ambiguousRequiredCount * SCORE_WEIGHTS.AMBIGUOUS_REQUIRED_PENALTY;

  const score = roundScore(
    availabilityScore +
      cookableBonus +
      expiryBonus +
      cuisinePreferenceBonus -
      missingPenalty -
      insufficientPenalty -
      expiredPenalty -
      unitMismatchPenalty -
      ambiguousPenalty
  );

  return {
    recipe: formatPublicRecipe(recipe),
    recommendation: {
      score,
      isCookable: availability.isCookable,
      availabilityPercent: availability.availabilityPercent,
      scoreBreakdown: {
        availabilityScore,
        cookableBonus,
        expiryBonus,
        cuisinePreferenceBonus,
        missingPenalty,
        insufficientPenalty,
        expiredPenalty,
        unitMismatchPenalty,
        ambiguousPenalty,
      },
      expiringIngredientsUsed,
      summary,
    },
  };
};

// Deterministic total order tie-breaking across pages:
// 1. score desc, 2. isCookable desc, 3. availabilityPercent desc,
// 4. missingRequiredCount asc, 5. cookingTime asc, 6. name asc, 7. id asc
const compareRecommendations = (a, b) => {
  const scoreDiff = b.recommendation.score - a.recommendation.score;
  if (scoreDiff !== 0) return scoreDiff;

  const cookableDiff =
    (b.recommendation.isCookable ? 1 : 0) -
    (a.recommendation.isCookable ? 1 : 0);
  if (cookableDiff !== 0) return cookableDiff;

  const availDiff =
    b.recommendation.availabilityPercent - a.recommendation.availabilityPercent;
  if (availDiff !== 0) return availDiff;

  const missingDiff =
    a.recommendation.summary.missingRequiredCount -
    b.recommendation.summary.missingRequiredCount;
  if (missingDiff !== 0) return missingDiff;

  const timeDiff = a.recipe.cookingTime - b.recipe.cookingTime;
  if (timeDiff !== 0) return timeDiff;

  const nameDiff = a.recipe.name.localeCompare(b.recipe.name);
  if (nameDiff !== 0) return nameDiff;

  return a.recipe.id.localeCompare(b.recipe.id);
};

// Pure, DB-independent ranking helper shared by getRecipeRecommendations()
// and upcoming services (e.g. Phase 8.2 AI kitchen context).
const rankRecipesWithContext = ({
  candidateRecipes = [],
  preferences = {},
  pantryItems = [],
  params = {},
  now = new Date(),
} = {}) => {
  const safeParams = params || {};
  const safePreferences = preferences || {};
  const page = safeParams.page ?? 1;
  const limit = safeParams.limit ?? 12;
  const expiringSoonDays = safeParams.expiringSoonDays ?? 7;
  const onlyCookable = Boolean(safeParams.onlyCookable);
  const constraints = resolveRecommendationConstraints(
    safeParams,
    safePreferences
  );

  const pantryIndex = buildPantryIndex(
    Array.isArray(pantryItems) ? pantryItems : [],
    now
  );
  const preferredCuisines = constraints.usePreferences
    ? new Set(normalizeTagList(safePreferences.cuisines))
    : new Set();

  const ranked = [];
  for (const recipe of Array.isArray(candidateRecipes)
    ? candidateRecipes
    : []) {
    if (!matchesRecommendationConstraints(recipe, constraints)) {
      continue;
    }

    const availability = evaluateRecipeAgainstPantryIndex(recipe, pantryIndex);
    const scored = scoreRecommendation({
      recipe,
      availability,
      preferredCuisines,
      expiringSoonDays,
      now,
    });

    if (!scored) {
      continue;
    }

    if (onlyCookable && !scored.recommendation.isCookable) {
      continue;
    }

    ranked.push(scored);
  }

  ranked.sort(compareRecommendations);

  const total = ranked.length;
  const skip = (page - 1) * limit;
  const pageItems = ranked.slice(skip, skip + limit);

  return {
    data: pageItems,
    meta: {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      expiringSoonDays,
      preferencesApplied: constraints.usePreferences,
      effectiveAllergens: constraints.effectiveAllergens,
    },
  };
};

async function getRecipeRecommendations({
  userId,
  params,
  now = new Date(),
}) {
  // Load user preferences and pantry items once per request.
  const [user, pantryItems] = await Promise.all([
    User.findById(userId).select("preferences").lean(),
    PantryItem.find({ userId })
      .populate({
        path: "ingredientId",
        select:
          "name normalizedName category aliases unitType canonicalUnit defaultUnit unitConversions allergens",
      })
      .lean(),
  ]);

  const preferences = user?.preferences || {};
  const { filter } = buildRecommendationFilter(params, preferences);

  // MVP in-memory scoring: loads all published candidates matching hard DB filters.
  // For large catalogs (thousands+), introduce a bounded candidate pre-filter.
  const candidateRecipes = await Recipe.find(
    filter,
    RECOMMENDATION_RECIPE_PROJECTION
  ).lean();

  return rankRecipesWithContext({
    candidateRecipes,
    preferences,
    pantryItems,
    params,
    now,
  });
}

module.exports = {
  SCORE_WEIGHTS,
  buildRecommendationFilter,
  scoreRecommendation,
  compareRecommendations,
  rankRecipesWithContext,
  getRecipeRecommendations,
};
