const MealPlan = require("../models/MealPlan");
const Recipe = require("../models/Recipe");
const Ingredient = require("../models/Ingredient");
const PantryItem = require("../models/PantryItem");
const { convertToCanonical } = require("../utils/unitConversion");
const { getExpiryStatus } = require("../utils/pantryStatus");

const QUANTITY_EPSILON = 1e-9;

const STATUS_SORT_ORDER = Object.freeze({
  ambiguous: 0,
  unconvertible: 1,
  unavailable: 2,
  insufficient: 3,
  sufficient: 4,
});

const MEAL_TYPE_SORT_ORDER = Object.freeze({
  breakfast: 0,
  lunch: 1,
  dinner: 2,
  snack: 3,
});

const normalizeLookupName = (value) => {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().toLowerCase().replace(/\s+/g, " ");
};

const roundQuantity = (value) => Math.round(value * 10000) / 10000;

const toIsoDateString = (value) => {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "string") {
    return value.slice(0, 10);
  }
  return "";
};

const addCandidate = (map, key, value) => {
  if (!key) {
    return;
  }
  if (!map.has(key)) {
    map.set(key, []);
  }
  map.get(key).push(value);
};

const buildCatalogIndex = (ingredients) => {
  const byId = new Map();
  const byNormalizedName = new Map();
  const byAlias = new Map();

  const sorted = [...(Array.isArray(ingredients) ? ingredients : [])].sort(
    (a, b) => String(a._id).localeCompare(String(b._id))
  );

  for (const ing of sorted) {
    const id = String(ing._id);
    byId.set(id, ing);

    const normalizedName = normalizeLookupName(ing.normalizedName || ing.name);
    addCandidate(byNormalizedName, normalizedName, ing);

    if (Array.isArray(ing.aliases)) {
      const seenAliases = new Set();
      for (const alias of ing.aliases) {
        const normalizedAlias = normalizeLookupName(alias);
        if (normalizedAlias && !seenAliases.has(normalizedAlias)) {
          seenAliases.add(normalizedAlias);
          addCandidate(byAlias, normalizedAlias, ing);
        }
      }
    }
  }

  return { byId, byNormalizedName, byAlias };
};

const buildPantryByIngredientId = (pantryItems) => {
  const map = new Map();
  if (!Array.isArray(pantryItems)) {
    return map;
  }
  for (const item of pantryItems) {
    if (!item || !item.ingredientId) {
      continue;
    }
    const ingId =
      typeof item.ingredientId === "object" && item.ingredientId._id
        ? String(item.ingredientId._id)
        : String(item.ingredientId);
    map.set(ingId, item);
  }
  return map;
};

// Exact deterministic resolution priority:
// 1. Explicit ingredientId (catalog ID only; never fall back to name if missing)
// 2. Exact catalog normalizedName
// 3. Exact catalog alias
// 4. Unlinked exact normalizedName (no pantry deduction)
const resolveIngredientIdentity = (recipeIng, catalogIndex) => {
  if (recipeIng.ingredientId) {
    const idStr = String(recipeIng.ingredientId);
    const catalogMatch = catalogIndex.byId.get(idStr);
    if (catalogMatch) {
      return {
        key: `id:${idStr}`,
        matchMethod: "id",
        ambiguous: false,
        ingredient: catalogMatch,
        normalizedName: normalizeLookupName(
          catalogMatch.normalizedName || catalogMatch.name
        ),
        displayName: catalogMatch.name,
      };
    }

    const fallbackName = normalizeLookupName(recipeIng.name);
    return {
      key: `unresolved-id:${idStr}`,
      matchMethod: "id_unresolved",
      ambiguous: false,
      ingredient: null,
      normalizedName: fallbackName,
      displayName: recipeIng.name,
    };
  }

  const keyName = normalizeLookupName(recipeIng.name);
  const nameMatches = catalogIndex.byNormalizedName.get(keyName) || [];
  if (nameMatches.length === 1) {
    const match = nameMatches[0];
    return {
      key: `id:${String(match._id)}`,
      matchMethod: "name",
      ambiguous: false,
      ingredient: match,
      normalizedName: normalizeLookupName(match.normalizedName || match.name),
      displayName: match.name,
    };
  }
  if (nameMatches.length > 1) {
    return {
      key: `ambiguous-name:${keyName}`,
      matchMethod: "name_ambiguous",
      ambiguous: true,
      ingredient: null,
      normalizedName: keyName,
      displayName: recipeIng.name,
    };
  }

  const aliasMatches = catalogIndex.byAlias.get(keyName) || [];
  if (aliasMatches.length === 1) {
    const match = aliasMatches[0];
    return {
      key: `id:${String(match._id)}`,
      matchMethod: "alias",
      ambiguous: false,
      ingredient: match,
      normalizedName: normalizeLookupName(match.normalizedName || match.name),
      displayName: match.name,
    };
  }
  if (aliasMatches.length > 1) {
    return {
      key: `ambiguous-alias:${keyName}`,
      matchMethod: "alias_ambiguous",
      ambiguous: true,
      ingredient: null,
      normalizedName: keyName,
      displayName: recipeIng.name,
    };
  }

  return {
    key: `name:${keyName}`,
    matchMethod: "unlinked_name",
    ambiguous: false,
    ingredient: null,
    normalizedName: keyName,
    displayName: recipeIng.name,
  };
};

const getOrCreateGroup = (groups, resolved) => {
  if (groups.has(resolved.key)) {
    return groups.get(resolved.key);
  }

  const group = {
    key: resolved.key,
    ingredientId: resolved.ingredient ? String(resolved.ingredient._id) : null,
    name: resolved.displayName,
    normalizedName: resolved.normalizedName,
    matchMethod: resolved.matchMethod,
    ambiguous: resolved.ambiguous,
    ingredient: resolved.ingredient,
    canonicalUnit: resolved.ingredient ? resolved.ingredient.canonicalUnit : null,
    hasConvertibleQuantity: false,
    requiredCanonical: 0,
    unconvertibleEntries: [],
    unspecifiedEntries: [],
    sources: [],
  };

  groups.set(resolved.key, group);
  return group;
};

const compareSourceEntries = (a, b) => {
  const dateDiff = a.date.localeCompare(b.date);
  if (dateDiff !== 0) return dateDiff;
  const mealDiff =
    (MEAL_TYPE_SORT_ORDER[a.mealType] ?? 99) -
    (MEAL_TYPE_SORT_ORDER[b.mealType] ?? 99);
  if (mealDiff !== 0) return mealDiff;
  return a.recipeName.localeCompare(b.recipeName);
};

// Pure deterministic shopping-list calculation (no DB writes, never mutates inputs).
function calculateShoppingList({
  mealPlan,
  recipes,
  ingredients,
  pantryItems,
  includeOptional = false,
  now = new Date(),
}) {
  const eligibleMeals = (Array.isArray(mealPlan?.meals) ? mealPlan.meals : []).filter(
    (meal) => meal && meal.status === "planned"
  );

  const recipeById = new Map();
  for (const recipe of Array.isArray(recipes) ? recipes : []) {
    if (recipe && recipe._id) {
      recipeById.set(String(recipe._id), recipe);
    }
  }

  const catalogIndex = buildCatalogIndex(ingredients);
  const pantryByIngredientId = buildPantryByIngredientId(pantryItems);
  const allocatedPantryIds = new Set();

  // Cache resolved recipe ingredients so repeated meals never re-resolve the same recipe.
  const resolvedRecipeCache = new Map();
  const unavailableByRecipeId = new Map();
  const groups = new Map();

  for (const meal of eligibleMeals) {
    const recipeIdStr = String(meal.recipeId);
    const recipe = recipeById.get(recipeIdStr);

    if (!recipe) {
      if (!unavailableByRecipeId.has(recipeIdStr)) {
        unavailableByRecipeId.set(recipeIdStr, {
          recipeId: recipeIdStr,
          recipeName: null,
          reason: "recipe_unavailable",
        });
      }
      continue;
    }

    const recipeServingsValid =
      typeof recipe.servings === "number" &&
      Number.isFinite(recipe.servings) &&
      recipe.servings > 0;
    const mealServingsValid =
      typeof meal.servings === "number" &&
      Number.isFinite(meal.servings) &&
      meal.servings > 0;

    if (!recipeServingsValid) {
      if (!unavailableByRecipeId.has(recipeIdStr)) {
        unavailableByRecipeId.set(recipeIdStr, {
          recipeId: recipeIdStr,
          recipeName: recipe.name,
          reason: "invalid_recipe_servings",
        });
      }
    }

    if (!resolvedRecipeCache.has(recipeIdStr)) {
      const filteredIngredients = (
        Array.isArray(recipe.ingredients) ? recipe.ingredients : []
      ).filter((ing) => includeOptional || ing.required !== false);

      resolvedRecipeCache.set(
        recipeIdStr,
        filteredIngredients.map((ing) => ({
          recipeIng: ing,
          resolved: resolveIngredientIdentity(ing, catalogIndex),
        }))
      );
    }

    const cachedEntries = resolvedRecipeCache.get(recipeIdStr);
    const mealDateStr = toIsoDateString(meal.date);
    const scaleFactor =
      recipeServingsValid && mealServingsValid
        ? meal.servings / recipe.servings
        : null;

    for (const { recipeIng, resolved } of cachedEntries) {
      const group = getOrCreateGroup(groups, resolved);
      const sourceRef = {
        recipeId: recipeIdStr,
        recipeName: recipe.name,
        date: mealDateStr,
        mealType: meal.mealType,
      };
      group.sources.push(sourceRef);

      if (recipeIng.quantity === null || recipeIng.quantity === undefined) {
        group.unspecifiedEntries.push({
          ...sourceRef,
          notes: recipeIng.notes ?? null,
        });
        continue;
      }

      if (scaleFactor === null) {
        group.unconvertibleEntries.push({
          ...sourceRef,
          quantity: recipeIng.quantity,
          unit: recipeIng.unit ?? null,
          reason: !recipeServingsValid
            ? "invalid_recipe_servings"
            : "invalid_meal_servings",
        });
        continue;
      }

      const scaledQty = recipeIng.quantity * scaleFactor;
      if (!Number.isFinite(scaledQty) || scaledQty <= 0) {
        group.unconvertibleEntries.push({
          ...sourceRef,
          quantity: recipeIng.quantity,
          unit: recipeIng.unit ?? null,
          reason: "invalid_scaled_quantity",
        });
        continue;
      }

      if (!recipeIng.unit) {
        group.unconvertibleEntries.push({
          ...sourceRef,
          quantity: roundQuantity(scaledQty),
          unit: null,
          reason: "missing_recipe_unit",
        });
        continue;
      }

      if (!resolved.ingredient) {
        group.unconvertibleEntries.push({
          ...sourceRef,
          quantity: roundQuantity(scaledQty),
          unit: recipeIng.unit,
          reason: resolved.ambiguous
            ? "ambiguous_ingredient"
            : "no_catalog_match",
        });
        continue;
      }

      const converted = convertToCanonical(
        scaledQty,
        recipeIng.unit,
        resolved.ingredient
      );

      if (!converted.ok) {
        group.unconvertibleEntries.push({
          ...sourceRef,
          quantity: roundQuantity(scaledQty),
          unit: recipeIng.unit,
          reason: converted.reason,
        });
        continue;
      }

      group.hasConvertibleQuantity = true;
      group.requiredCanonical += converted.value;
    }
  }

  const allEvaluatedItems = [];
  const summary = {
    totalGroups: 0,
    toBuyCount: 0,
    unavailableCount: 0,
    insufficientCount: 0,
    unconvertibleCount: 0,
    ambiguousCount: 0,
    coveredCount: 0,
  };

  for (const group of groups.values()) {
    summary.totalGroups += 1;

    const requiredQuantity = group.hasConvertibleQuantity
      ? roundQuantity(group.requiredCanonical)
      : null;

    let availableQuantity = null;
    let shortfallQuantity = null;
    let expiredStock = false;
    let expiredPantry = null;
    let pantryUnconvertible = false;
    let hasUsablePantryItem = false;

    if (group.ingredient && !group.ambiguous) {
      const pantryItem = pantryByIngredientId.get(group.ingredientId);
      if (pantryItem && !allocatedPantryIds.has(String(pantryItem._id))) {
        allocatedPantryIds.add(String(pantryItem._id));

        const expiryInfo = getExpiryStatus(pantryItem.expiryDate, { now });
        if (expiryInfo.expiryStatus === "expired") {
          expiredStock = true;
          expiredPantry = {
            id: String(pantryItem._id),
            quantity: pantryItem.quantity,
            unit: pantryItem.unit,
            expiryDate: pantryItem.expiryDate ?? null,
            daysRemaining: expiryInfo.daysRemaining,
          };
          if (requiredQuantity !== null) {
            availableQuantity = 0;
            shortfallQuantity = requiredQuantity;
          }
        } else {
          const pantryConverted = convertToCanonical(
            pantryItem.quantity,
            pantryItem.unit,
            group.ingredient
          );
          if (!pantryConverted.ok) {
            pantryUnconvertible = true;
            group.unconvertibleEntries.push({
              recipeId: null,
              recipeName: null,
              date: "",
              mealType: null,
              quantity: pantryItem.quantity,
              unit: pantryItem.unit,
              reason: `pantry_${pantryConverted.reason}`,
            });
          } else {
            hasUsablePantryItem = true;
            availableQuantity = roundQuantity(pantryConverted.value);
            if (requiredQuantity !== null) {
              shortfallQuantity = roundQuantity(
                Math.max(0, requiredQuantity - availableQuantity)
              );
            }
          }
        }
      } else if (requiredQuantity !== null) {
        availableQuantity = 0;
        shortfallQuantity = requiredQuantity;
      }
    }

    const hasUnspecifiedQuantity = group.unspecifiedEntries.length > 0;
    const hasUnconvertible =
      group.unconvertibleEntries.length > 0 || pantryUnconvertible;

    // Deterministic primary status precedence:
    // 1. ambiguous -> 2. unconvertible -> 3. unavailable -> 4. insufficient -> 5. sufficient
    let status;
    if (group.ambiguous) {
      status = "ambiguous";
    } else if (hasUnconvertible || hasUnspecifiedQuantity) {
      status = "unconvertible";
    } else if (!hasUsablePantryItem) {
      status = "unavailable";
    } else if (
      requiredQuantity !== null &&
      availableQuantity + QUANTITY_EPSILON < requiredQuantity
    ) {
      status = "insufficient";
    } else {
      status = "sufficient";
    }

    const needsManualReview =
      group.ambiguous || hasUnconvertible || hasUnspecifiedQuantity;

    if (status === "sufficient") {
      summary.coveredCount += 1;
      continue;
    }

    summary.toBuyCount += 1;
    if (status === "ambiguous") summary.ambiguousCount += 1;
    else if (status === "unconvertible") summary.unconvertibleCount += 1;
    else if (status === "unavailable") summary.unavailableCount += 1;
    else if (status === "insufficient") summary.insufficientCount += 1;

    group.sources.sort(compareSourceEntries);
    group.unconvertibleEntries.sort(compareSourceEntries);
    group.unspecifiedEntries.sort(compareSourceEntries);

    allEvaluatedItems.push({
      key: group.key,
      ingredientId: group.ingredientId,
      name: group.name,
      normalizedName: group.normalizedName,
      matchMethod: group.matchMethod,
      status,
      needsManualReview,
      canonicalUnit: group.canonicalUnit,
      requiredQuantity,
      availableQuantity,
      shortfallQuantity,
      expiredStock,
      expiredPantry,
      hasUnspecifiedQuantity,
      unconvertibleEntries: group.unconvertibleEntries,
      unspecifiedEntries: group.unspecifiedEntries,
      sources: group.sources,
    });
  }

  allEvaluatedItems.sort((a, b) => {
    const statusDiff =
      (STATUS_SORT_ORDER[a.status] ?? 99) -
      (STATUS_SORT_ORDER[b.status] ?? 99);
    if (statusDiff !== 0) return statusDiff;
    const nameDiff = a.normalizedName.localeCompare(b.normalizedName);
    if (nameDiff !== 0) return nameDiff;
    return a.key.localeCompare(b.key);
  });

  const unavailableRecipes = [...unavailableByRecipeId.values()].sort((a, b) =>
    a.recipeId.localeCompare(b.recipeId)
  );

  return {
    items: allEvaluatedItems,
    summary,
    meta: {
      mealPlanId: mealPlan?._id ? String(mealPlan._id) : null,
      mealsEvaluated: eligibleMeals.length,
      includeOptional: Boolean(includeOptional),
      unavailableRecipes,
    },
  };
}

// Performs exactly 4 batch reads without mutating any DB records.
async function generateShoppingListForMealPlan({
  planId,
  userId,
  includeOptional = false,
  now = new Date(),
}) {
  // 1. MealPlan scoped by owner
  const mealPlan = await MealPlan.findOne(
    { _id: planId, userId },
    { _id: 1, meals: 1 }
  ).lean();

  if (!mealPlan) {
    return null;
  }

  const eligibleMeals = (Array.isArray(mealPlan.meals) ? mealPlan.meals : []).filter(
    (meal) => meal && meal.status === "planned"
  );

  const distinctRecipeIds = [
    ...new Set(eligibleMeals.map((meal) => String(meal.recipeId))),
  ];

  if (distinctRecipeIds.length === 0) {
    return calculateShoppingList({
      mealPlan,
      recipes: [],
      ingredients: [],
      pantryItems: [],
      includeOptional,
      now,
    });
  }

  // 2. All distinct published Recipe documents referenced by eligible meals
  const recipes = await Recipe.find(
    { _id: { $in: distinctRecipeIds }, isPublished: true },
    { _id: 1, name: 1, servings: 1, ingredients: 1 }
  ).lean();

  const explicitIds = new Set();
  const normalizedNames = new Set();

  for (const recipe of recipes) {
    const ings = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    for (const ing of ings) {
      if (!includeOptional && ing.required === false) {
        continue;
      }
      if (ing.ingredientId) {
        explicitIds.add(String(ing.ingredientId));
      } else {
        const key = normalizeLookupName(ing.name);
        if (key) {
          normalizedNames.add(key);
        }
      }
    }
  }

  const orClauses = [];
  if (explicitIds.size > 0) {
    orClauses.push({ _id: { $in: [...explicitIds] } });
  }
  if (normalizedNames.size > 0) {
    const nameList = [...normalizedNames];
    orClauses.push({ normalizedName: { $in: nameList } });
    orClauses.push({ aliases: { $in: nameList } });
  }

  // 3. Matching Ingredient catalog records & 4. All PantryItems scoped by owner
  const [ingredients, pantryItems] = await Promise.all([
    orClauses.length > 0
      ? Ingredient.find(
          { $or: orClauses },
          {
            _id: 1,
            name: 1,
            normalizedName: 1,
            aliases: 1,
            unitType: 1,
            canonicalUnit: 1,
            defaultUnit: 1,
            unitConversions: 1,
          }
        ).lean()
      : Promise.resolve([]),
    PantryItem.find(
      { userId },
      { _id: 1, ingredientId: 1, quantity: 1, unit: 1, expiryDate: 1 }
    ).lean(),
  ]);

  return calculateShoppingList({
    mealPlan,
    recipes,
    ingredients,
    pantryItems,
    includeOptional,
    now,
  });
}

module.exports = {
  normalizeLookupName,
  buildCatalogIndex,
  calculateShoppingList,
  generateShoppingListForMealPlan,
};
