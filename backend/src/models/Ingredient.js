const mongoose = require("mongoose");
const {
  UNIT_TYPES,
  CANONICAL_UNIT_BY_TYPE,
  CANONICAL_UNITS,
  normalizeUnit,
  isSupportedUnit,
} = require("../utils/unitConversion");

const INGREDIENT_CATEGORIES = Object.freeze([
  "vegetable",
  "fruit",
  "grain",
  "legume",
  "dairy",
  "protein",
  "spice",
  "oil",
  "condiment",
  "herb",
  "other",
]);

const MAX_ALIASES = 30;
const MAX_ALLERGENS = 20;
const MAX_CONVERSION_OVERRIDES = 25;

const normalizeIngredientName = (value) => {
  if (typeof value !== "string") {
    return value;
  }
  return value.trim().toLowerCase().replace(/\s+/g, " ");
};

const normalizeAndDedupeStrings = (values, normalizeFn) => {
  if (!Array.isArray(values)) {
    return values;
  }

  const seen = new Set();
  const result = [];

  for (const item of values) {
    if (typeof item === "string") {
      const normalized = normalizeFn(item);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    } else {
      // Preserve non-string values so Mongoose rejects them cleanly.
      result.push(item);
    }
  }

  return result;
};

const normalizeConversionMap = (value) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Map) {
    const normalized = new Map();
    for (const [rawKey, rawFactor] of value.entries()) {
      const key = typeof rawKey === "string" ? normalizeUnit(rawKey) : rawKey;
      normalized.set(key, rawFactor);
    }
    return normalized;
  }

  if (typeof value === "object" && !Array.isArray(value)) {
    const normalized = new Map();
    for (const [rawKey, rawFactor] of Object.entries(value)) {
      const key = normalizeUnit(rawKey);
      normalized.set(key, rawFactor);
    }
    return normalized;
  }

  // Leave invalid types untouched so Mongoose raises a CastError.
  return value;
};

const validateConversionMap = function (value) {
  if (!(value instanceof Map)) {
    return false;
  }

  if (value.size > MAX_CONVERSION_OVERRIDES) {
    return false;
  }

  const expectedCanonical = CANONICAL_UNIT_BY_TYPE[this.unitType];

  for (const [key, factor] of value.entries()) {
    if (typeof key !== "string" || key.length < 1 || key.length > 30) {
      return false;
    }
    if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0) {
      return false;
    }
    if (expectedCanonical && key === expectedCanonical && factor !== 1) {
      return false;
    }
  }

  return true;
};

const ingredientSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Ingredient name is required."],
      trim: true,
      minlength: [1, "Ingredient name cannot be empty."],
      maxlength: [80, "Ingredient name cannot exceed 80 characters."],
    },
    normalizedName: {
      type: String,
      required: [true, "Normalized ingredient name is required."],
      set: normalizeIngredientName,
      minlength: [1, "Normalized ingredient name cannot be empty."],
      maxlength: [80, "Normalized ingredient name cannot exceed 80 characters."],
    },
    category: {
      type: String,
      required: [true, "Ingredient category is required."],
      trim: true,
      lowercase: true,
      enum: {
        values: INGREDIENT_CATEGORIES,
        message: "Invalid ingredient category.",
      },
    },
    aliases: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
          minlength: [1, "Each alias must be non-empty."],
          maxlength: [80, "Each alias cannot exceed 80 characters."],
        },
      ],
      default: [],
      set: (values) => normalizeAndDedupeStrings(values, normalizeIngredientName),
      validate: {
        validator: (values) =>
          Array.isArray(values) && values.length <= MAX_ALIASES,
        message: `Aliases cannot contain more than ${MAX_ALIASES} entries.`,
      },
    },
    unitType: {
      type: String,
      required: [true, "Ingredient unitType is required."],
      trim: true,
      lowercase: true,
      enum: {
        values: UNIT_TYPES,
        message: "Invalid ingredient unitType.",
      },
    },
    canonicalUnit: {
      type: String,
      required: [true, "Ingredient canonicalUnit is required."],
      trim: true,
      lowercase: true,
      enum: {
        values: CANONICAL_UNITS,
        message: "Invalid ingredient canonicalUnit.",
      },
      validate: {
        validator: function (value) {
          if (!UNIT_TYPES.includes(this.unitType)) {
            return true; // unitType enum error handles invalid unitType
          }
          return value === CANONICAL_UNIT_BY_TYPE[this.unitType];
        },
        message: "canonicalUnit must match the ingredient's unitType.",
      },
    },
    unitConversions: {
      type: Map,
      of: Number,
      default: () => new Map(),
      set: normalizeConversionMap,
      validate: {
        validator: validateConversionMap,
        message:
          "unitConversions must contain at most 25 entries with non-empty unit keys (1-30 chars), positive finite numeric factors, and factor 1 if specifying canonicalUnit.",
      },
    },
    defaultUnit: {
      type: String,
      required: [true, "Ingredient defaultUnit is required."],
      set: normalizeUnit,
      minlength: [1, "Ingredient defaultUnit cannot be empty."],
      maxlength: [30, "Ingredient defaultUnit cannot exceed 30 characters."],
      validate: {
        validator: function (value) {
          if (
            !UNIT_TYPES.includes(this.unitType) ||
            this.canonicalUnit !== CANONICAL_UNIT_BY_TYPE[this.unitType]
          ) {
            return true; // Let unitType / canonicalUnit validators report the root error
          }
          return isSupportedUnit(value, {
            unitType: this.unitType,
            canonicalUnit: this.canonicalUnit,
            unitConversions: this.unitConversions,
          });
        },
        message:
          "defaultUnit must be compatible with unitType or defined in unitConversions.",
      },
    },
    allergens: {
      type: [
        {
          type: String,
          trim: true,
          lowercase: true,
          minlength: [2, "Each allergen must be at least 2 characters."],
          maxlength: [40, "Each allergen cannot exceed 40 characters."],
        },
      ],
      default: [],
      set: (values) => normalizeAndDedupeStrings(values, normalizeIngredientName),
      validate: {
        validator: (values) =>
          Array.isArray(values) && values.length <= MAX_ALLERGENS,
        message: `Allergens cannot contain more than ${MAX_ALLERGENS} entries.`,
      },
    },
  },
  {
    collection: "ingredients",
    timestamps: true,
    toJSON: {
      flattenMaps: true,
      transform: (doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Derive normalizedName from name only when omitted (never silently mask explicit invalid values)
ingredientSchema.pre("validate", function () {
  if (
    this.normalizedName === undefined &&
    typeof this.name === "string" &&
    this.name.trim().length > 0
  ) {
    this.normalizedName = normalizeIngredientName(this.name);
  }
});

// Unique canonical lookup and duplicate prevention
ingredientSchema.index(
  { normalizedName: 1 },
  { unique: true, name: "ingredient_normalized_name_unique" }
);

// Full-text catalog search weighted toward primary ingredient name
ingredientSchema.index(
  { name: "text", aliases: "text" },
  { name: "ingredient_text_search_idx", weights: { name: 5, aliases: 2 } }
);

// Category listing sorted by normalized name
ingredientSchema.index(
  { category: 1, normalizedName: 1 },
  { name: "ingredient_category_idx" }
);

// Multikey alias lookup
ingredientSchema.index({ aliases: 1 }, { name: "ingredient_aliases_idx" });

const Ingredient =
  mongoose.models.Ingredient || mongoose.model("Ingredient", ingredientSchema);

module.exports = Ingredient;
