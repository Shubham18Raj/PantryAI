const Favorite = require("../models/Favorite");
const Recipe = require("../models/Recipe");
const {
  favoriteRecipeIdParamSchema,
  listFavoritesQuerySchema,
} = require("../validators/favoriteValidators");

const RECIPE_SUMMARY_PROJECTION = Object.freeze({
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

function sendInvalidId(res) {
  return res.status(400).json({
    success: false,
    message: "Invalid resource identifier.",
    code: "INVALID_RESOURCE_ID",
  });
}

async function listFavorites(req, res, next) {
  try {
    const parsed = listFavoritesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const { page, limit, sort } = parsed.data;
    const sortSpec =
      sort === "oldest"
        ? { createdAt: 1, _id: 1 }
        : { createdAt: -1, _id: -1 };
    const skip = (page - 1) * limit;

    const [favorites, total] = await Promise.all([
      Favorite.find({ userId: req.user.id })
        .select("_id recipeId createdAt")
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean(),
      Favorite.countDocuments({ userId: req.user.id }),
    ]);

    const recipeIds = favorites.map((fav) => fav.recipeId);
    const recipes =
      recipeIds.length > 0
        ? await Recipe.find(
            { _id: { $in: recipeIds }, isPublished: true },
            RECIPE_SUMMARY_PROJECTION
          ).lean()
        : [];

    const recipeMap = new Map(recipes.map((doc) => [String(doc._id), doc]));

    let unavailableCount = 0;
    const data = favorites.map((fav) => {
      const recipeDoc = recipeMap.get(String(fav.recipeId));
      if (!recipeDoc) {
        unavailableCount += 1;
      }

      return {
        id: String(fav._id),
        recipeId: String(fav.recipeId),
        createdAt: fav.createdAt,
        isAvailable: Boolean(recipeDoc),
        recipe: recipeDoc ? formatRecipeSummary(recipeDoc) : null,
      };
    });

    return res.status(200).json({
      success: true,
      message: "Favorites retrieved successfully.",
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        unavailableCount,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getFavoriteStatus(req, res, next) {
  try {
    const parsed = favoriteRecipeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidId(res);
    }

    const { recipeId } = parsed.data;
    const favorite = await Favorite.findOne({
      userId: req.user.id,
      recipeId,
    })
      .select("_id recipeId createdAt")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Favorite status retrieved successfully.",
      data: {
        recipeId,
        isFavorited: Boolean(favorite),
        favoriteId: favorite ? String(favorite._id) : null,
        createdAt: favorite ? favorite.createdAt : null,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function addFavorite(req, res, next) {
  try {
    const parsed = favoriteRecipeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidId(res);
    }

    const { recipeId } = parsed.data;
    const recipeExists = await Recipe.exists({
      _id: recipeId,
      isPublished: true,
    });

    if (!recipeExists) {
      return res.status(404).json({
        success: false,
        message: "Recipe not found.",
        code: "RECIPE_NOT_FOUND",
      });
    }

    // Never read ownership or other fields from req.body
    const favorite = await Favorite.create({
      userId: req.user.id,
      recipeId,
    });

    return res.status(201).json({
      success: true,
      message: "Recipe added to favorites.",
      data: {
        id: String(favorite._id),
        recipeId: String(favorite.recipeId),
        createdAt: favorite.createdAt,
      },
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Recipe is already in favorites.",
        code: "FAVORITE_ALREADY_EXISTS",
      });
    }
    return next(error);
  }
}

async function removeFavorite(req, res, next) {
  try {
    const parsed = favoriteRecipeIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidId(res);
    }

    const { recipeId } = parsed.data;
    const deleted = await Favorite.findOneAndDelete({
      userId: req.user.id,
      recipeId,
    })
      .select("_id recipeId")
      .lean();

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: "Favorite not found.",
        code: "FAVORITE_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Recipe removed from favorites.",
      data: {
        recipeId: String(deleted.recipeId),
      },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listFavorites,
  getFavoriteStatus,
  addFavorite,
  removeFavorite,
};
