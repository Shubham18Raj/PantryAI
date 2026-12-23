const User = require("../models/User");
const Recipe = require("../models/Recipe");
const Ingredient = require("../models/Ingredient");
const PantryItem = require("../models/PantryItem");
const defaultCatalogSeed = require("../data/substitutions.seed.json");
const {
  substitutionCatalogSchema,
  SUBSTITUTION_CONTEXT_OPTIONS,
} = require("../validators/substitutionValidators");
const { normalizeAllergenList } = require("../utils/allergenNormalization");
const { convertToCanonical, convertUnit } = require("../utils/unitConversion");
const {
  computePantryStatus,
  DEFAULT_EXPIRING_SOON_DAYS,
} = require("../utils/pantryStatus");
const { buildPantryIndex } = require("./recipeAvailabilityService");
const { normalizeLookupName, buildCatalogIndex } = require("./shoppingListService");

const QUANTITY_EPSILON = 1e-9;

const SUBSTITUTION_SAFETY_NOTICE =
  "Declared allergen metadata cannot guarantee the absence of cross-contamination. Always verify product labels, food freshness, and safe cooking temperatures.";

const INGREDIENT_SAFE_SELECT =
  "name normalizedName category aliases unitType canonicalUnit defaultUnit unitConversions allergens";

const RECIPE_SAFE_PROJECTION = Object.freeze({
  _id: 1,
  slug: 1,
  name: 1,
  category: 1,
  cuisine: 1,
  ingredients: 1,
  instructions: 1,
});

const RATIO_CONFIDENCE_RANK = Object.freeze({
  exact: 3,
  approximate: 2,
  depends_on_recipe: 1,
  none: 0,
});

const AVAILABILITY_RANK = Object.freeze({
  fresh_sufficient: 0,
  limited_or_expiring: 1,
  quantity_unknown: 2,
  unavailable: 3,
});

const CONTEXT_KEYWORD_RULES = Object.freeze([
  { context: "whipping", pattern: /\b(?:whip|whipped|whipping)\b/ },
  { context: "scrambling", pattern: /\b(?:scramble|scrambled|scrambling)\b/ },
  { context: "omelet", pattern: /\b(?:omelet|omelette|frittata)\b/ },
  { context: "breading", pattern: /\b(?:breading|dredge|coat in flour)\b/ },
  { context: "thickening", pattern: /\b(?:thicken|thickening|slurry|roux)\b/ },
  { context: "stir-fry", pattern: /\b(?:stir[- ]fry|wok)\b/ },
  { context: "sauteing", pattern: /\b(?:saut[eé]|pan[- ]cook)\b/ },
  { context: "roasting", pattern: /\b(?:roast|roasted|roasting)\b/ },
  { context: "frying", pattern: /\b(?:deep[- ]fry|pan[- ]fry|shallow[- ]fry)\b/ },
  { context: "baking", pattern: /\b(?:bake|baked|baking|oven|muffin|cake|bread|batter)\b/ },
  { context: "marinade", pattern: /\b(?:marinade|marinate)\b/ },
  { context: "dressing", pattern: /\b(?:dressing|vinaigrette)\b/ },
  { context: "curry", pattern: /\b(?:curry|masala|dal)\b/ },
  { context: "boiling", pattern: /\b(?:boil|boiled|boiling)\b/ },
  { context: "simmering", pattern: /\b(?:simmer|simmered|simmering)\b/ },
  { context: "garnish", pattern: /\b(?:garnish|sprinkle on top|serve topped)\b/ },
]);

const CATEGORY_TO_CONTEXT = Object.freeze({
  soup: "soup",
  salad: "salad",
  beverage: "beverage",
  dessert: "dessert",
  breakfast: "breakfast",
  side: "side",
});

const VALID_CONTEXT_SET = new Set(SUBSTITUTION_CONTEXT_OPTIONS);

function roundQuantity(value) {
  return Math.round(value * 10000) / 10000;
}

function createSubstitutionError(code, statusCode, message) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
}

function normalizeTagList(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  const seen = new Set();
  const result = [];
  for (const item of values) {
    if (typeof item === "string") {
      const normalized = normalizeLookupName(item);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
  }
  return result;
}

function deepFreezeRule(rule) {
  const frozenSubstitutes = rule.substitutes.map((sub) =>
    Object.freeze({
      ...sub,
      contexts: Object.freeze([...sub.contexts]),
      excludedContexts: Object.freeze([...sub.excludedContexts]),
      verifiedAllergens: Object.freeze([...sub.verifiedAllergens]),
      compatibleDiets: Object.freeze([...sub.compatibleDiets]),
      ratio: sub.ratio ? Object.freeze({ ...sub.ratio }) : null,
    })
  );

  return Object.freeze({
    ...rule,
    culinaryFunctions: Object.freeze([...rule.culinaryFunctions]),
    substitutes: Object.freeze(frozenSubstitutes),
  });
}

function loadSubstitutionCatalog(rawCatalog = defaultCatalogSeed) {
  const parsed = substitutionCatalogSchema.safeParse(rawCatalog);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid substitution catalog: ${details}`);
  }

  const bySource = new Map();
  for (const rule of parsed.data) {
    const frozen = deepFreezeRule(rule);
    bySource.set(frozen.sourceNormalizedName, frozen);
  }

  return Object.freeze({
    size: bySource.size,
    getRule: (sourceNormalizedName) =>
      bySource.get(normalizeLookupName(sourceNormalizedName)) || null,
    listSources: () => [...bySource.keys()],
  });
}

const DEFAULT_CATALOG = loadSubstitutionCatalog(defaultCatalogSeed);

function resolveIngredientFromCatalog({
  ingredientId,
  ingredientName,
  catalogIndex,
}) {
  if (ingredientId !== undefined && ingredientId !== null && ingredientId !== "") {
    const idStr = String(ingredientId);
    const found = catalogIndex.byId.get(idStr);
    if (!found) {
      throw createSubstitutionError(
        "INGREDIENT_NOT_FOUND",
        404,
        "Ingredient could not be found."
      );
    }

    if (ingredientName !== undefined && ingredientName !== null && String(ingredientName).trim() !== "") {
      const normalizedInput = normalizeLookupName(ingredientName);
      const allowedNames = new Set([
        normalizeLookupName(found.normalizedName || found.name),
        ...(Array.isArray(found.aliases)
          ? found.aliases.map((alias) => normalizeLookupName(alias))
          : []),
      ]);
      if (!allowedNames.has(normalizedInput)) {
        throw createSubstitutionError(
          "CONFLICTING_IDENTIFIER",
          400,
          "Ingredient ID and ingredient name refer to different ingredients."
        );
      }
    }

    return { ingredient: found, matchMethod: "id" };
  }

  const normalized = normalizeLookupName(ingredientName);
  if (!normalized) {
    throw createSubstitutionError(
      "INGREDIENT_IDENTIFIER_REQUIRED",
      400,
      "An ingredient ID or ingredient name is required."
    );
  }

  const nameMatches = catalogIndex.byNormalizedName.get(normalized) || [];
  if (nameMatches.length === 1) {
    return { ingredient: nameMatches[0], matchMethod: "name" };
  }
  if (nameMatches.length > 1) {
    throw createSubstitutionError(
      "AMBIGUOUS_INGREDIENT",
      409,
      "Ingredient name matches multiple catalog entries."
    );
  }

  const aliasMatches = catalogIndex.byAlias.get(normalized) || [];
  if (aliasMatches.length === 1) {
    return { ingredient: aliasMatches[0], matchMethod: "alias" };
  }
  if (aliasMatches.length > 1) {
    throw createSubstitutionError(
      "AMBIGUOUS_INGREDIENT",
      409,
      "Ingredient alias matches multiple catalog entries."
    );
  }

  throw createSubstitutionError(
    "INGREDIENT_NOT_FOUND",
    404,
    "Ingredient could not be found."
  );
}

function resolveRecipeIngredientLine({
  recipe,
  ingredientId,
  ingredientName,
  catalogIndex,
}) {
  const lines = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  if (lines.length === 0) {
    throw createSubstitutionError(
      "RECIPE_INGREDIENT_NOT_FOUND",
      404,
      "Requested ingredient was not found in this recipe."
    );
  }

  const hasId = ingredientId !== undefined && ingredientId !== null && ingredientId !== "";
  const normalizedName = normalizeLookupName(ingredientName);

  if (!hasId && !normalizedName) {
    throw createSubstitutionError(
      "INGREDIENT_IDENTIFIER_REQUIRED",
      400,
      "An ingredient ID or ingredient name is required."
    );
  }

  // First try exact ingredientId match on recipe lines if an ID was requested.
  let matches = [];
  if (hasId) {
    const idStr = String(ingredientId);
    const idMatched = lines.filter(
      (line) => line.ingredientId && String(line.ingredientId) === idStr
    );
    if (idMatched.length > 0) {
      matches = idMatched;
    } else {
      // Seeded recipes often have ingredientId: null — resolve each line via catalog.
      const catalogTarget = resolveIngredientFromCatalog({
        ingredientId: idStr,
        ingredientName,
        catalogIndex,
      }).ingredient;
      const targetNames = new Set([
        normalizeLookupName(catalogTarget.normalizedName || catalogTarget.name),
        ...(Array.isArray(catalogTarget.aliases)
          ? catalogTarget.aliases.map(normalizeLookupName)
          : []),
      ]);
      matches = lines.filter((line) =>
        targetNames.has(normalizeLookupName(line.name))
      );
    }
  } else {
    // Match direct line name first, then fall back to exact catalog name/alias resolution.
    const exactLineMatches = lines.filter(
      (line) => normalizeLookupName(line.name) === normalizedName
    );
    if (exactLineMatches.length > 0) {
      matches = exactLineMatches;
    } else {
      const catalogTarget = resolveIngredientFromCatalog({
        ingredientName: normalizedName,
        catalogIndex,
      }).ingredient;
      const targetId = String(catalogTarget._id);
      const targetNames = new Set([
        normalizeLookupName(catalogTarget.normalizedName || catalogTarget.name),
        ...(Array.isArray(catalogTarget.aliases)
          ? catalogTarget.aliases.map(normalizeLookupName)
          : []),
      ]);
      matches = lines.filter((line) => {
        if (line.ingredientId && String(line.ingredientId) === targetId) {
          return true;
        }
        return targetNames.has(normalizeLookupName(line.name));
      });
    }
  }

  if (matches.length === 0) {
    throw createSubstitutionError(
      "RECIPE_INGREDIENT_NOT_FOUND",
      404,
      "Requested ingredient was not found in this recipe."
    );
  }

  if (matches.length > 1) {
    throw createSubstitutionError(
      "AMBIGUOUS_INGREDIENT",
      409,
      "Multiple lines in this recipe match the requested ingredient."
    );
  }

  const line = matches[0];
  const resolvedSource = resolveIngredientFromCatalog({
    ingredientId: line.ingredientId || (hasId ? ingredientId : undefined),
    ingredientName: line.ingredientId ? undefined : line.name,
    catalogIndex,
  });

  return {
    line,
    ingredient: resolvedSource.ingredient,
    matchMethod: resolvedSource.matchMethod,
  };
}

function inferRecipeContext({ recipe, recipeLine, explicitContext }) {
  if (explicitContext !== undefined && explicitContext !== null && explicitContext !== "") {
    const normalized = normalizeLookupName(explicitContext);
    if (!VALID_CONTEXT_SET.has(normalized)) {
      throw createSubstitutionError(
        "INVALID_SUBSTITUTION_CONTEXT",
        400,
        "Unsupported substitution cooking context."
      );
    }
    return {
      primaryContext: normalized,
      detectedContexts: [normalized],
      contextSource: "explicit",
    };
  }

  if (!recipe) {
    return {
      primaryContext: "general",
      detectedContexts: [],
      contextSource: "uncertain",
    };
  }

  const detected = new Set();

  if (typeof recipe.category === "string") {
    const mapped = CATEGORY_TO_CONTEXT[normalizeLookupName(recipe.category)];
    if (mapped) {
      detected.add(mapped);
    }
  }

  const textParts = [];
  if (typeof recipeLine?.notes === "string") {
    textParts.push(recipeLine.notes);
  }
  if (Array.isArray(recipe.instructions)) {
    textParts.push(...recipe.instructions);
  }
  const combinedText = textParts.join(" ").toLowerCase();

  for (const rule of CONTEXT_KEYWORD_RULES) {
    if (rule.pattern.test(combinedText)) {
      detected.add(rule.context);
    }
  }

  const detectedContexts = [...detected];
  if (detectedContexts.length === 0) {
    return {
      primaryContext: "general",
      detectedContexts: [],
      contextSource: "uncertain",
    };
  }

  return {
    primaryContext: detectedContexts[0],
    detectedContexts,
    contextSource: "inferred",
  };
}

function evaluateContextEligibility(candidate, recipeContext) {
  const allowed = new Set(candidate.contexts);
  const excluded = new Set(candidate.excludedContexts || []);

  // Any detected/explicit conflicting excluded context immediately disqualifies the candidate.
  for (const ctx of recipeContext.detectedContexts) {
    if (excluded.has(ctx)) {
      return { eligible: false, matchType: "excluded" };
    }
  }
  if (excluded.has(recipeContext.primaryContext)) {
    return { eligible: false, matchType: "excluded" };
  }

  if (recipeContext.contextSource === "uncertain") {
    // When context is uncertain, allow ONLY candidates explicitly marked safe for "general".
    return allowed.has("general")
      ? { eligible: true, matchType: "general" }
      : { eligible: false, matchType: "not_general" };
  }

  if (recipeContext.contextSource === "explicit") {
    if (allowed.has(recipeContext.primaryContext)) {
      return {
        eligible: true,
        matchType:
          recipeContext.primaryContext === "general" ? "general" : "specific",
      };
    }
    if (allowed.has("general")) {
      return { eligible: true, matchType: "general" };
    }
    return { eligible: false, matchType: "incompatible" };
  }

  // Inferred recipe context: require a specific match among detected contexts, or "general".
  for (const ctx of recipeContext.detectedContexts) {
    if (allowed.has(ctx)) {
      return { eligible: true, matchType: "specific" };
    }
  }
  if (allowed.has("general")) {
    return { eligible: true, matchType: "general" };
  }
  return { eligible: false, matchType: "incompatible" };
}

function evaluateDietCompatibility(candidate, userDiets) {
  if (userDiets.length === 0) {
    return true;
  }
  const compatible = new Set(candidate.compatibleDiets || []);
  for (const diet of userDiets) {
    if (diet === "vegetarian") {
      // Vegan satisfies vegetarian; eggetarian stays distinct.
      if (!compatible.has("vegetarian") && !compatible.has("vegan")) {
        return false;
      }
    } else if (!compatible.has(diet)) {
      return false;
    }
  }
  return true;
}

function isIngredientExcluded(targetIngredient, excludedNames) {
  if (excludedNames.size === 0) {
    return false;
  }
  const primary = normalizeLookupName(
    targetIngredient.normalizedName || targetIngredient.name
  );
  if (primary && excludedNames.has(primary)) {
    return true;
  }
  if (Array.isArray(targetIngredient.aliases)) {
    for (const alias of targetIngredient.aliases) {
      if (excludedNames.has(normalizeLookupName(alias))) {
        return true;
      }
    }
  }
  return false;
}

function evaluateRatioAndRequirement({
  candidate,
  sourceIngredient,
  targetIngredient,
  sourceQuantity,
  sourceUnit,
}) {
  const ratio = candidate.ratio;
  if (!ratio) {
    return {
      suggestedQuantity: null,
      requiredCanonical: null,
      canonicalUnit: targetIngredient.canonicalUnit,
      quantityReason: "no_reliable_ratio",
    };
  }

  const hasQty =
    typeof sourceQuantity === "number" &&
    Number.isFinite(sourceQuantity) &&
    sourceQuantity > 0;
  const normalizedSourceUnit = normalizeLookupName(sourceUnit);

  if (!hasQty || !normalizedSourceUnit) {
    return {
      suggestedQuantity: null,
      requiredCanonical: null,
      canonicalUnit: targetIngredient.canonicalUnit,
      quantityReason: "missing_source_quantity",
    };
  }

  const convertedSource = convertUnit(
    sourceQuantity,
    normalizedSourceUnit,
    ratio.sourceUnit,
    sourceIngredient
  );
  if (!convertedSource.ok) {
    return {
      suggestedQuantity: null,
      requiredCanonical: null,
      canonicalUnit: targetIngredient.canonicalUnit,
      quantityReason: convertedSource.reason || "source_unit_incompatible",
    };
  }

  const targetNeeded =
    (convertedSource.value / ratio.sourceAmount) * ratio.targetAmount;
  const roundedNeeded = roundQuantity(targetNeeded);

  const dependsOnRecipe = ratio.confidence === "depends_on_recipe";
  const suggestedQuantity = {
    quantity: roundedNeeded,
    unit: ratio.targetUnit,
    isPrecise: ratio.confidence === "exact",
    dependsOnRecipe,
  };

  // Never treat a recipe-dependent estimate as an exact pantry sufficiency requirement.
  if (dependsOnRecipe) {
    return {
      suggestedQuantity,
      requiredCanonical: null,
      canonicalUnit: targetIngredient.canonicalUnit,
      quantityReason: "depends_on_recipe",
    };
  }

  const convertedTargetReq = convertToCanonical(
    targetNeeded,
    ratio.targetUnit,
    targetIngredient
  );
  if (!convertedTargetReq.ok) {
    return {
      suggestedQuantity,
      requiredCanonical: null,
      canonicalUnit: targetIngredient.canonicalUnit,
      quantityReason: convertedTargetReq.reason || "target_unit_incompatible",
    };
  }

  return {
    suggestedQuantity,
    requiredCanonical: roundQuantity(convertedTargetReq.value),
    canonicalUnit: convertedTargetReq.canonicalUnit,
    quantityReason: null,
  };
}

function evaluateCandidatePantryAvailability({
  targetIngredient,
  pantryIndex,
  requirement,
  expiringSoonDays,
  now,
}) {
  const entry = pantryIndex.byIngredientId.get(String(targetIngredient._id));
  if (!entry) {
    return {
      status: "unavailable",
      hasExpiredOnly: false,
      availableQuantity: null,
      availableUnit: null,
      requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
      requiredUnit: requirement.suggestedQuantity?.unit ?? null,
      availableCanonical: null,
      requiredCanonical: requirement.requiredCanonical,
      shortfallCanonical: null,
      canonicalUnit: requirement.canonicalUnit,
      expiryStatus: null,
      daysRemaining: null,
      isLowStock: false,
      reason: "not_in_pantry",
    };
  }

  const statusInfo = computePantryStatus(entry.pantryItem, {
    now,
    expiringSoonDays,
  });

  if (statusInfo.expiryStatus === "expired") {
    return {
      status: "unavailable",
      hasExpiredOnly: true,
      availableQuantity: null,
      availableUnit: null,
      expiredQuantity: entry.pantryItem.quantity,
      expiredUnit: entry.pantryItem.unit,
      requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
      requiredUnit: requirement.suggestedQuantity?.unit ?? null,
      availableCanonical: null,
      requiredCanonical: requirement.requiredCanonical,
      shortfallCanonical: null,
      canonicalUnit: requirement.canonicalUnit,
      expiryStatus: "expired",
      daysRemaining: statusInfo.daysRemaining,
      isLowStock: false,
      reason: "expired_only",
    };
  }

  const availableConverted = convertToCanonical(
    entry.pantryItem.quantity,
    entry.pantryItem.unit,
    targetIngredient
  );

  if (!availableConverted.ok) {
    return {
      status: "quantity_unknown",
      hasExpiredOnly: false,
      availableQuantity: entry.pantryItem.quantity,
      availableUnit: entry.pantryItem.unit,
      requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
      requiredUnit: requirement.suggestedQuantity?.unit ?? null,
      availableCanonical: null,
      requiredCanonical: requirement.requiredCanonical,
      shortfallCanonical: null,
      canonicalUnit: requirement.canonicalUnit,
      expiryStatus: statusInfo.expiryStatus,
      daysRemaining: statusInfo.daysRemaining,
      isLowStock: statusInfo.isLowStock,
      reason: availableConverted.reason || "pantry_unit_incompatible",
    };
  }

  if (requirement.requiredCanonical === null) {
    return {
      status: "quantity_unknown",
      hasExpiredOnly: false,
      availableQuantity: entry.pantryItem.quantity,
      availableUnit: entry.pantryItem.unit,
      requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
      requiredUnit: requirement.suggestedQuantity?.unit ?? null,
      availableCanonical: roundQuantity(availableConverted.value),
      requiredCanonical: null,
      shortfallCanonical: null,
      canonicalUnit: availableConverted.canonicalUnit,
      expiryStatus: statusInfo.expiryStatus,
      daysRemaining: statusInfo.daysRemaining,
      isLowStock: statusInfo.isLowStock,
      reason: requirement.quantityReason || "quantity_unknown",
    };
  }

  const availCanon = availableConverted.value;
  const reqCanon = requirement.requiredCanonical;
  const sufficient = availCanon + QUANTITY_EPSILON >= reqCanon;

  if (sufficient) {
    return {
      status: statusInfo.isLowStock
        ? "available_low_stock"
        : "available_sufficient",
      hasExpiredOnly: false,
      availableQuantity: entry.pantryItem.quantity,
      availableUnit: entry.pantryItem.unit,
      requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
      requiredUnit: requirement.suggestedQuantity?.unit ?? null,
      availableCanonical: roundQuantity(availCanon),
      requiredCanonical: roundQuantity(reqCanon),
      shortfallCanonical: 0,
      canonicalUnit: availableConverted.canonicalUnit,
      expiryStatus: statusInfo.expiryStatus,
      daysRemaining: statusInfo.daysRemaining,
      isLowStock: statusInfo.isLowStock,
      reason: statusInfo.isLowStock ? "low_stock_threshold" : "sufficient_quantity",
    };
  }

  return {
    status: "available_low_stock",
    hasExpiredOnly: false,
    availableQuantity: entry.pantryItem.quantity,
    availableUnit: entry.pantryItem.unit,
    requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
    requiredUnit: requirement.suggestedQuantity?.unit ?? null,
    availableCanonical: roundQuantity(availCanon),
    requiredCanonical: roundQuantity(reqCanon),
    shortfallCanonical: roundQuantity(Math.max(0, reqCanon - availCanon)),
    canonicalUnit: availableConverted.canonicalUnit,
    expiryStatus: statusInfo.expiryStatus,
    daysRemaining: statusInfo.daysRemaining,
    isLowStock: true,
    reason: "insufficient_quantity",
  };
}

function getAvailabilityRank(pantry) {
  if (pantry.status === "available_sufficient") {
    return pantry.expiryStatus === "expiring_soon"
      ? AVAILABILITY_RANK.limited_or_expiring
      : AVAILABILITY_RANK.fresh_sufficient;
  }
  if (pantry.status === "available_low_stock") {
    return AVAILABILITY_RANK.limited_or_expiring;
  }
  if (pantry.status === "quantity_unknown") {
    return AVAILABILITY_RANK.quantity_unknown;
  }
  return AVAILABILITY_RANK.unavailable;
}

function compareSubstituteEntries(a, b) {
  const availDiff = getAvailabilityRank(a.pantry) - getAvailabilityRank(b.pantry);
  if (availDiff !== 0) return availDiff;

  const ctxDiff =
    (b.contextMatchType === "specific" ? 1 : 0) -
    (a.contextMatchType === "specific" ? 1 : 0);
  if (ctxDiff !== 0) return ctxDiff;

  const scoreDiff = b.baseCompatibilityScore - a.baseCompatibilityScore;
  if (scoreDiff !== 0) return scoreDiff;

  const confA = RATIO_CONFIDENCE_RANK[a.ratio?.confidence || "none"] ?? 0;
  const confB = RATIO_CONFIDENCE_RANK[b.ratio?.confidence || "none"] ?? 0;
  if (confB !== confA) return confB - confA;

  return a.normalizedName.localeCompare(b.normalizedName);
}

function createSubstitutionService({
  catalog = DEFAULT_CATALOG,
  deps = { User, Recipe, Ingredient, PantryItem },
} = {}) {
  async function getIngredientSubstitutions({
    userId,
    ingredientId,
    ingredientName,
    recipeId,
    context,
    quantity,
    unit,
    expiringSoonDays = DEFAULT_EXPIRING_SOON_DAYS,
    includePantry = true,
    includePreferences = true,
    now = new Date(),
  } = {}) {
    if (!userId) {
      throw new TypeError(
        "Authenticated userId is required for ingredient substitutions."
      );
    }

    const safeExpiringDays =
      Number.isInteger(expiringSoonDays) &&
      expiringSoonDays >= 1 &&
      expiringSoonDays <= 30
        ? expiringSoonDays
        : DEFAULT_EXPIRING_SOON_DAYS;

    // Load read-only owner preferences (always required for mandatory allergy enforcement),
    // optional pantry (strictly userId-scoped, no notes), ingredient catalog, and optional published recipe.
    const [userDoc, pantryItems, ingredients, recipe] = await Promise.all([
      deps.User.findById(userId).select("preferences").lean(),
      includePantry
        ? deps.PantryItem.find({ userId })
            .select("ingredientId quantity unit expiryDate lowStockThreshold")
            .populate({
              path: "ingredientId",
              select: INGREDIENT_SAFE_SELECT,
            })
            .lean()
        : Promise.resolve([]),
      deps.Ingredient.find({}, INGREDIENT_SAFE_SELECT).lean(),
      recipeId
        ? deps.Recipe.findOne(
            { _id: recipeId, isPublished: true },
            RECIPE_SAFE_PROJECTION
          ).lean()
        : Promise.resolve(null),
    ]);

    if (recipeId && !recipe) {
      throw createSubstitutionError(
        "RECIPE_NOT_FOUND",
        404,
        "Recipe not found."
      );
    }

    const catalogIndex = buildCatalogIndex(ingredients);

    let sourceIngredient;
    let recipeLine = null;
    if (recipe) {
      const resolved = resolveRecipeIngredientLine({
        recipe,
        ingredientId,
        ingredientName,
        catalogIndex,
      });
      sourceIngredient = resolved.ingredient;
      recipeLine = resolved.line;
    } else {
      const resolved = resolveIngredientFromCatalog({
        ingredientId,
        ingredientName,
        catalogIndex,
      });
      sourceIngredient = resolved.ingredient;
    }

    const sourceQuantity =
      quantity !== undefined && quantity !== null
        ? quantity
        : recipeLine?.quantity ?? null;
    const sourceUnit =
      unit !== undefined && unit !== null
        ? unit
        : recipeLine?.unit ?? null;

    const recipeContext = inferRecipeContext({
      recipe,
      recipeLine,
      explicitContext: context,
    });

    const rawPrefs = userDoc?.preferences || {};
    const userAllergiesRaw = rawPrefs.allergies;
    const malformedAllergies =
      userAllergiesRaw !== undefined &&
      userAllergiesRaw !== null &&
      !Array.isArray(userAllergiesRaw);
    const userAllergies = malformedAllergies
      ? []
      : normalizeAllergenList(userAllergiesRaw) || [];
    const userAllergySet = new Set(userAllergies);
    const hasDeclaredAllergies = malformedAllergies || userAllergies.length > 0;

    // Ordinary diet & excludedIngredients respect includePreferences; declared allergies are ALWAYS enforced.
    const userDiets = includePreferences ? normalizeTagList(rawPrefs.diet) : [];
    const excludedIngredients = includePreferences
      ? new Set(normalizeTagList(rawPrefs.excludedIngredients))
      : new Set();

    const rule = catalog.getRule(
      sourceIngredient.normalizedName || sourceIngredient.name
    );

    const excludedCountByReason = {
      allergy: 0,
      unverifiedAllergens: 0,
      diet: 0,
      excludedIngredient: 0,
      context: 0,
    };

    if (!rule) {
      return {
        source: {
          name: sourceIngredient.name,
          normalizedName:
            sourceIngredient.normalizedName ||
            normalizeLookupName(sourceIngredient.name),
          category: sourceIngredient.category,
          quantity: sourceQuantity,
          unit: sourceUnit,
          hasCuratedRule: false,
        },
        recipeContext: {
          slug: recipe?.slug ?? null,
          name: recipe?.name ?? null,
          category: recipe?.category ?? null,
          primaryContext: recipeContext.primaryContext,
          detectedContexts: recipeContext.detectedContexts,
          contextSource: recipeContext.contextSource,
        },
        safetyNotice: SUBSTITUTION_SAFETY_NOTICE,
        substitutes: [],
        excludedCountByReason,
      };
    }

    const pantryIndex = buildPantryIndex(pantryItems, now);
    const eligibleEntries = [];

    for (const candidate of rule.substitutes) {
      // 1. Fail-closed verification & absolute allergy gate (runs BEFORE diet/prefs/ranking).
      const targetMatches =
        catalogIndex.byNormalizedName.get(
          normalizeLookupName(candidate.targetNormalizedName)
        ) || [];

      if (targetMatches.length !== 1) {
        excludedCountByReason.unverifiedAllergens += 1;
        continue;
      }
      const targetIngredient = targetMatches[0];

      const curatedAllergens = normalizeAllergenList(candidate.verifiedAllergens);
      const liveAllergens = normalizeAllergenList(targetIngredient.allergens);

      const isMetadataVerified =
        candidate.allergenMetadataVerified === true &&
        curatedAllergens !== null &&
        liveAllergens !== null;

      if (!isMetadataVerified || malformedAllergies) {
        if (hasDeclaredAllergies) {
          excludedCountByReason.unverifiedAllergens += 1;
          continue;
        }
        // Even without declared allergies, never approve candidates lacking explicit verification.
        excludedCountByReason.unverifiedAllergens += 1;
        continue;
      }

      const combinedAllergens = [...new Set([...curatedAllergens, ...liveAllergens])];
      if (combinedAllergens.some((tag) => userAllergySet.has(tag))) {
        excludedCountByReason.allergy += 1;
        continue;
      }

      // 2. Context eligibility gate.
      const contextEval = evaluateContextEligibility(candidate, recipeContext);
      if (!contextEval.eligible) {
        excludedCountByReason.context += 1;
        continue;
      }

      // 3. Dietary preference gate (separate from allergies).
      if (!evaluateDietCompatibility(candidate, userDiets)) {
        excludedCountByReason.diet += 1;
        continue;
      }

      // 4. Personal excludedIngredients gate (separate from allergies).
      if (isIngredientExcluded(targetIngredient, excludedIngredients)) {
        excludedCountByReason.excludedIngredient += 1;
        continue;
      }

      // 5. Ratio & pantry availability evaluation.
      const requirement = evaluateRatioAndRequirement({
        candidate,
        sourceIngredient,
        targetIngredient,
        sourceQuantity,
        sourceUnit,
      });

      const pantry = includePantry
        ? evaluateCandidatePantryAvailability({
            targetIngredient,
            pantryIndex,
            requirement,
            expiringSoonDays: safeExpiringDays,
            now,
          })
        : {
            status: "omitted",
            hasExpiredOnly: false,
            availableQuantity: null,
            availableUnit: null,
            requiredQuantity: requirement.suggestedQuantity?.quantity ?? null,
            requiredUnit: requirement.suggestedQuantity?.unit ?? null,
            availableCanonical: null,
            requiredCanonical: requirement.requiredCanonical,
            shortfallCanonical: null,
            canonicalUnit: requirement.canonicalUnit,
            expiryStatus: null,
            daysRemaining: null,
            isLowStock: false,
            reason: "pantry_context_disabled",
          };

      eligibleEntries.push({
        name: targetIngredient.name,
        normalizedName:
          targetIngredient.normalizedName ||
          normalizeLookupName(targetIngredient.name),
        category: targetIngredient.category,
        contextMatchType: contextEval.matchType,
        baseCompatibilityScore: candidate.baseCompatibilityScore,
        ratio: candidate.ratio ? { ...candidate.ratio } : null,
        suggestedQuantity: requirement.suggestedQuantity,
        pantry,
        compatibility: {
          culinaryFunctions: [...rule.culinaryFunctions],
          tasteDifference: candidate.tasteDifference,
          textureDifference: candidate.textureDifference,
          cookingAdjustment: candidate.cookingAdjustment,
        },
        safety: {
          allergenMetadataVerified: true,
          allergens: combinedAllergens,
          compatibleDiets: [...candidate.compatibleDiets],
        },
      });
    }

    eligibleEntries.sort(compareSubstituteEntries);

    return {
      source: {
        name: sourceIngredient.name,
        normalizedName:
          sourceIngredient.normalizedName ||
          normalizeLookupName(sourceIngredient.name),
        category: sourceIngredient.category,
        quantity: sourceQuantity,
        unit: sourceUnit,
        hasCuratedRule: true,
      },
      recipeContext: {
        slug: recipe?.slug ?? null,
        name: recipe?.name ?? null,
        category: recipe?.category ?? null,
        primaryContext: recipeContext.primaryContext,
        detectedContexts: recipeContext.detectedContexts,
        contextSource: recipeContext.contextSource,
      },
      safetyNotice: SUBSTITUTION_SAFETY_NOTICE,
      substitutes: eligibleEntries,
      excludedCountByReason,
    };
  }

  return {
    getIngredientSubstitutions,
  };
}

const defaultSubstitutionService = createSubstitutionService();

module.exports = {
  SUBSTITUTION_SAFETY_NOTICE,
  DEFAULT_CATALOG,
  INGREDIENT_SAFE_SELECT,
  loadSubstitutionCatalog,
  inferRecipeContext,
  createSubstitutionService,
  getIngredientSubstitutions: (input) =>
    defaultSubstitutionService.getIngredientSubstitutions(input),
};
