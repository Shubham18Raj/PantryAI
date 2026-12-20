const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  createMealPlanSchema,
  updateMealPlanSchema,
  mealPlanIdParamSchema,
  mealSlotParamsSchema,
  addMealSchema,
  updateMealSchema,
  listMealPlansQuerySchema,
  shoppingListQuerySchema,
} = require("../../src/validators/mealPlanValidators");

describe("Meal plan Zod validators", () => {
  const validId = new mongoose.Types.ObjectId().toHexString();
  const validMealId = new mongoose.Types.ObjectId().toHexString();
  const validRecipeId = new mongoose.Types.ObjectId().toHexString();
  const validUserId = new mongoose.Types.ObjectId().toHexString();

  it("validates createMealPlanSchema with UTC normalization, trimming, and 1/31-day boundaries", () => {
    const oneDay = createMealPlanSchema.safeParse({
      name: "  Single Day  ",
      startDate: "2026-12-01",
      endDate: "2026-12-01",
    });
    assert.equal(oneDay.success, true);
    assert.equal(oneDay.data.name, "Single Day");
    assert.equal(oneDay.data.startDate.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(oneDay.data.endDate.toISOString(), "2026-12-01T00:00:00.000Z");

    const thirtyOneDays = createMealPlanSchema.safeParse({
      name: "a".repeat(100),
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    assert.equal(thirtyOneDays.success, true);

    const offsetDate = createMealPlanSchema.safeParse({
      name: "Offset Plan",
      startDate: "2026-12-20T00:30:00+05:30",
      endDate: "2026-12-25T23:59:59Z",
    });
    assert.equal(offsetDate.success, true);
    assert.equal(
      offsetDate.data.startDate.toISOString(),
      "2026-12-19T00:00:00.000Z"
    );
    assert.equal(
      offsetDate.data.endDate.toISOString(),
      "2026-12-25T00:00:00.000Z"
    );
  });

  it("rejects invalid createMealPlanSchema payloads, rollover dates, 32-day/reversed ranges, and userId injection", () => {
    for (const payload of [
      {},
      { name: "   ", startDate: "2026-12-01", endDate: "2026-12-07" },
      { name: "a".repeat(101), startDate: "2026-12-01", endDate: "2026-12-07" },
      { name: "Bad Start", startDate: "2026-02-31", endDate: "2026-12-07" },
      { name: "Bad ISO", startDate: "2026-02-31T00:00:00.000Z", endDate: "2026-12-07" },
      { name: "Bad End", startDate: "2026-12-01", endDate: "2026-04-31T12:00:00Z" },
      { name: "Num Date", startDate: 1766188800000, endDate: "2026-12-07" },
      { name: "32 Days", startDate: "2026-12-01", endDate: "2027-01-01" },
      { name: "Reversed", startDate: "2026-12-02", endDate: "2026-12-01" },
      { name: "Injected", startDate: "2026-12-01", endDate: "2026-12-07", userId: validUserId },
      { name: "Unknown", startDate: "2026-12-01", endDate: "2026-12-07", extra: true },
    ]) {
      assert.equal(
        createMealPlanSchema.safeParse(payload).success,
        false,
        `Expected rejection for ${JSON.stringify(payload)}`
      );
    }
  });

  it("validates updateMealPlanSchema partial updates and rejects empty/invalid/injected payloads", () => {
    assert.equal(updateMealPlanSchema.safeParse({ name: "  New Name " }).success, true);
    assert.equal(updateMealPlanSchema.safeParse({ startDate: "2026-12-02" }).success, true);
    assert.equal(
      updateMealPlanSchema.safeParse({
        startDate: "2026-12-01",
        endDate: "2026-12-31",
      }).success,
      true
    );

    for (const payload of [
      {},
      { name: "   " },
      { startDate: "2026-12-05", endDate: "2026-12-04" },
      { startDate: "2026-12-01", endDate: "2027-01-01" },
      { userId: validUserId },
      { meals: [] },
      { unknown: 1 },
    ]) {
      assert.equal(
        updateMealPlanSchema.safeParse(payload).success,
        false,
        `Expected update rejection for ${JSON.stringify(payload)}`
      );
    }
  });

  it("validates plan ID and meal ID route parameters strictly", () => {
    assert.equal(
      mealPlanIdParamSchema.safeParse({ id: ` ${validId} ` }).success,
      true
    );
    assert.equal(
      mealSlotParamsSchema.safeParse({ id: validId, mealId: validMealId }).success,
      true
    );

    for (const bad of [
      {},
      { id: "bad" },
      { id: "123456789012" },
      { id: validId, extra: "x" },
    ]) {
      assert.equal(mealPlanIdParamSchema.safeParse(bad).success, false);
    }

    for (const bad of [
      { id: validId },
      { id: validId, mealId: "bad" },
      { id: "bad", mealId: validMealId },
      { id: validId, mealId: validMealId, extra: "x" },
    ]) {
      assert.equal(mealSlotParamsSchema.safeParse(bad).success, false);
    }
  });

  it("validates addMealSchema enums, optional servings, notes, and rejects invalid/injected fields", () => {
    for (const mealType of ["breakfast", "lunch", "dinner", "snack"]) {
      const ok = addMealSchema.safeParse({
        date: "2026-12-01",
        mealType: `  ${mealType.toUpperCase()}  `,
        recipeId: validRecipeId,
      });
      assert.equal(ok.success, true);
      assert.equal(ok.data.mealType, mealType);
      assert.equal(ok.data.servings, undefined);
      assert.equal(ok.data.notes, null);
    }

    const full = addMealSchema.safeParse({
      date: "2026-12-01",
      mealType: "dinner",
      recipeId: validRecipeId,
      servings: 50,
      notes: "a".repeat(200),
    });
    assert.equal(full.success, true);

    for (const bad of [
      {},
      { date: "2026-02-31", mealType: "lunch", recipeId: validRecipeId },
      { date: "2026-12-01", mealType: "brunch", recipeId: validRecipeId },
      { date: "2026-12-01", mealType: "lunch", recipeId: "bad" },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, servings: 0 },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, servings: 1.5 },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, servings: 51 },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, notes: "a".repeat(201) },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, userId: validUserId },
      { date: "2026-12-01", mealType: "lunch", recipeId: validRecipeId, extra: 1 },
    ]) {
      assert.equal(
        addMealSchema.safeParse(bad).success,
        false,
        `Expected addMeal rejection for ${JSON.stringify(bad)}`
      );
    }
  });

  it("validates updateMealSchema statuses, null clearing, and rejects empty/recipeId/userId", () => {
    for (const status of ["planned", "cooked", "skipped"]) {
      const ok = updateMealSchema.safeParse({ status: ` ${status.toUpperCase()} ` });
      assert.equal(ok.success, true);
      assert.equal(ok.data.status, status);
    }

    const clearNotes = updateMealSchema.safeParse({ notes: null });
    assert.equal(clearNotes.success, true);
    assert.deepEqual(clearNotes.data, { notes: null });

    for (const bad of [
      {},
      { status: "cancelled" },
      { recipeId: validRecipeId },
      { userId: validUserId },
      { servings: 0 },
      { date: "2026-02-31T00:00:00.000Z" },
      { extra: true },
    ]) {
      assert.equal(
        updateMealSchema.safeParse(bad).success,
        false,
        `Expected updateMeal rejection for ${JSON.stringify(bad)}`
      );
    }
  });

  it("validates listMealPlansQuerySchema pagination and activeOn date filter", () => {
    const defaults = listMealPlansQuerySchema.safeParse({});
    assert.equal(defaults.success, true);
    assert.deepEqual(defaults.data, { page: 1, limit: 12 });

    const withActive = listMealPlansQuerySchema.safeParse({
      activeOn: "2026-12-15",
      page: "1000",
      limit: "50",
    });
    assert.equal(withActive.success, true);
    assert.equal(
      withActive.data.activeOn.toISOString(),
      "2026-12-15T00:00:00.000Z"
    );
    assert.equal(withActive.data.page, 1000);
    assert.equal(withActive.data.limit, 50);

    for (const bad of [
      { activeOn: "2026-02-31" },
      { activeOn: "" },
      { page: "0" },
      { page: "1001" },
      { limit: "0" },
      { limit: "51" },
      { userId: validUserId },
    ]) {
      assert.equal(listMealPlansQuerySchema.safeParse(bad).success, false);
    }
  });

  it("validates shoppingListQuerySchema includeOptional strictly", () => {
    assert.deepEqual(shoppingListQuerySchema.safeParse({}).data, {
      includeOptional: false,
    });
    assert.deepEqual(
      shoppingListQuerySchema.safeParse({ includeOptional: "true" }).data,
      { includeOptional: true }
    );
    assert.deepEqual(
      shoppingListQuerySchema.safeParse({ includeOptional: " FALSE " }).data,
      { includeOptional: false }
    );

    for (const bad of [
      { includeOptional: "yes" },
      { includeOptional: "1" },
      { includeOptional: "" },
      { includeOptional: "true", extra: "1" },
    ]) {
      assert.equal(shoppingListQuerySchema.safeParse(bad).success, false);
    }
  });
});
