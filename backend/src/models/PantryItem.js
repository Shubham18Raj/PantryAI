const mongoose = require("mongoose");
const { normalizeUnit } = require("../utils/unitConversion");
const { normalizeExpiryDate } = require("../utils/pantryStatus");

const MAX_PANTRY_QUANTITY = 1_000_000;

const pantryItemSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User ID is required."],
      immutable: true,
    },
    ingredientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ingredient",
      required: [true, "Ingredient ID is required."],
      immutable: true,
    },
    quantity: {
      type: Number,
      required: [true, "Quantity is required."],
      validate: {
        validator: (value) =>
          typeof value === "number" &&
          Number.isFinite(value) &&
          value > 0 &&
          value <= MAX_PANTRY_QUANTITY,
        message:
          "Quantity must be a finite number greater than 0 and at most 1,000,000.",
      },
    },
    unit: {
      type: String,
      required: [true, "Unit is required."],
      set: normalizeUnit,
      minlength: [1, "Unit cannot be empty."],
      maxlength: [30, "Unit cannot exceed 30 characters."],
    },
    // Stored normalized to UTC calendar midnight (YYYY-MM-DDT00:00:00.000Z).
    // Past dates are allowed so users can track and see already-expired stock.
    expiryDate: {
      type: Date,
      default: null,
      set: normalizeExpiryDate,
    },
    // Interpreted in the same unit as `quantity`; null disables low-stock alerts.
    lowStockThreshold: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null ||
          (typeof value === "number" && Number.isFinite(value) && value >= 0),
        message:
          "Low-stock threshold must be a non-negative finite number or null.",
      },
    },
    notes: {
      type: String,
      default: null,
      trim: true,
      maxlength: [200, "Notes cannot exceed 200 characters."],
    },
  },
  {
    collection: "pantryitems",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// 1. Atomic duplicate prevention: one pantry item per user per ingredient
pantryItemSchema.index(
  { userId: 1, ingredientId: 1 },
  { unique: true, name: "pantry_user_ingredient_unique" }
);

// 2. Expiring-soon lookup targeting only items with an actual Date expiryDate
pantryItemSchema.index(
  { userId: 1, expiryDate: 1 },
  {
    name: "pantry_user_expiry_idx",
    partialFilterExpression: { expiryDate: { $type: "date" } },
  }
);

// 3. Reverse reference lookup (e.g., preventing deletion of referenced ingredients)
pantryItemSchema.index(
  { ingredientId: 1 },
  { name: "pantry_ingredient_ref_idx" }
);

// 4. Deterministic default pantry listing sorted by most recently updated
pantryItemSchema.index(
  { userId: 1, updatedAt: -1, _id: -1 },
  { name: "pantry_user_updated_idx" }
);

const PantryItem =
  mongoose.models.PantryItem || mongoose.model("PantryItem", pantryItemSchema);

module.exports = PantryItem;
