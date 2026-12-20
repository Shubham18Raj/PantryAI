const mongoose = require("mongoose");
const User = require("./User");

// Single source of truth: reuse User's documented diet taxonomy.
const USER_DIET_ENUM =
  User.schema.path("preferences")?.schema?.path("diet")?.embeddedSchemaType
    ?.enumValues;

if (!Array.isArray(USER_DIET_ENUM) || USER_DIET_ENUM.length === 0) {
  throw new Error(
    "Unable to load diet enum values from User.preferences.diet schema."
  );
}

const DIET_OPTIONS = Object.freeze([...USER_DIET_ENUM]);

const RECIPE_CATEGORIES = Object.freeze([
  "breakfast",
  "lunch",
  "dinner",
  "snack",
  "dessert",
  "beverage",
  "side",
  "soup",
  "salad",
]);

const RECIPE_DIFFICULTIES = Object.freeze(["easy", "medium", "hard"]);

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isValidHttpUrl = (value) => {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
};

const normalizeAndDedupeTags = (values) => {
  if (!Array.isArray(values)) {
    return values;
  }

  const seen = new Set();
  const result = [];

  for (const item of values) {
    if (typeof item === "string") {
      const normalized = item.trim().toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    } else {
      // Preserve non-string values so Mongoose validation/casting rejects them.
      result.push(item);
    }
  }

  return result;
};

const optionalNonNegativeNumber = (label) => ({
  type: Number,
  default: null,
  validate: {
    validator: (value) =>
      value === null || (Number.isFinite(value) && value >= 0),
    message: `${label} must be a non-negative number.`,
  },
});

const ingredientItemSchema = new mongoose.Schema(
  {
    // Nullable until the Ingredient model/collection is introduced.
    ingredientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ingredient",
      default: null,
    },
    name: {
      type: String,
      required: [true, "Ingredient name is required."],
      trim: true,
      lowercase: true,
      minlength: [1, "Ingredient name cannot be empty."],
      maxlength: [100, "Ingredient name cannot exceed 100 characters."],
    },
    quantity: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null || (Number.isFinite(value) && value > 0),
        message: "Ingredient quantity must be a positive number.",
      },
    },
    unit: {
      type: String,
      default: null,
      trim: true,
      lowercase: true,
      maxlength: [30, "Ingredient unit cannot exceed 30 characters."],
      validate: {
        validator: (value) => value === null || value.length >= 1,
        message: "Ingredient unit cannot be empty when provided.",
      },
    },
    notes: {
      type: String,
      default: null,
      trim: true,
      maxlength: [100, "Ingredient notes cannot exceed 100 characters."],
    },
    required: {
      type: Boolean,
      default: true,
    },
  },
  { _id: false }
);

const nutritionSchema = new mongoose.Schema(
  {
    perServing: {
      type: Boolean,
      default: true,
    },
    calories: optionalNonNegativeNumber("Calories"),
    protein: optionalNonNegativeNumber("Protein"),
    carbohydrates: optionalNonNegativeNumber("Carbohydrates"),
    fat: optionalNonNegativeNumber("Fat"),
    source: {
      type: String,
      default: null,
      trim: true,
      maxlength: [120, "Nutrition source cannot exceed 120 characters."],
    },
  },
  { _id: false }
);

const sourceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      default: null,
      trim: true,
      maxlength: [120, "Source name cannot exceed 120 characters."],
    },
    url: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, "Source URL cannot exceed 500 characters."],
      validate: {
        validator: (value) => value === null || isValidHttpUrl(value),
        message: "Source URL must be a valid HTTP or HTTPS URL.",
      },
    },
    license: {
      type: String,
      default: null,
      trim: true,
      maxlength: [80, "Source license cannot exceed 80 characters."],
    },
    attribution: {
      type: String,
      default: null,
      trim: true,
      maxlength: [300, "Source attribution cannot exceed 300 characters."],
    },
  },
  { _id: false }
);

const recipeSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: [true, "Recipe slug is required."],
      trim: true,
      lowercase: true,
      minlength: [2, "Recipe slug must be at least 2 characters."],
      maxlength: [140, "Recipe slug cannot exceed 140 characters."],
      match: [
        SLUG_REGEX,
        "Recipe slug must contain only lowercase letters, numbers, and single hyphens.",
      ],
    },
    name: {
      type: String,
      required: [true, "Recipe name is required."],
      trim: true,
      minlength: [2, "Recipe name must be at least 2 characters."],
      maxlength: [120, "Recipe name cannot exceed 120 characters."],
    },
    description: {
      type: String,
      required: [true, "Recipe description is required."],
      trim: true,
      minlength: [10, "Recipe description must be at least 10 characters."],
      maxlength: [1000, "Recipe description cannot exceed 1000 characters."],
    },
    category: {
      type: String,
      default: null,
      trim: true,
      lowercase: true,
      enum: {
        values: [...RECIPE_CATEGORIES, null],
        message: "Invalid recipe category.",
      },
    },
    cuisine: {
      type: String,
      required: [true, "Recipe cuisine is required."],
      trim: true,
      lowercase: true,
      minlength: [2, "Recipe cuisine must be at least 2 characters."],
      maxlength: [50, "Recipe cuisine cannot exceed 50 characters."],
    },
    difficulty: {
      type: String,
      required: [true, "Recipe difficulty is required."],
      trim: true,
      lowercase: true,
      enum: {
        values: RECIPE_DIFFICULTIES,
        message: "Invalid recipe difficulty.",
      },
    },
    prepTime: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null ||
          (Number.isInteger(value) && value >= 0 && value <= 1440),
        message: "Preparation time must be an integer between 0 and 1440 minutes.",
      },
    },
    cookingTime: {
      type: Number,
      required: [true, "Cooking time is required."],
      validate: {
        validator: (value) =>
          Number.isInteger(value) && value >= 0 && value <= 1440,
        message: "Cooking time must be an integer between 0 and 1440 minutes.",
      },
    },
    servings: {
      type: Number,
      required: [true, "Servings count is required."],
      validate: {
        validator: (value) =>
          Number.isInteger(value) && value >= 1 && value <= 50,
        message: "Servings must be an integer between 1 and 50.",
      },
    },
    dietaryTags: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
          enum: {
            values: DIET_OPTIONS,
            message: "Invalid dietary tag value.",
          },
        },
      ],
      default: [],
      set: normalizeAndDedupeTags,
    },
    allergens: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
          minlength: [2, "Each allergen must be at least 2 characters."],
          maxlength: [40, "Each allergen cannot exceed 40 characters."],
        },
      ],
      default: [],
      set: normalizeAndDedupeTags,
    },
    ingredients: {
      type: [ingredientItemSchema],
      default: [],
      validate: {
        validator: (value) =>
          Array.isArray(value) && value.length >= 1 && value.length <= 100,
        message: "Recipe must include between 1 and 100 ingredients.",
      },
    },
    instructions: {
      type: [
        {
          type: String,
          required: [true, "Instruction step cannot be empty."],
          trim: true,
          minlength: [3, "Each instruction step must be at least 3 characters."],
          maxlength: [1000, "Each instruction step cannot exceed 1000 characters."],
        },
      ],
      default: [],
      validate: {
        validator: (value) =>
          Array.isArray(value) && value.length >= 1 && value.length <= 50,
        message: "Recipe must include between 1 and 50 instruction steps.",
      },
    },
    nutrition: {
      type: nutritionSchema,
      default: null,
    },
    imageUrl: {
      type: String,
      default: null,
      trim: true,
      maxlength: [500, "Image URL cannot exceed 500 characters."],
      validate: {
        validator: (value) => value === null || isValidHttpUrl(value),
        message: "Image URL must be a valid HTTP or HTTPS URL.",
      },
    },
    source: {
      type: sourceSchema,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    isCurated: {
      type: Boolean,
      required: true,
      default: true,
    },
    isPublished: {
      type: Boolean,
      required: true,
      default: true,
    },
  },
  {
    collection: "recipes",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.createdBy;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Unique slug for idempotent seeding and duplicate prevention
recipeSchema.index({ slug: 1 }, { unique: true, name: "recipe_slug_unique" });

// Full-text search weighted toward recipe name over description
recipeSchema.index(
  { name: "text", description: "text" },
  { name: "recipe_text_search_idx", weights: { name: 5, description: 1 } }
);

// Default paginated catalog listing with deterministic tie-breaker
recipeSchema.index(
  { isPublished: 1, createdAt: -1, _id: -1 },
  { name: "recipe_published_created_idx" }
);

// Common filter combinations
recipeSchema.index(
  { isPublished: 1, cuisine: 1, difficulty: 1, cookingTime: 1 },
  { name: "recipe_filter_idx" }
);

recipeSchema.index(
  { isPublished: 1, category: 1 },
  { name: "recipe_category_idx" }
);

// Multikey indexes for dietary preference matching and allergen exclusion
recipeSchema.index({ dietaryTags: 1 }, { name: "recipe_dietary_tags_idx" });
recipeSchema.index({ allergens: 1 }, { name: "recipe_allergens_idx" });

const Recipe = mongoose.models.Recipe || mongoose.model("Recipe", recipeSchema);

module.exports = Recipe;
