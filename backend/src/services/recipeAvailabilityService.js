const Recipe = require("../models/Recipe");
const PantryItem = require("../models/PantryItem");
const { convertToCanonical } = require("../utils/unitConversion");
const { getExpiryStatus } = require("../utils/pantryStatus");

const QUANTITY_EPSILON = 1e-9;

const normalizeLookupName = (value) => {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().toLowerCase().replace(/\s+/g, " ");
};

const addToLookupMap = (map, key, entry) => {
  if (!key) {
    return;
  }
  if (!map.has(key)) {
    map.set(key, []);
  }
  map.get(key).push(entry);
};

const formatPantryMatchSummary = (entry, expiryInfo) => ({
  id: String(entry.pantryItem._id),
  ingredientId: String(entry.ingredient._id),
  ingredientName: entry.ingredient.name,
  quantity: entry.pantryItem.quantity,
  unit: entry.pantryItem.unit,
  expiryDate: entry.pantryItem.expiryDate ?? null,
  daysRemaining: expiryInfo.daysRemaining,
  expiryStatus: expiryInfo.expiryStatus,
});

const buildPantryIndex = (pantryItems, now) => {
  const byIngredientId = new Map();
  const byNormalizedName = new Map();
  const byAlias = new Map();
  const stockByPantryId = new Map();

  // Sort deterministically by ingredient ID before building lookup arrays
  const validEntries = pantryItems
    .filter((item) => item && item.ingredientId && typeof item.ingredientId === "object")
    .map((item) => {
      const ingredient = item.ingredientId;
      const expiryInfo = getExpiryStatus(item.expiryDate, { now });
      return {
        pantryItem: item,
        ingredient,
        expiryInfo,
      };
    })
    .sort((a, b) => String(a.ingredient._id).localeCompare(String(b.ingredient._id)));

  for (const entry of validEntries) {
    const ingId = String(entry.ingredient._id);
    byIngredientId.set(ingId, entry);

    const normalizedName = normalizeLookupName(entry.ingredient.normalizedName);
    addToLookupMap(byNormalizedName, normalizedName, entry);

    if (Array.isArray(entry.ingredient.aliases)) {
      const seenAliases = new Set();
      for (const alias of entry.ingredient.aliases) {
        const normalizedAlias = normalizeLookupName(alias);
        if (normalizedAlias && !seenAliases.has(normalizedAlias)) {
          seenAliases.add(normalizedAlias);
          addToLookupMap(byAlias, normalizedAlias, entry);
        }
      }
    }

    if (entry.expiryInfo.expiryStatus !== "expired") {
      const converted = convertToCanonical(
        entry.pantryItem.quantity,
        entry.pantryItem.unit,
        entry.ingredient
      );
      stockByPantryId.set(String(entry.pantryItem._id), {
        canonicalUnit: converted.ok ? converted.unit : null,
        remainingCanonical: converted.ok ? converted.value : null,
        conversionOk: converted.ok,
        conversionReason: converted.ok ? null : converted.reason,
        conversionMessage: converted.ok ? null : converted.message,
      });
    }
  }

  return { byIngredientId, byNormalizedName, byAlias, stockByPantryId };
};

const resolveRecipeIngredientMatch = (recipeIng, pantryIndex) => {
  // Prefer exact Ingredient ID match; never fall back to name/alias when an ID is set.
  if (recipeIng.ingredientId) {
    const found = pantryIndex.byIngredientId.get(String(recipeIng.ingredientId));
    if (!found) {
      return { status: "missing", reason: "not_in_pantry", matchMethod: "id", entry: null };
    }
    return { status: "matched", matchMethod: "id", entry: found };
  }

  const key = normalizeLookupName(recipeIng.name);
  const nameMatches = pantryIndex.byNormalizedName.get(key) || [];
  if (nameMatches.length === 1) {
    return { status: "matched", matchMethod: "name", entry: nameMatches[0] };
  }
  if (nameMatches.length > 1) {
    return {
      status: "ambiguous",
      reason: "ambiguous_name_match",
      matchMethod: "name",
      entry: null,
    };
  }

  const aliasMatches = pantryIndex.byAlias.get(key) || [];
  if (aliasMatches.length === 1) {
    return { status: "matched", matchMethod: "alias", entry: aliasMatches[0] };
  }
  if (aliasMatches.length > 1) {
    return {
      status: "ambiguous",
      reason: "ambiguous_alias_match",
      matchMethod: "alias",
      entry: null,
    };
  }

  return { status: "missing", reason: "not_in_pantry", matchMethod: null, entry: null };
};

const hasExplicitQuantity = (recipeIng) =>
  recipeIng.quantity !== null && recipeIng.quantity !== undefined;

const evaluateRecipeIngredient = (
  recipeIng,
  resolution,
  pantryIndex,
  sharingInfo
) => {
  const baseResult = {
    name: recipeIng.name,
    required: recipeIng.required !== false,
    recipeQuantity: recipeIng.quantity ?? null,
    recipeUnit: recipeIng.unit ?? null,
    matchMethod: resolution.matchMethod,
    sharedUnquantifiedStock: false,
    conversion: null,
    pantryItem: null,
  };

  if (resolution.status !== "matched") {
    return {
      ...baseResult,
      status: resolution.status,
      reason: resolution.reason,
    };
  }

  const entry = resolution.entry;
  const pantryId = String(entry.pantryItem._id);
  const isSharedWithUnquantified =
    (sharingInfo.matchCountByPantryId.get(pantryId) || 0) > 1 &&
    sharingInfo.unquantifiedPantryIds.has(pantryId);

  baseResult.sharedUnquantifiedStock = isSharedWithUnquantified;
  baseResult.pantryItem = formatPantryMatchSummary(entry, entry.expiryInfo);

  // Expired pantry items must never count as available (items expiring today ARE usable).
  if (entry.expiryInfo.expiryStatus === "expired") {
    return {
      ...baseResult,
      status: "expired",
      reason: "expired",
    };
  }

  const stock = pantryIndex.stockByPantryId.get(pantryId);

  // Unspecified recipe quantity ("to taste"): never invent a deduction amount.
  // Evaluated after quantified lines of the same requirement tier so stock depletion is order-independent.
  if (!hasExplicitQuantity(recipeIng)) {
    if (stock.conversionOk && stock.remainingCanonical <= QUANTITY_EPSILON) {
      return {
        ...baseResult,
        status: "insufficient",
        reason: "already_allocated",
        conversion: {
          canonicalUnit: stock.canonicalUnit,
          requiredQuantity: null,
          availableQuantity: 0,
          shortfallQuantity: null,
        },
      };
    }

    return {
      ...baseResult,
      status: "available",
      reason: isSharedWithUnquantified
        ? "shared_unquantified_stock"
        : "quantity_not_required",
    };
  }

  if (!recipeIng.unit) {
    return {
      ...baseResult,
      status: "unit_mismatch",
      reason: "missing_recipe_unit",
    };
  }

  if (!stock.conversionOk) {
    return {
      ...baseResult,
      status: "unit_mismatch",
      reason: stock.conversionReason || "incompatible_dimension",
    };
  }

  const requiredConverted = convertToCanonical(
    recipeIng.quantity,
    recipeIng.unit,
    entry.ingredient
  );

  if (!requiredConverted.ok) {
    return {
      ...baseResult,
      status: "unit_mismatch",
      reason: requiredConverted.reason,
    };
  }

  const requiredCanonical = requiredConverted.value;
  const availableBefore = stock.remainingCanonical;

  if (availableBefore <= QUANTITY_EPSILON) {
    return {
      ...baseResult,
      status: "insufficient",
      reason: "already_allocated",
      conversion: {
        canonicalUnit: stock.canonicalUnit,
        requiredQuantity: requiredCanonical,
        availableQuantity: 0,
        shortfallQuantity: requiredCanonical,
      },
    };
  }

  if (availableBefore + QUANTITY_EPSILON >= requiredCanonical) {
    stock.remainingCanonical = Math.max(0, availableBefore - requiredCanonical);
    return {
      ...baseResult,
      status: "available",
      reason: "sufficient_quantity",
      conversion: {
        canonicalUnit: stock.canonicalUnit,
        requiredQuantity: requiredCanonical,
        availableQuantity: availableBefore,
        shortfallQuantity: 0,
      },
    };
  }

  // Consume partial remainder so subsequent recipe lines cannot double-count it.
  stock.remainingCanonical = 0;
  return {
    ...baseResult,
    status: "insufficient",
    reason: "insufficient_quantity",
    conversion: {
      canonicalUnit: stock.canonicalUnit,
      requiredQuantity: requiredCanonical,
      availableQuantity: availableBefore,
      shortfallQuantity: Math.max(0, requiredCanonical - availableBefore),
    },
  };
};

const cloneStockMap = (stockByPantryId) => {
  const cloned = new Map();
  for (const [id, stock] of stockByPantryId.entries()) {
    cloned.set(id, { ...stock });
  }
  return cloned;
};

// Pure evaluation of one recipe against a prebuilt pantry index.
// Clones remaining stock so evaluating multiple recipes never mutates shared index state.
function evaluateRecipeAgainstPantryIndex(recipe, pantryIndex) {
  const localPantryIndex = {
    byIngredientId: pantryIndex.byIngredientId,
    byNormalizedName: pantryIndex.byNormalizedName,
    byAlias: pantryIndex.byAlias,
    stockByPantryId: cloneStockMap(pantryIndex.stockByPantryId),
  };

  const recipeIngredients = Array.isArray(recipe.ingredients)
    ? recipe.ingredients
    : [];

  // Pre-resolve every line so shared unquantified pantry usage is detectable across all passes.
  const matchCountByPantryId = new Map();
  const unquantifiedPantryIds = new Set();
  const indexed = recipeIngredients.map((item, index) => {
    const resolution = resolveRecipeIngredientMatch(item, localPantryIndex);
    if (resolution.status === "matched") {
      const pantryId = String(resolution.entry.pantryItem._id);
      matchCountByPantryId.set(
        pantryId,
        (matchCountByPantryId.get(pantryId) || 0) + 1
      );
      if (!hasExplicitQuantity(item)) {
        unquantifiedPantryIds.add(pantryId);
      }
    }
    return { item, index, resolution };
  });

  const sharingInfo = { matchCountByPantryId, unquantifiedPantryIds };

  // Deterministic 4-pass priority allocation:
  //   1. Required with explicit quantity
  //   2. Required with unspecified quantity (null)
  //   3. Optional with explicit quantity
  //   4. Optional with unspecified quantity (null)
  const passPriority = (item) => {
    const isRequired = item.required !== false;
    const quantified = hasExplicitQuantity(item);
    if (isRequired && quantified) return 0;
    if (isRequired && !quantified) return 1;
    if (!isRequired && quantified) return 2;
    return 3;
  };

  const allocationOrder = [...indexed].sort((a, b) => {
    const priorityDiff = passPriority(a.item) - passPriority(b.item);
    return priorityDiff !== 0 ? priorityDiff : a.index - b.index;
  });

  // Evaluate in priority order, then emit results in original recipe ingredient order.
  const evaluated = new Array(recipeIngredients.length);
  for (const { item, index, resolution } of allocationOrder) {
    evaluated[index] = evaluateRecipeIngredient(
      item,
      resolution,
      localPantryIndex,
      sharingInfo
    );
  }

  const summary = {
    totalIngredients: evaluated.length,
    requiredCount: 0,
    optionalCount: 0,
    availableRequiredCount: 0,
    missingRequiredCount: 0,
    insufficientRequiredCount: 0,
    expiredRequiredCount: 0,
    unitMismatchRequiredCount: 0,
    ambiguousRequiredCount: 0,
    missingOptionalCount: 0,
  };

  for (const entry of evaluated) {
    if (entry.required) {
      summary.requiredCount += 1;
      if (entry.status === "available") summary.availableRequiredCount += 1;
      else if (entry.status === "missing") summary.missingRequiredCount += 1;
      else if (entry.status === "insufficient")
        summary.insufficientRequiredCount += 1;
      else if (entry.status === "expired") summary.expiredRequiredCount += 1;
      else if (entry.status === "unit_mismatch")
        summary.unitMismatchRequiredCount += 1;
      else if (entry.status === "ambiguous")
        summary.ambiguousRequiredCount += 1;
    } else {
      summary.optionalCount += 1;
      if (entry.status !== "available") {
        summary.missingOptionalCount += 1;
      }
    }
  }

  const availabilityPercent =
    summary.requiredCount === 0
      ? 0
      : Math.round((summary.availableRequiredCount / summary.requiredCount) * 100);

  const isCookable =
    summary.requiredCount > 0 &&
    summary.availableRequiredCount === summary.requiredCount;

  return {
    recipe: {
      id: String(recipe._id),
      slug: recipe.slug,
      name: recipe.name,
      servings: recipe.servings,
    },
    isCookable,
    availabilityPercent,
    summary,
    ingredients: evaluated,
  };
}

async function calculateRecipeAvailability({
  recipeId,
  userId,
  now = new Date(),
}) {
  const recipe = await Recipe.findOne(
    { _id: recipeId, isPublished: true },
    { _id: 1, slug: 1, name: 1, servings: 1, ingredients: 1 }
  ).lean();

  if (!recipe) {
    return null;
  }

  const pantryItems = await PantryItem.find({ userId })
    .populate({
      path: "ingredientId",
      select:
        "name normalizedName category aliases unitType canonicalUnit defaultUnit unitConversions allergens",
    })
    .lean();

  const pantryIndex = buildPantryIndex(pantryItems, now);
  return evaluateRecipeAgainstPantryIndex(recipe, pantryIndex);
}

module.exports = {
  buildPantryIndex,
  evaluateRecipeAgainstPantryIndex,
  calculateRecipeAvailability,
};
