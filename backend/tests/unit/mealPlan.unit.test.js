const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const MealPlan = require("../../src/models/MealPlan");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

const buildValidPlan = (overrides = {}) => ({
  userId: new mongoose.Types.ObjectId(),
  name: "Weekly Plan",
  startDate: "2026-12-01",
  endDate: "2026-12-07",
  meals: [
    {
      date: "2026-12-01",
      mealType: "breakfast",
      recipeId: new mongoose.Types.ObjectId(),
      servings: 2,
      status: "planned",
      notes: "Prep ahead",
    },
  ],
  ...overrides,
});

describe("MealPlan model schema & validation", () => {
  it("accepts a valid MealPlan document with UTC normalization, defaults, subdocument _id, and timestamps", async () => {
    const doc = new MealPlan(
      buildValidPlan({
        name: "  Family Week  ",
        startDate: "2026-12-01T18:30:00.000Z",
        endDate: "2026-12-07T23:59:59.999Z",
        meals: [
          {
            date: "2026-12-02T00:30:00+05:30", // 2026-12-01 UTC
            mealType: "  DINNER ",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 4,
          },
        ],
      })
    );

    const error = await validateDoc(doc);
    assert.equal(error, null);
    assert.equal(doc.collection.name, "mealplans");
    assert.equal(MealPlan.schema.options.timestamps, true);
    assert.equal(doc.name, "Family Week");
    assert.equal(doc.startDate.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(doc.endDate.toISOString(), "2026-12-07T00:00:00.000Z");
    assert.equal(doc.meals[0].date.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(doc.meals[0].mealType, "dinner");
    assert.equal(doc.meals[0].status, "planned");
    assert.equal(doc.meals[0].notes, null);
    assert.ok(doc.meals[0]._id instanceof mongoose.Types.ObjectId);
    assert.equal("__v" in doc.toJSON(), false);

    const minimal = new MealPlan({
      userId: new mongoose.Types.ObjectId(),
      name: "Empty Week",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
    });
    assert.equal(await validateDoc(minimal), null);
    assert.deepEqual(minimal.meals, []);
  });

  it("requires core fields and validates name length", async () => {
    const empty = new MealPlan({});
    const error = await validateDoc(empty);
    assert.ok(error);
    for (const field of ["userId", "name", "startDate", "endDate"]) {
      assert.ok(error.errors[field], `Expected required error for ${field}`);
    }

    const blankName = new MealPlan(buildValidPlan({ name: "   " }));
    assert.ok((await validateDoc(blankName))?.errors.name);

    const longName = new MealPlan(buildValidPlan({ name: "a".repeat(101) }));
    assert.ok((await validateDoc(longName))?.errors.name);
  });

  it("rejects invalid and rollover calendar dates", async () => {
    for (const badDate of [
      "2026-02-31",
      "2026-02-31T00:00:00.000Z",
      "2026-04-31T12:00:00Z",
      "not-a-date",
      "   ",
      1766188800000,
      true,
    ]) {
      const badStart = new MealPlan(buildValidPlan({ startDate: badDate }));
      assert.ok(
        (await validateDoc(badStart))?.errors.startDate,
        `Expected startDate error for ${JSON.stringify(badDate)}`
      );

      const badEnd = new MealPlan(buildValidPlan({ endDate: badDate }));
      assert.ok(
        (await validateDoc(badEnd))?.errors.endDate,
        `Expected endDate error for ${JSON.stringify(badDate)}`
      );
    }
  });

  it("enforces 1-day, 31-day, and 32-day inclusive UTC boundaries and rejects endDate before startDate", async () => {
    const oneDay = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-01",
        endDate: "2026-12-01",
        meals: [],
      })
    );
    assert.equal(await validateDoc(oneDay), null);

    const thirtyOneDays = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-01",
        endDate: "2026-12-31",
        meals: [],
      })
    );
    assert.equal(await validateDoc(thirtyOneDays), null);

    const thirtyTwoDays = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-01",
        endDate: "2027-01-01",
        meals: [],
      })
    );
    assert.ok((await validateDoc(thirtyTwoDays))?.errors.endDate);

    const reversed = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-02",
        endDate: "2026-12-01",
        meals: [],
      })
    );
    assert.ok((await validateDoc(reversed))?.errors.endDate);
  });

  it("rejects meal dates outside the plan date range", async () => {
    const beforeRange = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        meals: [
          {
            date: "2026-12-04",
            mealType: "lunch",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
          },
        ],
      })
    );
    assert.ok((await validateDoc(beforeRange))?.errors.meals);

    const afterRange = new MealPlan(
      buildValidPlan({
        startDate: "2026-12-05",
        endDate: "2026-12-10",
        meals: [
          {
            date: "2026-12-11",
            mealType: "dinner",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
          },
        ],
      })
    );
    assert.ok((await validateDoc(afterRange))?.errors.meals);
  });

  it("validates all mealType and status enums, servings bounds, and notes length", async () => {
    const validMealTypes = ["breakfast", "lunch", "dinner", "snack"];
    const validStatuses = ["planned", "cooked", "skipped"];

    for (const mealType of validMealTypes) {
      for (const status of validStatuses) {
        const doc = new MealPlan(
          buildValidPlan({
            meals: [
              {
                date: "2026-12-01",
                mealType,
                recipeId: new mongoose.Types.ObjectId(),
                servings: 1,
                status,
              },
            ],
          })
        );
        assert.equal(await validateDoc(doc), null);
      }
    }

    const badType = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "brunch",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
          },
        ],
      })
    );
    assert.ok((await validateDoc(badType))?.errors["meals.0.mealType"]);

    const badStatus = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "lunch",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
            status: "cancelled",
          },
        ],
      })
    );
    assert.ok((await validateDoc(badStatus))?.errors["meals.0.status"]);

    for (const badServings of [0, -1, 1.5, 51, Number.NaN]) {
      const doc = new MealPlan(
        buildValidPlan({
          meals: [
            {
              date: "2026-12-01",
              mealType: "lunch",
              recipeId: new mongoose.Types.ObjectId(),
              servings: badServings,
            },
          ],
        })
      );
      assert.ok(
        (await validateDoc(doc))?.errors["meals.0.servings"],
        `Expected servings error for ${badServings}`
      );
    }

    const maxServings = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "lunch",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 50,
            notes: "a".repeat(200),
          },
        ],
      })
    );
    assert.equal(await validateDoc(maxServings), null);

    const longNotes = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "lunch",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
            notes: "a".repeat(201),
          },
        ],
      })
    );
    assert.ok((await validateDoc(longNotes))?.errors["meals.0.notes"]);
  });

  it("enforces the 100-meal limit and rejects duplicate (date, mealType, recipeId) combinations", async () => {
    const makeMeals = (count) =>
      Array.from({ length: count }, (_, i) => ({
        date: "2026-12-01",
        mealType: "dinner",
        recipeId: new mongoose.Types.ObjectId(),
        servings: 2,
      }));

    const hundred = new MealPlan(buildValidPlan({ meals: makeMeals(100) }));
    assert.equal(await validateDoc(hundred), null);

    const hundredOne = new MealPlan(buildValidPlan({ meals: makeMeals(101) }));
    assert.ok((await validateDoc(hundredOne))?.errors.meals);

    const sharedRecipeId = new mongoose.Types.ObjectId();
    // Same (date, mealType, recipeId) -> rejected
    const duplicate = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "dinner",
            recipeId: sharedRecipeId,
            servings: 2,
          },
          {
            date: "2026-12-01T12:00:00Z", // same UTC day!
            mealType: "DINNER",
            recipeId: sharedRecipeId,
            servings: 4,
          },
        ],
      })
    );
    assert.ok((await validateDoc(duplicate))?.errors.meals);

    // Same (date, mealType) with DIFFERENT recipeIds -> allowed
    const differentRecipes = new MealPlan(
      buildValidPlan({
        meals: [
          {
            date: "2026-12-01",
            mealType: "dinner",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
          },
          {
            date: "2026-12-01",
            mealType: "dinner",
            recipeId: new mongoose.Types.ObjectId(),
            servings: 2,
          },
        ],
      })
    );
    assert.equal(await validateDoc(differentRecipes), null);
  });

  it("marks userId as immutable ref to User and defines exactly the 2 approved indexes", () => {
    const userPath = MealPlan.schema.path("userId");
    assert.equal(userPath.options.ref, "User");
    assert.equal(userPath.options.immutable, true);

    const originalUserId = new mongoose.Types.ObjectId();
    const doc = new MealPlan(buildValidPlan({ userId: originalUserId }));
    doc.$isNew = false;
    doc.userId = new mongoose.Types.ObjectId();
    assert.equal(String(doc.userId), String(originalUserId));

    const indexes = MealPlan.schema.indexes();
    assert.equal(indexes.length, 2);

    const byName = new Map(indexes.map(([spec, opts]) => [opts.name, { spec, opts }]));
    assert.deepEqual(byName.get("mealplan_user_start_idx")?.spec, {
      userId: 1,
      startDate: -1,
      _id: -1,
    });
    assert.deepEqual(byName.get("mealplan_user_end_idx")?.spec, {
      userId: 1,
      endDate: 1,
    });
  });
});
