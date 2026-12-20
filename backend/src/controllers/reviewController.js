const mongoose = require("mongoose");
const Review = require("../models/Review");
const Recipe = require("../models/Recipe");
const User = require("../models/User");
const {
  reviewRecipeIdParamSchema,
  reviewIdParamSchema,
  listReviewsQuerySchema,
  createReviewBodySchema,
  updateReviewBodySchema,
} = require("../validators/reviewValidators");

function sendInvalidId(res) {
  return res.status(400).json({
    success: false,
    message: "Invalid resource identifier.",
    code: "INVALID_RESOURCE_ID",
  });
}

function buildSortSpec(sort) {
  switch (sort) {
    case "oldest":
      return { createdAt: 1, _id: 1 };
    case "highest":
      return { rating: -1, createdAt: -1, _id: -1 };
    case "lowest":
      return { rating: 1, createdAt: -1, _id: -1 };
    case "newest":
    default:
      return { createdAt: -1, _id: -1 };
  }
}

function formatOwnReview(doc) {
  return {
    id: String(doc._id),
    recipeId: String(doc.recipeId),
    rating: doc.rating,
    comment: doc.comment ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function roundToTwoDecimals(value) {
  return Math.round(value * 100) / 100;
}

async function listRecipeReviews(req, res, next) {
  try {
    const paramResult = reviewRecipeIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return sendInvalidId(res);
    }

    const queryResult = listReviewsQuerySchema.safeParse(req.query);
    if (!queryResult.success) {
      return next(queryResult.error);
    }

    const { recipeId } = paramResult.data;
    const { page, limit, sort } = queryResult.data;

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

    const recipeObjectId = new mongoose.Types.ObjectId(recipeId);
    const sortSpec = buildSortSpec(sort);
    const skip = (page - 1) * limit;

    const [reviews, aggregateResult] = await Promise.all([
      Review.find({ recipeId: recipeObjectId })
        .select("_id userId recipeId rating comment createdAt updatedAt")
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean(),
      Review.aggregate([
        { $match: { recipeId: recipeObjectId } },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
            reviewCount: { $sum: 1 },
          },
        },
      ]),
    ]);

    const stats = aggregateResult[0];
    const reviewCount = stats ? stats.reviewCount : 0;
    const averageRating =
      reviewCount === 0 ? null : roundToTwoDecimals(stats.averageRating);

    // Batch-fetch active author display names only (never expose email, role, or userId)
    const authorIds = [
      ...new Set(reviews.map((review) => String(review.userId))),
    ];
    const authors =
      authorIds.length > 0
        ? await User.find({
            _id: { $in: authorIds },
            accountStatus: "active",
          })
            .select("_id name")
            .lean()
        : [];
    const authorNameMap = new Map(
      authors.map((user) => [String(user._id), user.name])
    );

    const formattedReviews = reviews.map((review) => ({
      id: String(review._id),
      recipeId: String(review.recipeId),
      rating: review.rating,
      comment: review.comment ?? null,
      author: {
        name: authorNameMap.get(String(review.userId)) || "Deleted user",
      },
      createdAt: review.createdAt,
      updatedAt: review.updatedAt,
    }));

    return res.status(200).json({
      success: true,
      message: "Reviews retrieved successfully.",
      data: {
        summary: {
          averageRating,
          reviewCount,
        },
        reviews: formattedReviews,
      },
      meta: {
        page,
        limit,
        total: reviewCount,
        totalPages: reviewCount === 0 ? 0 : Math.ceil(reviewCount / limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getMyReview(req, res, next) {
  try {
    const paramResult = reviewRecipeIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return sendInvalidId(res);
    }

    const { recipeId } = paramResult.data;
    const review = await Review.findOne({
      userId: req.user.id,
      recipeId,
    })
      .select("_id recipeId rating comment createdAt updatedAt")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Review retrieved successfully.",
      data: review ? formatOwnReview(review) : null,
    });
  } catch (error) {
    return next(error);
  }
}

async function createReview(req, res, next) {
  try {
    const paramResult = reviewRecipeIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return sendInvalidId(res);
    }

    const bodyResult = createReviewBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return next(bodyResult.error);
    }

    const { recipeId } = paramResult.data;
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

    const review = await Review.create({
      userId: req.user.id,
      recipeId,
      rating: bodyResult.data.rating,
      comment: bodyResult.data.comment,
    });

    return res.status(201).json({
      success: true,
      message: "Review submitted successfully.",
      data: formatOwnReview(review),
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "You have already reviewed this recipe.",
        code: "REVIEW_ALREADY_EXISTS",
      });
    }
    return next(error);
  }
}

async function updateReview(req, res, next) {
  try {
    const paramResult = reviewIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return sendInvalidId(res);
    }

    const bodyResult = updateReviewBodySchema.safeParse(req.body);
    if (!bodyResult.success) {
      return next(bodyResult.error);
    }

    const updateFields = {};
    if (bodyResult.data.rating !== undefined) {
      updateFields.rating = bodyResult.data.rating;
    }
    if (bodyResult.data.comment !== undefined) {
      updateFields.comment = bodyResult.data.comment;
    }

    const updated = await Review.findOneAndUpdate(
      { _id: paramResult.data.id, userId: req.user.id },
      { $set: updateFields },
      { returnDocument: "after", runValidators: true }
    )
      .select("_id recipeId rating comment createdAt updatedAt")
      .lean();

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Review not found.",
        code: "REVIEW_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Review updated successfully.",
      data: formatOwnReview(updated),
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteReview(req, res, next) {
  try {
    const paramResult = reviewIdParamSchema.safeParse(req.params);
    if (!paramResult.success) {
      return sendInvalidId(res);
    }

    const deleted = await Review.findOneAndDelete({
      _id: paramResult.data.id,
      userId: req.user.id,
    })
      .select("_id recipeId")
      .lean();

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: "Review not found.",
        code: "REVIEW_NOT_FOUND",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Review deleted successfully.",
      data: {
        id: String(deleted._id),
        recipeId: String(deleted.recipeId),
      },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listRecipeReviews,
  getMyReview,
  createReview,
  updateReview,
  deleteReview,
};
