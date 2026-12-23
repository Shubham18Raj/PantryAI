const User = require("../../models/User");
const PantryItem = require("../../models/PantryItem");
const Recipe = require("../../models/Recipe");
const MealPlan = require("../../models/MealPlan");
const { AI_CONTEXT_LIMITS } = require("../../config/aiConfig");
const {
  computePantryStatus,
  toUtcStartOfDay,
} = require("../../utils/pantryStatus");
const {
  buildRecommendationFilter,
  rankRecipesWithContext,
} = require("../recipeRecommendationService");
const { generateShoppingListForMealPlan } = require("../shoppingListService");

const PANTRY_INGREDIENT_SELECT =
  "name normalizedName category aliases unitType canonicalUnit defaultUnit unitConversions allergens";

const RECIPE_CANDIDATE_PROJECTION = Object.freeze({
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
  isCurated: 1,
  ingredients: 1,
});

const PRIORITY_TIERS = Object.freeze({
  EXPIRING_SOON: 1,
  EXPIRED: 2,
  LOW_STOCK: 3,
  FRESH: 4,
  NO_EXPIRY: 5,
});

// Strip ASCII control characters, newlines, tabs, and angle brackets so user-controlled
// DB strings cannot break out of structured data delimiters or inject instructions.
function sanitizeText(value, maxLength = AI_CONTEXT_LIMITS.MAX_LABEL_LENGTH) {
  if (typeof value !== "string") {
    return "";
  }
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return cleaned.slice(0, maxLength).trim();
}

function sanitizeTagList(
  values,
  maxItems = AI_CONTEXT_LIMITS.MAX_PREFERENCE_TAGS,
  maxLength = AI_CONTEXT_LIMITS.MAX_LABEL_LENGTH
) {
  if (!Array.isArray(values)) {
    return [];
  }
  const seen = new Set();
  const result = [];
  for (const item of values) {
    const cleaned = sanitizeText(item, maxLength).toLowerCase();
    if (!cleaned || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= maxItems) {
      break;
    }
  }
  return result;
}

function formatUtcDateOnly(value) {
  const utc = toUtcStartOfDay(value);
  return utc ? utc.toISOString().slice(0, 10) : null;
}

function getPantryPriorityTier(statusInfo) {
  if (statusInfo.expiryStatus === "expiring_soon") {
    return PRIORITY_TIERS.EXPIRING_SOON;
  }
  if (statusInfo.expiryStatus === "expired") {
    return PRIORITY_TIERS.EXPIRED;
  }
  if (statusInfo.isLowStock) {
    return PRIORITY_TIERS.LOW_STOCK;
  }
  if (statusInfo.expiryStatus === "fresh") {
    return PRIORITY_TIERS.FRESH;
  }
  return PRIORITY_TIERS.NO_EXPIRY;
}

function compareClassifiedPantry(a, b) {
  if (a.priorityTier !== b.priorityTier) {
    return a.priorityTier - b.priorityTier;
  }

  if (a.priorityTier === PRIORITY_TIERS.EXPIRING_SOON) {
    const dayDiff = (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0);
    if (dayDiff !== 0) return dayDiff;
  } else if (a.priorityTier === PRIORITY_TIERS.EXPIRED) {
    // Most recently expired first (e.g. -1 before -10)
    const dayDiff = (b.daysRemaining ?? 0) - (a.daysRemaining ?? 0);
    if (dayDiff !== 0) return dayDiff;
  } else if (a.priorityTier === PRIORITY_TIERS.FRESH) {
    const dayDiff = (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0);
    if (dayDiff !== 0) return dayDiff;
  }

  return a.sortName.localeCompare(b.sortName);
}

function formatPantryEntry(entry) {
  return {
    name: entry.name,
    quantity: entry.quantity,
    unit: entry.unit,
    category: entry.category,
    expiryDate: entry.expiryDate,
    expiryStatus: entry.expiryStatus,
    daysRemaining: entry.daysRemaining,
    isLowStock: entry.isLowStock,
  };
}

function buildPantrySection({
  pantryItems,
  now,
  expiringSoonDays,
  limits,
}) {
  const maxLabel = limits.MAX_LABEL_LENGTH;
  const classified = [];

  for (const rawItem of Array.isArray(pantryItems) ? pantryItems : []) {
    if (!rawItem || !rawItem.ingredientId || typeof rawItem.ingredientId !== "object") {
      continue;
    }
    const ingredient = rawItem.ingredientId;
    const statusInfo = computePantryStatus(rawItem, { now, expiringSoonDays });
    const name = sanitizeText(ingredient.name, maxLabel);
    if (!name) {
      continue;
    }

    classified.push({
      priorityTier: getPantryPriorityTier(statusInfo),
      sortName: sanitizeText(ingredient.normalizedName || name, maxLabel).toLowerCase(),
      name,
      quantity: rawItem.quantity,
      unit: sanitizeText(rawItem.unit, 30),
      category: sanitizeText(ingredient.category, 30).toLowerCase(),
      expiryDate: formatUtcDateOnly(rawItem.expiryDate),
      expiryStatus: statusInfo.expiryStatus,
      daysRemaining: statusInfo.daysRemaining,
      isLowStock: statusInfo.isLowStock,
    });
  }

  classified.sort(compareClassifiedPantry);

  const totalExpiredCount = classified.filter(
    (item) => item.expiryStatus === "expired"
  ).length;
  const totalExpiringSoonCount = classified.filter(
    (item) => item.expiryStatus === "expiring_soon"
  ).length;
  const totalLowStockCount = classified.filter((item) => item.isLowStock).length;

  const selected = classified.slice(0, limits.MAX_PANTRY_ITEMS);
  const truncatedCount = Math.max(0, classified.length - selected.length);

  const usableStock = [];
  const expiredItems = [];
  const lowStockAlerts = [];

  for (const entry of selected) {
    const formatted = formatPantryEntry(entry);
    if (entry.expiryStatus === "expired") {
      // Expired items are NEVER included in usableStock.
      expiredItems.push(formatted);
    } else {
      usableStock.push(formatted);
    }

    if (entry.isLowStock) {
      lowStockAlerts.push({
        name: entry.name,
        quantity: entry.quantity,
        unit: entry.unit,
        expiryStatus: entry.expiryStatus,
      });
    }
  }

  return {
    pantry: {
      usableStock,
      expiredItems,
      lowStockAlerts,
    },
    counts: {
      totalItems: classified.length,
      includedItems: selected.length,
      truncatedItems: truncatedCount,
      expiredItemsCount: totalExpiredCount,
      expiredItemsIncluded: expiredItems.length,
      expiredItemsTruncated: Math.max(0, totalExpiredCount - expiredItems.length),
      expiringSoonCount: totalExpiringSoonCount,
      lowStockCount: totalLowStockCount,
    },
  };
}

function sanitizePreferences(rawPrefs, limits) {
  const safe = rawPrefs && typeof rawPrefs === "object" ? rawPrefs : {};
  return {
    diet: sanitizeTagList(safe.diet, limits.MAX_PREFERENCE_TAGS, limits.MAX_LABEL_LENGTH),
    cuisines: sanitizeTagList(
      safe.cuisines,
      limits.MAX_PREFERENCE_TAGS,
      limits.MAX_LABEL_LENGTH
    ),
    allergies: sanitizeTagList(
      safe.allergies,
      limits.MAX_PREFERENCE_TAGS,
      limits.MAX_LABEL_LENGTH
    ),
    excludedIngredients: sanitizeTagList(
      safe.excludedIngredients,
      limits.MAX_PREFERENCE_TAGS,
      limits.MAX_LABEL_LENGTH
    ),
  };
}

function formatRecommendedRecipes(rankedEntries, limits) {
  const maxLabel = limits.MAX_LABEL_LENGTH;
  return (Array.isArray(rankedEntries) ? rankedEntries : [])
    .slice(0, limits.MAX_RECOMMENDED_RECIPES)
    .map((entry) => ({
      name: sanitizeText(entry.recipe?.name, maxLabel),
      cuisine: sanitizeText(entry.recipe?.cuisine, 40).toLowerCase(),
      difficulty: sanitizeText(entry.recipe?.difficulty, 20).toLowerCase(),
      cookingTimeMinutes: entry.recipe?.cookingTime ?? null,
      servings: entry.recipe?.servings ?? null,
      dietaryTags: sanitizeTagList(entry.recipe?.dietaryTags, 10, 30),
      declaredAllergens: sanitizeTagList(entry.recipe?.allergens, 10, 40),
      availabilityPercent: entry.recommendation?.availabilityPercent ?? 0,
      isCookable: Boolean(entry.recommendation?.isCookable),
      missingRequiredCount:
        entry.recommendation?.summary?.missingRequiredCount ?? 0,
      insufficientRequiredCount:
        entry.recommendation?.summary?.insufficientRequiredCount ?? 0,
      expiredRequiredCount:
        entry.recommendation?.summary?.expiredRequiredCount ?? 0,
      expiringIngredientsUsed: sanitizeTagList(
        (entry.recommendation?.expiringIngredientsUsed || []).map(
          (item) => item?.ingredientName
        ),
        6,
        maxLabel
      ),
    }));
}

async function buildMealPlanAndShopping({
  userId,
  todayUtc,
  now,
  limits,
  deps,
}) {
  const activePlan = await deps.MealPlan.findOne({
    userId,
    startDate: { $lte: todayUtc },
    endDate: { $gte: todayUtc },
  })
    .select("_id name startDate endDate meals")
    .lean();

  if (!activePlan) {
    return {
      mealPlan: null,
      shopping: { toBuyCount: 0, coveredCount: 0, items: [] },
      unavailableRecipesCount: 0,
    };
  }

  const rawMeals = Array.isArray(activePlan.meals) ? activePlan.meals : [];
  const plannedMealsRaw = rawMeals
    .filter((meal) => meal && meal.status === "planned" && meal.recipeId)
    .sort((a, b) => {
      const dateA = formatUtcDateOnly(a.date) || "";
      const dateB = formatUtcDateOnly(b.date) || "";
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return String(a.mealType || "").localeCompare(String(b.mealType || ""));
    });

  const recipeIds = [
    ...new Set(plannedMealsRaw.map((meal) => String(meal.recipeId))),
  ];
  const publishedRecipes =
    recipeIds.length > 0
      ? await deps.Recipe.find(
          { _id: { $in: recipeIds }, isPublished: true },
          { _id: 1, name: 1, cuisine: 1, cookingTime: 1 }
        ).lean()
      : [];
  const recipeMap = new Map(
    publishedRecipes.map((recipe) => [String(recipe._id), recipe])
  );

  let unavailableRecipesCount = 0;
  const plannedMeals = [];
  for (const meal of plannedMealsRaw) {
    const recipe = recipeMap.get(String(meal.recipeId));
    if (!recipe) {
      unavailableRecipesCount += 1;
      continue;
    }
    if (plannedMeals.length >= limits.MAX_PLANNED_MEALS) {
      continue;
    }
    plannedMeals.push({
      date: formatUtcDateOnly(meal.date),
      mealType: sanitizeText(meal.mealType, 20).toLowerCase(),
      recipeName: sanitizeText(recipe.name, limits.MAX_LABEL_LENGTH),
      cuisine: sanitizeText(recipe.cuisine, 40).toLowerCase(),
      servings: meal.servings,
      // Explicitly omit meal.notes to prevent prompt injection and limit token size.
    });
  }

  let shopping = { toBuyCount: 0, coveredCount: 0, items: [] };
  try {
    const shoppingResult = await deps.generateShoppingListForMealPlan({
      planId: activePlan._id,
      userId,
      includeOptional: false,
      now,
    });
    if (shoppingResult) {
      shopping = {
        toBuyCount: shoppingResult.summary?.toBuyCount ?? 0,
        coveredCount: shoppingResult.summary?.coveredCount ?? 0,
        items: (shoppingResult.items || [])
          .slice(0, limits.MAX_SHOPPING_ITEMS)
          .map((item) => ({
            name: sanitizeText(item.name, limits.MAX_LABEL_LENGTH),
            status: sanitizeText(item.status, 24).toLowerCase(),
            canonicalUnit: item.canonicalUnit
              ? sanitizeText(item.canonicalUnit, 20)
              : null,
            shortfallQuantity: item.shortfallQuantity ?? null,
            expiredStock: Boolean(item.expiredStock),
          })),
      };
    }
  } catch {
    // Keep kitchen context resilient if shopping-list computation fails independently.
    shopping = { toBuyCount: 0, coveredCount: 0, items: [] };
  }

  return {
    mealPlan: {
      name: sanitizeText(activePlan.name, limits.MAX_LABEL_LENGTH),
      startDate: formatUtcDateOnly(activePlan.startDate),
      endDate: formatUtcDateOnly(activePlan.endDate),
      plannedMeals,
    },
    shopping,
    unavailableRecipesCount,
  };
}

function enforceContextCharBudget(context, maxChars) {
  const measure = () => JSON.stringify(context).length;

  // Deterministic tail trimming order (lowest culinary/safety priority first):
  // 1. shopping.items -> 2. mealPlan.plannedMeals -> 3. recommendedRecipes -> 4. pantry.usableStock -> 5. pantry.lowStockAlerts -> 6. pantry.expiredItems
  while (measure() > maxChars) {
    if (context.shopping.items.length > 0) {
      context.shopping.items.pop();
    } else if (
      context.mealPlan &&
      context.mealPlan.plannedMeals.length > 0
    ) {
      context.mealPlan.plannedMeals.pop();
    } else if (context.recommendedRecipes.length > 0) {
      context.recommendedRecipes.pop();
    } else if (context.pantry.usableStock.length > 0) {
      context.pantry.usableStock.pop();
      context.contextUsed.pantryItemsTruncated += 1;
    } else if (context.pantry.lowStockAlerts.length > 0) {
      context.pantry.lowStockAlerts.pop();
    } else if (context.pantry.expiredItems.length > 0) {
      context.pantry.expiredItems.pop();
      context.contextUsed.expiredItemsTruncated += 1;
    } else {
      break;
    }

    context.contextUsed.pantryItemsIncluded =
      context.pantry.usableStock.length + context.pantry.expiredItems.length;
    context.contextUsed.recommendedRecipesIncluded =
      context.recommendedRecipes.length;
    context.contextUsed.plannedMealsIncluded = context.mealPlan
      ? context.mealPlan.plannedMeals.length
      : 0;
    context.contextUsed.shoppingItemsIncluded = context.shopping.items.length;
  }

  return context;
}

const DEFAULT_DEPS = {
  User,
  PantryItem,
  Recipe,
  MealPlan,
  generateShoppingListForMealPlan,
};

async function buildKitchenContext({
  userId,
  options = {},
  now = new Date(),
  limits = AI_CONTEXT_LIMITS,
  deps = DEFAULT_DEPS,
} = {}) {
  if (!userId) {
    throw new TypeError("Authenticated userId is required to build kitchen context.");
  }

  // Strictly ignore any userId inside options — ownership always comes from top-level userId.
  const safeOptions = options && typeof options === "object" ? options : {};
  const includePantry = safeOptions.includePantry !== false;
  const includePreferences = safeOptions.includePreferences !== false;
  const includeRecipes = safeOptions.includeRecipes !== false;
  const includeMealPlan = safeOptions.includeMealPlan !== false;
  const expiringSoonDays =
    Number.isInteger(safeOptions.expiringSoonDays) &&
    safeOptions.expiringSoonDays >= 1 &&
    safeOptions.expiringSoonDays <= 30
      ? safeOptions.expiringSoonDays
      : limits.DEFAULT_EXPIRING_SOON_DAYS;

  const todayUtc = toUtcStartOfDay(now);

  // Load owner preferences and pantry items (when needed for pantry or recommendations)
  const [userDoc, rawPantryItems] = await Promise.all([
    deps.User.findById(userId).select("preferences").lean(),
    includePantry || includeRecipes
      ? deps.PantryItem.find({ userId })
          .select("ingredientId quantity unit expiryDate lowStockThreshold")
          .populate({
            path: "ingredientId",
            select: PANTRY_INGREDIENT_SELECT,
          })
          .lean()
      : Promise.resolve([]),
  ]);

  const rawPreferences = userDoc?.preferences || {};
  const sanitizedPreferences = sanitizePreferences(rawPreferences, limits);

  // Always preserve declared allergies even when includePreferences=false.
  const preferences = includePreferences
    ? sanitizedPreferences
    : {
        diet: [],
        cuisines: [],
        allergies: sanitizedPreferences.allergies,
        excludedIngredients: [],
      };

  const pantryResult = includePantry
    ? buildPantrySection({
        pantryItems: rawPantryItems,
        now,
        expiringSoonDays,
        limits,
      })
    : {
        pantry: { usableStock: [], expiredItems: [], lowStockAlerts: [] },
        counts: {
          totalItems: 0,
          includedItems: 0,
          truncatedItems: 0,
          expiredItemsCount: 0,
          expiredItemsIncluded: 0,
          expiredItemsTruncated: 0,
          expiringSoonCount: 0,
          lowStockCount: 0,
        },
      };

  let recommendedRecipes = [];
  if (includeRecipes) {
    const recParams = {
      page: 1,
      limit: limits.MAX_RECOMMENDED_RECIPES,
      expiringSoonDays,
      usePreferences: includePreferences,
    };
    const { filter } = buildRecommendationFilter(recParams, rawPreferences);
    const candidateRecipes = await deps.Recipe.find(
      filter,
      RECIPE_CANDIDATE_PROJECTION
    ).lean();

    const ranked = rankRecipesWithContext({
      candidateRecipes,
      preferences: rawPreferences,
      pantryItems: rawPantryItems,
      params: recParams,
      now,
    });
    recommendedRecipes = formatRecommendedRecipes(ranked.data, limits);
  }

  const planResult = includeMealPlan
    ? await buildMealPlanAndShopping({
        userId,
        todayUtc,
        now,
        limits,
        deps,
      })
    : {
        mealPlan: null,
        shopping: { toBuyCount: 0, coveredCount: 0, items: [] },
        unavailableRecipesCount: 0,
      };

  const context = {
    preferences,
    pantry: pantryResult.pantry,
    recommendedRecipes,
    mealPlan: planResult.mealPlan,
    shopping: planResult.shopping,
    contextUsed: {
      pantryItemsIncluded: pantryResult.counts.includedItems,
      pantryItemsTruncated: pantryResult.counts.truncatedItems,
      expiredItemsCount: pantryResult.counts.expiredItemsCount,
      expiredItemsTruncated: pantryResult.counts.expiredItemsTruncated,
      expiringSoonCount: pantryResult.counts.expiringSoonCount,
      lowStockCount: pantryResult.counts.lowStockCount,
      allergiesEnforcedCount: preferences.allergies.length,
      recommendedRecipesIncluded: recommendedRecipes.length,
      plannedMealsIncluded: planResult.mealPlan
        ? planResult.mealPlan.plannedMeals.length
        : 0,
      unavailablePlannedRecipesCount: planResult.unavailableRecipesCount,
      shoppingItemsIncluded: planResult.shopping.items.length,
      shoppingListToBuyCount: planResult.shopping.toBuyCount,
    },
  };

  return enforceContextCharBudget(context, limits.MAX_CONTEXT_CHARS);
}

module.exports = {
  sanitizeText,
  sanitizeTagList,
  buildKitchenContext,
};
