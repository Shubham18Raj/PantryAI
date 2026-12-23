const Ingredient = require("../models/Ingredient");
const {
  listIngredientsQuerySchema,
  searchIngredientsQuerySchema,
  ingredientIdParamSchema,
} = require("../validators/ingredientValidators");
const { getSupportedUnits } = require("../utils/unitConversion");
const {
  ingredientSubstitutionQuerySchema,
} = require("../validators/substitutionValidators");
const {
  getIngredientSubstitutions: fetchIngredientSubstitutions,
} = require("../services/ingredientSubstitutionService");

const INGREDIENT_LIST_PROJECTION = Object.freeze({
  _id: 1,
  name: 1,
  normalizedName: 1,
  category: 1,
  aliases: 1,
  unitType: 1,
  canonicalUnit: 1,
  defaultUnit: 1,
  allergens: 1,
  createdAt: 1,
});

const INGREDIENT_DETAIL_PROJECTION = Object.freeze({
  ...INGREDIENT_LIST_PROJECTION,
  unitConversions: 1,
  updatedAt: 1,
});

function toPlainConversionObject(unitConversions) {
  if (!unitConversions) {
    return {};
  }
  if (unitConversions instanceof Map) {
    return Object.fromEntries(unitConversions.entries());
  }
  if (typeof unitConversions === "object" && !Array.isArray(unitConversions)) {
    return { ...unitConversions };
  }
  return {};
}

function buildIngredientFilter(params, { textQuery } = {}) {
  const filter = {};

  if (textQuery !== undefined) {
    filter.$text = { $search: textQuery };
  }

  if (params.category !== undefined) {
    filter.category = params.category;
  }

  return filter;
}

function buildSortSpec(sort, { useTextScore = false } = {}) {
  if (useTextScore) {
    return { score: { $meta: "textScore" }, normalizedName: 1, _id: 1 };
  }

  switch (sort) {
    case "newest":
      return { createdAt: -1, _id: -1 };
    case "name":
    default:
      return { normalizedName: 1, _id: 1 };
  }
}

function formatIngredientSummary(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    normalizedName: doc.normalizedName,
    category: doc.category,
    aliases: Array.isArray(doc.aliases) ? doc.aliases : [],
    unitType: doc.unitType,
    canonicalUnit: doc.canonicalUnit,
    defaultUnit: doc.defaultUnit,
    allergens: Array.isArray(doc.allergens) ? doc.allergens : [],
    createdAt: doc.createdAt,
  };
}

function formatIngredientDetail(doc) {
  const unitConversions = toPlainConversionObject(doc.unitConversions);

  return {
    ...formatIngredientSummary(doc),
    unitConversions,
    supportedUnits: getSupportedUnits({
      unitType: doc.unitType,
      canonicalUnit: doc.canonicalUnit,
      unitConversions,
    }),
    updatedAt: doc.updatedAt,
  };
}

async function listIngredients(req, res, next) {
  try {
    const parsed = listIngredientsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const filter = buildIngredientFilter(params);
    const sortSpec = buildSortSpec(params.sort);
    const skip = (params.page - 1) * params.limit;

    const [ingredients, total] = await Promise.all([
      Ingredient.find(filter, INGREDIENT_LIST_PROJECTION)
        .sort(sortSpec)
        .skip(skip)
        .limit(params.limit)
        .lean(),
      Ingredient.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Ingredients retrieved successfully.",
      data: ingredients.map(formatIngredientSummary),
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / params.limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function searchIngredients(req, res, next) {
  try {
    const parsed = searchIngredientsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const filter = buildIngredientFilter(params, { textQuery: params.q });
    // Default search ranking uses textScore unless caller explicitly supplies sort
    const useTextScore = req.query.sort === undefined;
    const sortSpec = buildSortSpec(params.sort, { useTextScore });
    const projection = useTextScore
      ? { ...INGREDIENT_LIST_PROJECTION, score: { $meta: "textScore" } }
      : INGREDIENT_LIST_PROJECTION;
    const skip = (params.page - 1) * params.limit;

    const [ingredients, total] = await Promise.all([
      Ingredient.find(filter, projection)
        .sort(sortSpec)
        .skip(skip)
        .limit(params.limit)
        .lean(),
      Ingredient.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Ingredients retrieved successfully.",
      data: ingredients.map(formatIngredientSummary),
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / params.limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getIngredientById(req, res, next) {
  try {
    const parsed = ingredientIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid resource identifier.",
        code: "INVALID_RESOURCE_ID",
      });
    }

    const ingredient = await Ingredient.findById(
      parsed.data.id,
      INGREDIENT_DETAIL_PROJECTION
    ).lean();

    if (!ingredient) {
      return res.status(404).json({
        success: false,
        message: "Ingredient not found.",
        code: "INGREDIENT_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Ingredient retrieved successfully.",
      data: formatIngredientDetail(ingredient),
    });
  } catch (error) {
    return next(error);
  }
}

async function getIngredientSubstitutions(req, res, next) {
  try {
    const parsedParams = ingredientIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid resource identifier.",
        code: "INVALID_RESOURCE_ID",
      });
    }

    const parsedQuery = ingredientSubstitutionQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return next(parsedQuery.error);
    }

    const result = await fetchIngredientSubstitutions({
      userId: req.user.id,
      ingredientId: parsedParams.data.id,
      context: parsedQuery.data.context,
      quantity: parsedQuery.data.quantity,
      unit: parsedQuery.data.unit,
      expiringSoonDays: parsedQuery.data.expiringSoonDays,
    });

    return res.status(200).json({
      success: true,
      message: "Ingredient substitutions retrieved successfully.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listIngredients,
  searchIngredients,
  getIngredientById,
  getIngredientSubstitutions,
};
