const mongoose = require("mongoose");

const MIN_RATING = 1;
const MAX_RATING = 5;
const MAX_COMMENT_LENGTH = 1000;

const normalizeRatingInput = (value) => {
  // Reject non-number inputs (such as numeric strings "5", booleans, objects)
  // so Mongoose does not silently coerce them into numbers.
  if (typeof value !== "number") {
    return NaN;
  }
  return value;
};

const normalizeComment = (value) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};

const reviewSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User ID is required."],
      immutable: true,
    },
    recipeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Recipe",
      required: [true, "Recipe ID is required."],
      immutable: true,
    },
    rating: {
      type: Number,
      required: [true, "Rating is required."],
      set: normalizeRatingInput,
      validate: {
        validator: (value) =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= MIN_RATING &&
          value <= MAX_RATING,
        message: `Rating must be an integer between ${MIN_RATING} and ${MAX_RATING}.`,
      },
    },
    comment: {
      type: String,
      default: null,
      set: normalizeComment,
      maxlength: [
        MAX_COMMENT_LENGTH,
        `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters.`,
      ],
    },
  },
  {
    collection: "reviews",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// 1. Atomic duplicate prevention: one review per user per recipe
reviewSchema.index(
  { userId: 1, recipeId: 1 },
  { unique: true, name: "review_user_recipe_unique" }
);

// 2. Public paginated review listing sorted newest first & rating aggregation $match
reviewSchema.index(
  { recipeId: 1, createdAt: -1, _id: -1 },
  { name: "review_recipe_created_idx" }
);

// 3. Rating-sorted listing with deterministic tie-breakers
reviewSchema.index(
  { recipeId: 1, rating: -1, createdAt: -1, _id: -1 },
  { name: "review_recipe_rating_idx" }
);

// 4. User-scoped lookup and account-deletion cleanup
reviewSchema.index(
  { userId: 1, createdAt: -1, _id: -1 },
  { name: "review_user_created_idx" }
);

const Review = mongoose.models.Review || mongoose.model("Review", reviewSchema);

module.exports = Review;
