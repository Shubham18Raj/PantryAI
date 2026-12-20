const mongoose = require("mongoose");

const favoriteSchema = new mongoose.Schema(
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
  },
  {
    collection: "favorites",
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: {
      transform: (doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// 1. Atomic duplicate prevention: one favorite per user per recipe
favoriteSchema.index(
  { userId: 1, recipeId: 1 },
  { unique: true, name: "favorite_user_recipe_unique" }
);

// 2. Paginated listing of a user's favorites sorted newest first with deterministic tie-breaker
favoriteSchema.index(
  { userId: 1, createdAt: -1, _id: -1 },
  { name: "favorite_user_created_idx" }
);

// 3. Reverse reference lookup (e.g., future favorite counts or recipe cleanup)
favoriteSchema.index(
  { recipeId: 1 },
  { name: "favorite_recipe_ref_idx" }
);

const Favorite =
  mongoose.models.Favorite || mongoose.model("Favorite", favoriteSchema);

module.exports = Favorite;
