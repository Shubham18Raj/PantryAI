const Recipe = require("../models/Recipe");
const {
  listRecipesQuerySchema,
  searchRecipesQuerySchema,
  recommendRecipesQuerySchema,
  recipeIdParamSchema,
} = require("../validators/recipeValidators");
const {
  calculateRecipeAvailability,
} = require("../services/recipeAvailabilityService");
const {
  getRecipeRecommendations,
} = require("../services/recipeRecommendationService");
const {
  recipeSubstitutionQuerySchema,
} = require("../validators/substitutionValidators");
const {
  getIngredientSubstitutions,
} = require("../services/ingredientSubstitutionService");

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const RECIPE_LIST_PROJECTION = Object.freeze({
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
  createdAt: 1,
});

const RECIPE_DETAIL_PROJECTION = Object.freeze({
  ...RECIPE_LIST_PROJECTION,
  ingredients: 1,
  instructions: 1,
  nutrition: 1,
  source: 1,
  updatedAt: 1,
});

function buildRecipeFilter(params, { textQuery } = {}) {
  const filter = { isPublished: true };

  if (textQuery !== undefined) {
    filter.$text = { $search: textQuery };
  }

  if (params.cuisine !== undefined) {
    filter.cuisine = params.cuisine;
  }

  if (params.category !== undefined) {
    filter.category = params.category;
  }

  if (params.difficulty !== undefined) {
    filter.difficulty = params.difficulty;
  }

  if (params.maxCookingTime !== undefined) {
    filter.cookingTime = { $lte: params.maxCookingTime };
  }

  if (params.diet !== undefined) {
    if (params.diet === "vegetarian") {
      // Vegan recipes satisfy vegetarian filtering; eggetarian stays distinct.
      filter.dietaryTags = { $in: ["vegetarian", "vegan"] };
    } else {
      filter.dietaryTags = params.diet;
    }
  }

  if (params.excludeAllergens && params.excludeAllergens.length > 0) {
    filter.allergens = { $nin: params.excludeAllergens };
  }

  return filter;
}

function buildSortSpec(sort, { useTextScore = false } = {}) {
  if (useTextScore) {
    return { score: { $meta: "textScore" }, createdAt: -1, _id: -1 };
  }

  switch (sort) {
    case "cookingTime":
      return { cookingTime: 1, _id: 1 };
    case "name":
      return { name: 1, _id: 1 };
    case "newest":
    default:
      return { createdAt: -1, _id: -1 };
  }
}

function formatRecipeSummary(doc) {
  return {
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
    createdAt: doc.createdAt,
  };
}

function formatRecipeDetail(doc) {
  const nutrition = doc.nutrition
    ? {
        perServing: doc.nutrition.perServing ?? true,
        calories: doc.nutrition.calories ?? null,
        protein: doc.nutrition.protein ?? null,
        carbohydrates: doc.nutrition.carbohydrates ?? null,
        fat: doc.nutrition.fat ?? null,
        source: doc.nutrition.source ?? null,
      }
    : null;

  const source = doc.source
    ? {
        name: doc.source.name ?? null,
        url: doc.source.url ?? null,
        license: doc.source.license ?? null,
        attribution: doc.source.attribution ?? null,
      }
    : null;

  return {
    ...formatRecipeSummary(doc),
    ingredients: Array.isArray(doc.ingredients)
      ? doc.ingredients.map((item) => ({
          ingredientId: item.ingredientId ? String(item.ingredientId) : null,
          name: item.name,
          quantity: item.quantity ?? null,
          unit: item.unit ?? null,
          notes: item.notes ?? null,
          required: item.required ?? true,
        }))
      : [],
    instructions: Array.isArray(doc.instructions) ? doc.instructions : [],
    nutrition,
    source,
    updatedAt: doc.updatedAt,
  };
}

async function listRecipes(req, res, next) {
  try {
    const parsed = listRecipesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const filter = buildRecipeFilter(params);
    const sortSpec = buildSortSpec(params.sort);
    const skip = (params.page - 1) * params.limit;

    const [recipes, total] = await Promise.all([
      Recipe.find(filter, RECIPE_LIST_PROJECTION)
        .sort(sortSpec)
        .skip(skip)
        .limit(params.limit)
        .lean(),
      Recipe.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Recipes retrieved successfully.",
      data: recipes.map(formatRecipeSummary),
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

async function searchRecipes(req, res, next) {
  try {
    const parsed = searchRecipesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const filter = buildRecipeFilter(params, { textQuery: params.q });
    // Default search ranking uses textScore unless caller explicitly specifies sort
    const useTextScore = req.query.sort === undefined;
    const sortSpec = buildSortSpec(params.sort, { useTextScore });
    const projection = useTextScore
      ? { ...RECIPE_LIST_PROJECTION, score: { $meta: "textScore" } }
      : RECIPE_LIST_PROJECTION;
    const skip = (params.page - 1) * params.limit;

    const [recipes, total] = await Promise.all([
      Recipe.find(filter, projection)
        .sort(sortSpec)
        .skip(skip)
        .limit(params.limit)
        .lean(),
      Recipe.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Recipes retrieved successfully.",
      data: recipes.map(formatRecipeSummary),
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

async function getRecipeById(req, res, next) {
  try {
    const parsed = recipeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid resource identifier.",
        code: "INVALID_RESOURCE_ID",
      });
    }

    const recipe = await Recipe.findOne(
      { _id: parsed.data.id, isPublished: true },
      RECIPE_DETAIL_PROJECTION
    ).lean();

    if (!recipe) {
      return res.status(404).json({
        success: false,
        message: "Recipe not found.",
        code: "RECIPE_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Recipe retrieved successfully.",
      data: formatRecipeDetail(recipe),
    });
  } catch (error) {
    return next(error);
  }
}

async function getRecipeAvailability(req, res, next) {
  try {
    const parsed = recipeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid resource identifier.",
        code: "INVALID_RESOURCE_ID",
      });
    }

    const result = await calculateRecipeAvailability({
      recipeId: parsed.data.id,
      userId: req.user.id,
    });

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Recipe not found.",
        code: "RECIPE_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Recipe availability calculated successfully.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

async function recommendRecipes(req, res, next) {
  try {
    const parsed = recommendRecipesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const result = await getRecipeRecommendations({
      userId: req.user.id,
      params: parsed.data,
    });

    return res.status(200).json({
      success: true,
      message: "Recipe recommendations retrieved successfully.",
      data: result.data,
      meta: result.meta,
    });
  } catch (error) {
    return next(error);
  }
}

async function getRecipeSubstitutions(req, res, next) {
  try {
    const parsedParams = recipeIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid resource identifier.",
        code: "INVALID_RESOURCE_ID",
      });
    }

    const parsedQuery = recipeSubstitutionQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return next(parsedQuery.error);
    }

    const { ingredient, context, expiringSoonDays } = parsedQuery.data;
    const isIngredientId = OBJECT_ID_REGEX.test(ingredient);

    // Authoritative recipe quantity/unit always come from the published recipe;
    // client-supplied quantity/unit overrides are rejected by recipeSubstitutionQuerySchema.
    const result = await getIngredientSubstitutions({
      userId: req.user.id,
      recipeId: parsedParams.data.id,
      ingredientId: isIngredientId ? ingredient : undefined,
      ingredientName: isIngredientId ? undefined : ingredient,
      context,
      expiringSoonDays,
    });

    return res.status(200).json({
      success: true,
      message: "Recipe ingredient substitutions retrieved successfully.",
      data: result,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listRecipes,
  searchRecipes,
  recommendRecipes,
  getRecipeById,
  getRecipeAvailability,
  getRecipeSubstitutions,
};
