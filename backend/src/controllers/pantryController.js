const mongoose = require("mongoose");
const Ingredient = require("../models/Ingredient");
const PantryItem = require("../models/PantryItem");
const {
  pantryItemIdParamSchema,
  createPantryItemSchema,
  updatePantryItemSchema,
  listPantryQuerySchema,
  expiringPantryQuerySchema,
} = require("../validators/pantryValidators");
const { resolveUnitFactor } = require("../utils/unitConversion");
const {
  DEFAULT_EXPIRING_SOON_DAYS,
  toUtcStartOfDay,
  computePantryStatus,
} = require("../utils/pantryStatus");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const INGREDIENT_SELECT =
  "name normalizedName category unitType canonicalUnit defaultUnit unitConversions allergens";

function formatIngredientRef(ingredient) {
  return {
    id: String(ingredient._id),
    name: ingredient.name,
    normalizedName: ingredient.normalizedName,
    category: ingredient.category,
    unitType: ingredient.unitType,
    canonicalUnit: ingredient.canonicalUnit,
    defaultUnit: ingredient.defaultUnit,
    allergens: Array.isArray(ingredient.allergens) ? ingredient.allergens : [],
  };
}

function formatPantryItem(doc, ingredient, statusOptions = {}) {
  const { daysRemaining, expiryStatus, isLowStock } = computePantryStatus(
    doc,
    statusOptions
  );

  return {
    id: String(doc._id),
    ingredient: formatIngredientRef(ingredient),
    quantity: doc.quantity,
    unit: doc.unit,
    expiryDate: doc.expiryDate ?? null,
    daysRemaining,
    expiryStatus,
    lowStockThreshold: doc.lowStockThreshold ?? null,
    isLowStock,
    notes: doc.notes ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function sendInvalidResourceId(res) {
  return res.status(400).json({
    success: false,
    message: "Invalid resource identifier.",
    code: "INVALID_RESOURCE_ID",
  });
}

function sendPantryItemNotFound(res) {
  return res.status(404).json({
    success: false,
    message: "Pantry item not found.",
    code: "PANTRY_ITEM_NOT_FOUND",
  });
}

function sendInvalidUnit(res, message) {
  return res.status(400).json({
    success: false,
    message: message || "Unit is not supported for this ingredient.",
    code: "INVALID_UNIT",
  });
}

function buildExpiryStatusMatch(expiryStatus, todayUtc) {
  const soonCutoffUtc = new Date(
    todayUtc.getTime() + DEFAULT_EXPIRING_SOON_DAYS * MS_PER_DAY
  );

  switch (expiryStatus) {
    case "no_expiry":
      return { expiryDate: null };
    case "expired":
      return { expiryDate: { $type: "date", $lt: todayUtc } };
    case "expiring_soon":
      return {
        expiryDate: { $type: "date", $gte: todayUtc, $lte: soonCutoffUtc },
      };
    case "fresh":
      return { expiryDate: { $type: "date", $gt: soonCutoffUtc } };
    default:
      return null;
  }
}

function buildLowStockMatch(lowStock) {
  if (lowStock === true) {
    return {
      $expr: {
        $and: [
          { $ne: ["$lowStockThreshold", null] },
          { $lte: ["$quantity", "$lowStockThreshold"] },
        ],
      },
    };
  }

  if (lowStock === false) {
    return {
      $expr: {
        $or: [
          { $eq: ["$lowStockThreshold", null] },
          { $gt: ["$quantity", "$lowStockThreshold"] },
        ],
      },
    };
  }

  return null;
}

const PANTRY_AGG_PROJECT = Object.freeze({
  _id: 1,
  quantity: 1,
  unit: 1,
  expiryDate: 1,
  lowStockThreshold: 1,
  notes: 1,
  createdAt: 1,
  updatedAt: 1,
  ingredient: {
    _id: "$ingredient._id",
    name: "$ingredient.name",
    normalizedName: "$ingredient.normalizedName",
    category: "$ingredient.category",
    unitType: "$ingredient.unitType",
    canonicalUnit: "$ingredient.canonicalUnit",
    defaultUnit: "$ingredient.defaultUnit",
    allergens: "$ingredient.allergens",
  },
});

async function createPantryItem(req, res, next) {
  try {
    const parsed = createPantryItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const data = parsed.data;
    const ingredient = await Ingredient.findById(data.ingredientId)
      .select(INGREDIENT_SELECT)
      .lean();

    if (!ingredient) {
      return res.status(404).json({
        success: false,
        message: "Ingredient not found.",
        code: "INGREDIENT_NOT_FOUND",
      });
    }

    const resolvedUnit = resolveUnitFactor(data.unit, ingredient);
    if (!resolvedUnit.ok) {
      return sendInvalidUnit(res, resolvedUnit.message);
    }

    let created;
    try {
      created = await PantryItem.create({
        userId: req.user.id,
        ingredientId: ingredient._id,
        quantity: data.quantity,
        unit: resolvedUnit.unit,
        expiryDate: data.expiryDate,
        lowStockThreshold: data.lowStockThreshold,
        notes: data.notes,
      });
    } catch (error) {
      if (error && error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: "This ingredient is already in your pantry.",
          code: "DUPLICATE_PANTRY_ITEM",
        });
      }
      throw error;
    }

    return res.status(201).json({
      success: true,
      message: "Pantry item added successfully.",
      data: formatPantryItem(created.toObject(), ingredient),
    });
  } catch (error) {
    return next(error);
  }
}

async function listPantryItems(req, res, next) {
  try {
    const parsed = listPantryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const now = new Date();
    const todayUtc = toUtcStartOfDay(now);
    const userObjectId = new mongoose.Types.ObjectId(req.user.id);
    const skip = (params.page - 1) * params.limit;

    const initialMatch = { userId: userObjectId };
    if (params.expiryStatus !== undefined) {
      Object.assign(
        initialMatch,
        buildExpiryStatusMatch(params.expiryStatus, todayUtc)
      );
    }
    if (params.lowStock !== undefined) {
      Object.assign(initialMatch, buildLowStockMatch(params.lowStock));
    }

    const pipeline = [
      { $match: initialMatch },
      {
        $lookup: {
          from: "ingredients",
          localField: "ingredientId",
          foreignField: "_id",
          as: "ingredient",
        },
      },
      { $unwind: "$ingredient" },
    ];

    if (params.category !== undefined) {
      pipeline.push({ $match: { "ingredient.category": params.category } });
    }

    if (params.sort === "expiry") {
      // Null expiry dates sort last; earliest real expiry dates appear first.
      pipeline.push(
        {
          $addFields: {
            _hasNoExpiry: { $cond: [{ $eq: ["$expiryDate", null] }, 1, 0] },
          },
        },
        { $sort: { _hasNoExpiry: 1, expiryDate: 1, _id: 1 } }
      );
    } else if (params.sort === "name") {
      pipeline.push({
        $sort: { "ingredient.normalizedName": 1, _id: 1 },
      });
    } else {
      pipeline.push({ $sort: { updatedAt: -1, _id: -1 } });
    }

    pipeline.push({
      $facet: {
        items: [
          { $skip: skip },
          { $limit: params.limit },
          { $project: PANTRY_AGG_PROJECT },
        ],
        totalCount: [{ $count: "count" }],
      },
    });

    const [result] = await PantryItem.aggregate(pipeline);
    const items = result?.items || [];
    const total = result?.totalCount?.[0]?.count || 0;

    return res.status(200).json({
      success: true,
      message: "Pantry items retrieved successfully.",
      data: items.map((item) =>
        formatPantryItem(item, item.ingredient, { now })
      ),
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

async function listExpiringItems(req, res, next) {
  try {
    const parsed = expiringPantryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return next(parsed.error);
    }

    const params = parsed.data;
    const now = new Date();
    const todayUtc = toUtcStartOfDay(now);
    const windowEndUtc = new Date(
      todayUtc.getTime() + params.days * MS_PER_DAY
    );
    const userObjectId = new mongoose.Types.ObjectId(req.user.id);
    const skip = (params.page - 1) * params.limit;

    const pipeline = [
      {
        $match: {
          userId: userObjectId,
          expiryDate: { $type: "date", $lte: windowEndUtc },
        },
      },
      {
        $lookup: {
          from: "ingredients",
          localField: "ingredientId",
          foreignField: "_id",
          as: "ingredient",
        },
      },
      { $unwind: "$ingredient" },
      { $sort: { expiryDate: 1, _id: 1 } },
      {
        $facet: {
          items: [
            { $skip: skip },
            { $limit: params.limit },
            { $project: PANTRY_AGG_PROJECT },
          ],
          totalCount: [{ $count: "count" }],
        },
      },
    ];

    const [result] = await PantryItem.aggregate(pipeline);
    const items = result?.items || [];
    const total = result?.totalCount?.[0]?.count || 0;

    return res.status(200).json({
      success: true,
      message: "Expiring pantry items retrieved successfully.",
      data: items.map((item) =>
        formatPantryItem(item, item.ingredient, {
          now,
          expiringSoonDays: params.days,
        })
      ),
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / params.limit),
        days: params.days,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getPantryItemById(req, res, next) {
  try {
    const parsed = pantryItemIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidResourceId(res);
    }

    const item = await PantryItem.findOne({
      _id: parsed.data.id,
      userId: req.user.id,
    })
      .populate({ path: "ingredientId", select: INGREDIENT_SELECT })
      .lean();

    if (!item || !item.ingredientId) {
      return sendPantryItemNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Pantry item retrieved successfully.",
      data: formatPantryItem(item, item.ingredientId),
    });
  } catch (error) {
    return next(error);
  }
}

async function updatePantryItem(req, res, next) {
  try {
    const parsedParams = pantryItemIdParamSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return sendInvalidResourceId(res);
    }

    const parsedBody = updatePantryItemSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return next(parsedBody.error);
    }

    const updates = parsedBody.data;
    const existing = await PantryItem.findOne({
      _id: parsedParams.data.id,
      userId: req.user.id,
    })
      .populate({ path: "ingredientId", select: INGREDIENT_SELECT })
      .lean();

    if (!existing || !existing.ingredientId) {
      return sendPantryItemNotFound(res);
    }

    const ingredient = existing.ingredientId;
    const setFields = {};

    if (updates.unit !== undefined) {
      const resolvedUnit = resolveUnitFactor(updates.unit, ingredient);
      if (!resolvedUnit.ok) {
        return sendInvalidUnit(res, resolvedUnit.message);
      }

      if (
        resolvedUnit.unit !== existing.unit &&
        updates.lowStockThreshold === undefined
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Changing unit requires providing lowStockThreshold (a number or null) in the same request.",
          code: "LOW_STOCK_THRESHOLD_REQUIRED",
        });
      }

      setFields.unit = resolvedUnit.unit;
    }

    if (updates.quantity !== undefined) {
      setFields.quantity = updates.quantity;
    }
    if (updates.expiryDate !== undefined) {
      setFields.expiryDate = updates.expiryDate;
    }
    if (updates.lowStockThreshold !== undefined) {
      setFields.lowStockThreshold = updates.lowStockThreshold;
    }
    if (updates.notes !== undefined) {
      setFields.notes = updates.notes;
    }

    // Guard against a concurrent unit change misaligning lowStockThreshold with unit.
    const updateFilter = {
      _id: parsedParams.data.id,
      userId: req.user.id,
      ...(updates.unit !== undefined && updates.lowStockThreshold === undefined
        ? { unit: existing.unit }
        : {}),
    };

    const updated = await PantryItem.findOneAndUpdate(
      updateFilter,
      { $set: setFields },
      { returnDocument: "after", runValidators: true }
    )
      .populate({ path: "ingredientId", select: INGREDIENT_SELECT })
      .lean();

    if (!updated) {
      const stillExists = await PantryItem.exists({
        _id: parsedParams.data.id,
        userId: req.user.id,
      });
      if (!stillExists) {
        return sendPantryItemNotFound(res);
      }
      return res.status(409).json({
        success: false,
        message:
          "Pantry item unit changed concurrently. Refresh and retry with lowStockThreshold.",
        code: "PANTRY_UPDATE_CONFLICT",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Pantry item updated successfully.",
      data: formatPantryItem(updated, updated.ingredientId),
    });
  } catch (error) {
    return next(error);
  }
}

async function deletePantryItem(req, res, next) {
  try {
    const parsed = pantryItemIdParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return sendInvalidResourceId(res);
    }

    const deleted = await PantryItem.findOneAndDelete({
      _id: parsed.data.id,
      userId: req.user.id,
    })
      .select("_id")
      .lean();

    if (!deleted) {
      return sendPantryItemNotFound(res);
    }

    return res.status(200).json({
      success: true,
      message: "Pantry item deleted successfully.",
      data: {
        id: String(deleted._id),
        deleted: true,
      },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createPantryItem,
  listPantryItems,
  listExpiringItems,
  getPantryItemById,
  updatePantryItem,
  deletePantryItem,
};
