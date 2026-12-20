const mongoose = require("mongoose");
const { normalizeExpiryDate } = require("../utils/pantryStatus");

const MEAL_TYPES = Object.freeze(["breakfast", "lunch", "dinner", "snack"]);
const MEAL_STATUSES = Object.freeze(["planned", "cooked", "skipped"]);

const MAX_PLAN_DAYS = 31;
const MAX_MEALS_PER_PLAN = 100;
const MAX_SERVINGS = 50;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const isValidDate = (value) =>
  value instanceof Date && Number.isFinite(value.getTime());

const getInclusiveDaySpan = (startDate, endDate) =>
  Math.round((endDate.getTime() - startDate.getTime()) / MS_PER_DAY) + 1;

const mealSlotSchema = new mongoose.Schema(
  {
    date: {
      type: Date,
      required: [true, "Meal date is required."],
      set: normalizeExpiryDate,
    },
    mealType: {
      type: String,
      required: [true, "Meal type is required."],
      trim: true,
      lowercase: true,
      enum: {
        values: MEAL_TYPES,
        message: "Invalid meal type.",
      },
    },
    recipeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Recipe",
      required: [true, "Recipe ID is required."],
    },
    servings: {
      type: Number,
      required: [true, "Servings count is required."],
      validate: {
        validator: (value) =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= 1 &&
          value <= MAX_SERVINGS,
        message: `Servings must be an integer between 1 and ${MAX_SERVINGS}.`,
      },
    },
    status: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      enum: {
        values: MEAL_STATUSES,
        message: "Invalid meal status.",
      },
      default: "planned",
    },
    notes: {
      type: String,
      default: null,
      trim: true,
      maxlength: [200, "Meal notes cannot exceed 200 characters."],
    },
  },
  { _id: true }
);

const mealPlanSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User ID is required."],
      immutable: true,
    },
    name: {
      type: String,
      required: [true, "Meal plan name is required."],
      trim: true,
      minlength: [1, "Meal plan name cannot be empty."],
      maxlength: [100, "Meal plan name cannot exceed 100 characters."],
    },
    startDate: {
      type: Date,
      required: [true, "Start date is required."],
      set: normalizeExpiryDate,
    },
    endDate: {
      type: Date,
      required: [true, "End date is required."],
      set: normalizeExpiryDate,
      validate: [
        {
          validator: function (value) {
            if (!isValidDate(this.startDate) || !isValidDate(value)) {
              return true;
            }
            return value.getTime() >= this.startDate.getTime();
          },
          message: "End date must be on or after start date.",
        },
        {
          validator: function (value) {
            if (!isValidDate(this.startDate) || !isValidDate(value)) {
              return true;
            }
            if (value.getTime() < this.startDate.getTime()) {
              return true;
            }
            return getInclusiveDaySpan(this.startDate, value) <= MAX_PLAN_DAYS;
          },
          message: `Meal plan duration cannot exceed ${MAX_PLAN_DAYS} inclusive calendar dates.`,
        },
      ],
    },
    meals: {
      type: [mealSlotSchema],
      default: [],
      validate: [
        {
          validator: (value) =>
            Array.isArray(value) && value.length <= MAX_MEALS_PER_PLAN,
          message: `Meal plan cannot contain more than ${MAX_MEALS_PER_PLAN} meals.`,
        },
        {
          validator: function (value) {
            if (
              !Array.isArray(value) ||
              !isValidDate(this.startDate) ||
              !isValidDate(this.endDate)
            ) {
              return true;
            }
            const startMs = this.startDate.getTime();
            const endMs = this.endDate.getTime();
            for (const meal of value) {
              if (!meal || !isValidDate(meal.date)) {
                continue;
              }
              const mealMs = meal.date.getTime();
              if (mealMs < startMs || mealMs > endMs) {
                return false;
              }
            }
            return true;
          },
          message: "Every meal date must fall within the meal plan date range.",
        },
        {
          validator: (value) => {
            if (!Array.isArray(value)) {
              return true;
            }
            const seen = new Set();
            for (const meal of value) {
              if (
                !meal ||
                !isValidDate(meal.date) ||
                !meal.mealType ||
                !meal.recipeId
              ) {
                continue;
              }
              const key = `${meal.date.toISOString()}|${String(meal.mealType).trim().toLowerCase()}|${String(meal.recipeId)}`;
              if (seen.has(key)) {
                return false;
              }
              seen.add(key);
            }
            return true;
          },
          message:
            "Duplicate meal combination (date, mealType, recipeId) is not allowed in the same meal plan.",
        },
      ],
    },
  },
  {
    collection: "mealplans",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// 1. Paginated listing of user's meal plans sorted by newest startDate
mealPlanSchema.index(
  { userId: 1, startDate: -1, _id: -1 },
  { name: "mealplan_user_start_idx" }
);

// 2. Active/upcoming plan lookup scoped by user
mealPlanSchema.index(
  { userId: 1, endDate: 1 },
  { name: "mealplan_user_end_idx" }
);

const MealPlan =
  mongoose.models.MealPlan || mongoose.model("MealPlan", mealPlanSchema);

module.exports = MealPlan;
