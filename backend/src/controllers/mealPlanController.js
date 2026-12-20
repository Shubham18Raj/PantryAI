const mongoose = require("mongoose");
const MealPlan = require("../models/MealPlan");
const Recipe = require("../models/Recipe");
const {
  createMealPlanSchema,
  updateMealPlanSchema,
  mealPlanIdParamSchema,
  mealSlotParamsSchema,
  addMealSchema,
  updateMealSchema,
  listMealPlansQuerySchema,
  shoppingListQuerySchema,
} = require("../validators/mealPlanValidators");
const {
  generateShoppingListForMealPlan,
} = require("../services/shoppingListService");

const MAX_PLAN_DAYS = 31;
const MAX_MEALS_PER_PLAN = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const MEAL_TYPE_SORT_ORDER = Object.freeze({
  breakfast: 0,
  lunch: 1,
  dinner: 2,
  snack: 3,
});

const RECIPE_SUMMARY_PROJECTION = Object.freeze({
  _id: 1,
  slug: 1,
  name: 1,
  cookingTime: 1,
  difficulty: 1,
  servings: 1,
  imageUrl: 1,
});

function formatPublicRecipeSummary(recipe) {
  if (!recipe) {
    return null;
  }
  return {
    id: String(recipe._id),
    slug: recipe.slug,
    name: recipe.name,
    cookingTime: recipe.cookingTime,
    difficulty: recipe.difficulty,
    servings: recipe.servings,
    imageUrl: recipe.imageUrl ?? null,
  };
}

function formatMealSlot(meal, recipeMap = null) {
  const recipeIdStr = String(meal.recipeId);
  const formatted = {
    id: String(meal._id),
    date: meal.date,
    mealType: meal.mealType,
    recipeId: recipeIdStr,
    servings: meal.servings,
    status: meal.status,
    notes: meal.notes ?? null,
  };

  if (recipeMap) {
    const recipe = recipeMap.get(recipeIdStr) || null;
    formatted.recipe = formatPublicRecipeSummary(recipe);
  }

  return formatted;
}

function sortMealsDeterministically(meals, recipeMap = null) {
  return [...meals].sort((a, b) => {
    const dateDiff =
      new Date(a.date).getTime() - new Date(b.date).getTime();
    if (dateDiff !== 0) return dateDiff;

    const typeDiff =
      (MEAL_TYPE_SORT_ORDER[a.mealType] ?? 99) -
      (MEAL_TYPE_SORT_ORDER[b.mealType] ?? 99);
    if (typeDiff !== 0) return typeDiff;

    if (recipeMap) {
      const nameA = recipeMap.get(String(a.recipeId))?.name || "";
      const nameB = recipeMap.get(String(b.recipeId))?.name || "";
      const nameDiff = nameA.localeCompare(nameB);
      if (nameDiff !== 0) return nameDiff;
    }

    return String(a._id).localeCompare(String(b._id));
  });
}

function formatMealPlanSummary(plan) {
  return {
    id: String(plan._id),
    name: plan.name,
    startDate: plan.startDate,
    endDate: plan.endDate,
    mealCount: Array.isArray(plan.meals) ? plan.meals.length : 0,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

function formatMealPlanDetail(plan, recipeMap) {
  const rawMeals = Array.isArray(plan.meals) ? plan.meals : [];
  const sortedMeals = sortMealsDeterministically(rawMeals, recipeMap);

  return {
    id: String(plan._id),
    name: plan.name,
    startDate: plan.startDate,
    endDate: plan.endDate,
    meals: sortedMeals.map((meal) => formatMealSlot(meal, recipeMap)),
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

function sendInvalidResourceId(res) {
  return res.status(400).json({
    success: false,
    message: "Invalid resource identifier.",
    code: "INVALID_RESOURCE_ID",
  });
}

function sendMealPlanNotFound(res) {
  return res.status(404).json({
    success: false,
    message: "Meal plan not found.",
    code: "MEAL_PLAN_NOT_FOUND",
  });
}

function sendMealNotFound(res) {
  return res.status(404).json({
    success: false,
    message: "Scheduled meal not found.",
    code: "MEAL_NOT_FOUND",
  });
}

function sendRecipeNotFound(res) {
  return res.status(404).json({
    success: false,
    message: "Recipe not found.",
    code: "RECIPE_NOT_FOUND",
  });
}

function sendDateOutOfRange(res) {
  return res.status(400).json({
    success: false,
    message: "Meal date must fall within the meal plan date range.",
    code: "MEAL_DATE_OUT_OF_RANGE",
  });
}

function sendDuplicateMealSlot(res) {
  return res.status(409).json({
    success: false,
    message:
      "This recipe is already scheduled for the selected date and meal type.",
    code: "DUPLICATE_MEAL_SLOT",
  });
}

async function createMealPlan(req, res, next) {
  try {
    const parsed = createMealPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const plan = await MealPlan.create({
      userId: req.user.id,
      name: parsed.data.name,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      meals: [],
    });

    return res.status(201).json({
      success: true,
      message: "Meal plan created successfully.",
      data: formatMealPlanDetail(plan.toObject(), new Map()),
    });
  } catch (error) {
    return next(error);
  }
}

async function listMealPlans(req, res, next) {
  try {
    const parsed = listMealPlansQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const filter = { userId: req.user.id };

    if (params.activeOn !== undefined) {
      filter.startDate = { $lte: params.activeOn };
      filter.endDate = { $gte: params.activeOn };
    }

    const skip = (params.page - 1) * params.limit;

    const [plans, total] = await Promise.all([
      MealPlan.find(filter)
        .sort({ startDate: -1, _id: -1 })
        .skip(skip)
        .limit(params.limit)
        .lean(),
      MealPlan.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Meal plans retrieved successfully.",
      data: plans.map(formatMealPlanSummary),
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

async function getMealPlanById(req, res, next) {
  try {
    const parsed = mealPlanIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidResourceId(res);
    }

    const plan = await MealPlan.findOne({
      _id: parsed.data.id,
      userId: req.user.id,
    }).lean();

    if (!plan) {
      return sendMealPlanNotFound(res);
    }

    const distinctRecipeIds = [
      ...new Set(
        (Array.isArray(plan.meals) ? plan.meals : []).map((meal) =>
          String(meal.recipeId)
        )
      ),
    ];

    const recipes =
      distinctRecipeIds.length > 0
        ? await Recipe.find(
            { _id: { $in: distinctRecipeIds }, isPublished: true },
            RECIPE_SUMMARY_PROJECTION
          ).lean()
        : [];

    const recipeMap = new Map(recipes.map((r) => [String(r._id), r]));
    const unavailableRecipes = distinctRecipeIds
      .filter((id) => !recipeMap.has(id))
      .sort();

    return res.status(200).json({
      success: true,
      message: "Meal plan retrieved successfully.",
      data: formatMealPlanDetail(plan, recipeMap),
      meta: {
        unavailableRecipes,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateMealPlan(req, res, next) {
  try {
    const parsedParams = mealPlanIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const parsedBody = updateMealPlanSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return next(parsedBody.error);
    }

    const updates = parsedBody.data;
    const existing = await MealPlan.findOne({
      _id: parsedParams.data.id,
      userId: req.user.id,
    })
      .select("startDate endDate")
      .lean();

    if (!existing) {
      return sendMealPlanNotFound(res);
    }

    const nextStartDate = updates.startDate ?? existing.startDate;
    const nextEndDate = updates.endDate ?? existing.endDate;

    if (nextEndDate.getTime() < nextStartDate.getTime()) {
      return res.status(400).json({
        success: false,
        message: "Validation failed.",
        code: "VALIDATION_ERROR",
        errors: [
          {
            field: "endDate",
            message: "endDate must be on or after startDate.",
          },
        ],
      });
    }

    const inclusiveDays =
      Math.round((nextEndDate.getTime() - nextStartDate.getTime()) / MS_PER_DAY) +
      1;
    if (inclusiveDays > MAX_PLAN_DAYS) {
      return res.status(400).json({
        success: false,
        message: "Validation failed.",
        code: "VALIDATION_ERROR",
        errors: [
          {
            field: "endDate",
            message: `Meal plan duration cannot exceed ${MAX_PLAN_DAYS} inclusive calendar dates.`,
          },
        ],
      });
    }

    const setFields = {};
    if (updates.name !== undefined) setFields.name = updates.name;
    if (updates.startDate !== undefined) setFields.startDate = updates.startDate;
    if (updates.endDate !== undefined) setFields.endDate = updates.endDate;

    const datesChanging =
      updates.startDate !== undefined || updates.endDate !== undefined;

    // Enforce orphan-meal prevention and single-date range safety atomically at DB level.
    const filter = {
      _id: parsedParams.data.id,
      userId: req.user.id,
      ...(updates.startDate !== undefined && updates.endDate === undefined
        ? { endDate: existing.endDate }
        : {}),
      ...(updates.endDate !== undefined && updates.startDate === undefined
        ? { startDate: existing.startDate }
        : {}),
      ...(datesChanging
        ? {
            meals: {
              $not: {
                $elemMatch: {
                  $or: [
                    { date: { $lt: nextStartDate } },
                    { date: { $gt: nextEndDate } },
                  ],
                },
              },
            },
          }
        : {}),
    };

    const updated = await MealPlan.findOneAndUpdate(
      filter,
      { $set: setFields },
      { returnDocument: "after" }
    ).lean();

    if (!updated) {
      const current = await MealPlan.findOne({
        _id: parsedParams.data.id,
        userId: req.user.id,
      })
        .select("meals.date startDate endDate")
        .lean();

      if (!current) {
        return sendMealPlanNotFound(res);
      }

      return res.status(409).json({
        success: false,
        message:
          "Cannot update meal plan dates because scheduled meals fall outside the new date range or dates changed concurrently.",
        code: "MEAL_PLAN_DATE_CONFLICT",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Meal plan updated successfully.",
      data: formatMealPlanSummary(updated),
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteMealPlan(req, res, next) {
  try {
    const parsed = mealPlanIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidResourceId(res);
    }

    const deleted = await MealPlan.findOneAndDelete({
      _id: parsed.data.id,
      userId: req.user.id,
    })
      .select("_id")
      .lean();

    if (!deleted) {
      return sendMealPlanNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Meal plan deleted successfully.",
      data: {
        id: String(deleted._id),
        deleted: true,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function addMeal(req, res, next) {
  try {
    const parsedParams = mealPlanIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const parsedBody = addMealSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return next(parsedBody.error);
    }

    const data = parsedBody.data;
    const recipe = await Recipe.findOne(
      { _id: data.recipeId, isPublished: true },
      RECIPE_SUMMARY_PROJECTION
    ).lean();

    if (!recipe) {
      return sendRecipeNotFound(res);
    }

    const newMeal = {
      _id: new mongoose.Types.ObjectId(),
      date: data.date,
      mealType: data.mealType,
      recipeId: recipe._id,
      servings: data.servings ?? recipe.servings,
      status: "planned",
      notes: data.notes,
    };

    // Single-document atomic update enforces date range, 100-meal cap, and duplicate slot rule.
    const updated = await MealPlan.findOneAndUpdate(
      {
        _id: parsedParams.data.id,
        userId: req.user.id,
        startDate: { $lte: data.date },
        endDate: { $gte: data.date },
        $expr: { $lt: [{ $size: "$meals" }, MAX_MEALS_PER_PLAN] },
        meals: {
          $not: {
            $elemMatch: {
              date: data.date,
              mealType: data.mealType,
              recipeId: recipe._id,
            },
          },
        },
      },
      { $push: { meals: newMeal } },
      { returnDocument: "after" }
    ).lean();

    if (!updated) {
      const current = await MealPlan.findOne({
        _id: parsedParams.data.id,
        userId: req.user.id,
      })
        .select("startDate endDate meals")
        .lean();

      if (!current) {
        return sendMealPlanNotFound(res);
      }

      const mealMs = data.date.getTime();
      if (
        mealMs < current.startDate.getTime() ||
        mealMs > current.endDate.getTime()
      ) {
        return sendDateOutOfRange(res);
      }

      const hasDuplicate = (current.meals || []).some(
        (m) =>
          m.date.getTime() === mealMs &&
          m.mealType === data.mealType &&
          String(m.recipeId) === String(recipe._id)
      );
      if (hasDuplicate) {
        return sendDuplicateMealSlot(res);
      }

      if ((current.meals || []).length >= MAX_MEALS_PER_PLAN) {
        return res.status(409).json({
          success: false,
          message: `Meal plan cannot contain more than ${MAX_MEALS_PER_PLAN} meals.`,
          code: "MEAL_PLAN_LIMIT_EXCEEDED",
        });
      }

      return res.status(409).json({
        success: false,
        message: "Meal plan changed concurrently. Please retry.",
        code: "MEAL_PLAN_CONFLICT",
      });
    }

    const recipeMap = new Map([[String(recipe._id), recipe]]);
    return res.status(201).json({
      success: true,
      message: "Meal added to plan successfully.",
      data: formatMealSlot(newMeal, recipeMap),
    });
  } catch (error) {
    return next(error);
  }
}

async function updateMeal(req, res, next) {
  try {
    const parsedParams = mealSlotParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const parsedBody = updateMealSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return next(parsedBody.error);
    }

    const updates = parsedBody.data;
    const mealObjectId = new mongoose.Types.ObjectId(parsedParams.data.mealId);

    const existing = await MealPlan.findOne({
      _id: parsedParams.data.id,
      userId: req.user.id,
    })
      .select("startDate endDate meals")
      .lean();

    if (!existing) {
      return sendMealPlanNotFound(res);
    }

    const targetMeal = (existing.meals || []).find(
      (m) => String(m._id) === parsedParams.data.mealId
    );
    if (!targetMeal) {
      return sendMealNotFound(res);
    }

    const nextDate = updates.date ?? targetMeal.date;
    const nextMealType = updates.mealType ?? targetMeal.mealType;
    const slotChanging =
      updates.date !== undefined || updates.mealType !== undefined;

    const setFields = {};
    if (updates.date !== undefined) {
      setFields["meals.$[target].date"] = updates.date;
    }
    if (updates.mealType !== undefined) {
      setFields["meals.$[target].mealType"] = updates.mealType;
    }
    if (updates.servings !== undefined) {
      setFields["meals.$[target].servings"] = updates.servings;
    }
    if (updates.status !== undefined) {
      setFields["meals.$[target].status"] = updates.status;
    }
    if (updates.notes !== undefined) {
      setFields["meals.$[target].notes"] = updates.notes;
    }

    const andClauses = [
      {
        meals: {
          $elemMatch: {
            _id: mealObjectId,
            ...(slotChanging
              ? { date: targetMeal.date, mealType: targetMeal.mealType }
              : {}),
          },
        },
      },
    ];

    if (slotChanging) {
      andClauses.push({
        meals: {
          $not: {
            $elemMatch: {
              _id: { $ne: mealObjectId },
              date: nextDate,
              mealType: nextMealType,
              recipeId: targetMeal.recipeId,
            },
          },
        },
      });
    }

    const updated = await MealPlan.findOneAndUpdate(
      {
        _id: parsedParams.data.id,
        userId: req.user.id,
        startDate: { $lte: nextDate },
        endDate: { $gte: nextDate },
        $and: andClauses,
      },
      { $set: setFields },
      {
        returnDocument: "after",
        arrayFilters: [{ "target._id": mealObjectId }],
      }
    ).lean();

    if (!updated) {
      const current = await MealPlan.findOne({
        _id: parsedParams.data.id,
        userId: req.user.id,
      })
        .select("startDate endDate meals")
        .lean();

      if (!current) {
        return sendMealPlanNotFound(res);
      }

      const currentMeal = (current.meals || []).find(
        (m) => String(m._id) === parsedParams.data.mealId
      );
      if (!currentMeal) {
        return sendMealNotFound(res);
      }

      const nextMs = nextDate.getTime();
      if (
        nextMs < current.startDate.getTime() ||
        nextMs > current.endDate.getTime()
      ) {
        return sendDateOutOfRange(res);
      }

      const hasDuplicate = (current.meals || []).some(
        (m) =>
          String(m._id) !== parsedParams.data.mealId &&
          m.date.getTime() === nextMs &&
          m.mealType === nextMealType &&
          String(m.recipeId) === String(currentMeal.recipeId)
      );
      if (hasDuplicate) {
        return sendDuplicateMealSlot(res);
      }

      return res.status(409).json({
        success: false,
        message: "Scheduled meal changed concurrently. Please retry.",
        code: "MEAL_UPDATE_CONFLICT",
      });
    }

    const updatedMeal = (updated.meals || []).find(
      (m) => String(m._id) === parsedParams.data.mealId
    );
    return res.status(200).json({
      success: true,
      message: "Scheduled meal updated successfully.",
      data: formatMealSlot(updatedMeal),
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteMeal(req, res, next) {
  try {
    const parsedParams = mealSlotParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const mealObjectId = new mongoose.Types.ObjectId(parsedParams.data.mealId);

    const updated = await MealPlan.findOneAndUpdate(
      {
        _id: parsedParams.data.id,
        userId: req.user.id,
        "meals._id": mealObjectId,
      },
      { $pull: { meals: { _id: mealObjectId } } },
      { returnDocument: "after" }
    )
      .select("_id")
      .lean();

    if (!updated) {
      const planExists = await MealPlan.exists({
        _id: parsedParams.data.id,
        userId: req.user.id,
      });
      if (!planExists) {
        return sendMealPlanNotFound(res);
      }
      return sendMealNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Scheduled meal removed successfully.",
      data: {
        planId: String(updated._id),
        mealId: parsedParams.data.mealId,
        deleted: true,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getShoppingList(req, res, next) {
  try {
    const parsedParams = mealPlanIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const parsedQuery = shoppingListQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return next(parsedQuery.error);
    }

    const result = await generateShoppingListForMealPlan({
      planId: parsedParams.data.id,
      userId: req.user.id,
      includeOptional: parsedQuery.data.includeOptional,
    });

    if (!result) {
      return sendMealPlanNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Shopping list generated successfully.",
      data: {
        items: result.items,
        summary: result.summary,
      },
      meta: result.meta,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createMealPlan,
  listMealPlans,
  getMealPlanById,
  updateMealPlan,
  deleteMealPlan,
  addMeal,
  updateMeal,
  deleteMeal,
  getShoppingList,
};
