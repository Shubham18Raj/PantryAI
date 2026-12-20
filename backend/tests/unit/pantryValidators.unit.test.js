const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  PANTRY_SORT_OPTIONS,
  MAX_PANTRY_QUANTITY,
  pantryItemIdParamSchema,
  createPantryItemSchema,
  updatePantryItemSchema,
  listPantryQuerySchema,
  expiringPantryQuerySchema,
} = require("../../src/validators/pantryValidators");

describe("Pantry Zod validators", () => {
  const validIngredientId = new mongoose.Types.ObjectId().toHexString();
  const validUserId = new mongoose.Types.ObjectId().toHexString();

  it("validates createPantryItemSchema with full payload, normalization, and defaults", () => {
    const full = createPantryItemSchema.safeParse({
      ingredientId: `  ${validIngredientId}  `,
      quantity: 1.5,
      unit: "  KG  ",
      expiryDate: "2027-01-10",
      lowStockThreshold: 0.5,
      notes: "  Crisper drawer  ",
    });

    assert.equal(full.success, true);
    assert.equal(full.data.ingredientId, validIngredientId);
    assert.equal(full.data.quantity, 1.5);
    assert.equal(full.data.unit, "kg");
    assert.equal(full.data.expiryDate.toISOString(), "2027-01-10T00:00:00.000Z");
    assert.equal(full.data.lowStockThreshold, 0.5);
    assert.equal(full.data.notes, "Crisper drawer");

    const minimal = createPantryItemSchema.safeParse({
      ingredientId: validIngredientId,
      quantity: MAX_PANTRY_QUANTITY,
      unit: "piece",
    });
    assert.equal(minimal.success, true);
    assert.equal(minimal.data.expiryDate, null);
    assert.equal(minimal.data.lowStockThreshold, null);
    assert.equal(minimal.data.notes, null);

    const explicitNulls = createPantryItemSchema.safeParse({
      ingredientId: validIngredientId,
      quantity: 2,
      unit: "cup",
      expiryDate: null,
      lowStockThreshold: 0,
      notes: null,
    });
    assert.equal(explicitNulls.success, true);
    assert.equal(explicitNulls.data.expiryDate, null);
    assert.equal(explicitNulls.data.lowStockThreshold, 0);
    assert.equal(explicitNulls.data.notes, null);
  });

  it("normalizes valid ISO offset expiry dates and rejects invalid or unsupported expiry inputs", () => {
    const offset = createPantryItemSchema.safeParse({
      ingredientId: validIngredientId,
      quantity: 1,
      unit: "l",
      expiryDate: "2026-12-20T00:30:00+05:30",
    });
    assert.equal(offset.success, true);
    assert.equal(offset.data.expiryDate.toISOString(), "2026-12-19T00:00:00.000Z");

    for (const badDate of [
      "",
      "   ",
      "2026-02-31",
      "2026-02-31T00:00:00.000Z",
      "2026-04-31T12:00:00Z",
      "not-a-date",
      1766188800000,
      true,
      { date: "2026-12-20" },
    ]) {
      const result = createPantryItemSchema.safeParse({
        ingredientId: validIngredientId,
        quantity: 1,
        unit: "g",
        expiryDate: badDate,
      });
      assert.equal(
        result.success,
        false,
        `Expected expiryDate rejection for ${JSON.stringify(badDate)}`
      );
    }
  });

  it("rejects missing fields, invalid numbers, bad units, long notes, unknown fields, and userId injection on create", () => {
    for (const payload of [
      {},
      { ingredientId: "bad-id", quantity: 1, unit: "g" },
      { ingredientId: "123456789012", quantity: 1, unit: "g" },
      { ingredientId: validIngredientId, quantity: 0, unit: "g" },
      { ingredientId: validIngredientId, quantity: -1, unit: "g" },
      { ingredientId: validIngredientId, quantity: 1_000_000.01, unit: "g" },
      { ingredientId: validIngredientId, quantity: Number.POSITIVE_INFINITY, unit: "g" },
      { ingredientId: validIngredientId, quantity: Number.NaN, unit: "g" },
      { ingredientId: validIngredientId, quantity: "2", unit: "g" },
      { ingredientId: validIngredientId, quantity: 1, unit: "   " },
      { ingredientId: validIngredientId, quantity: 1, unit: "a".repeat(31) },
      { ingredientId: validIngredientId, quantity: 1, unit: "g", lowStockThreshold: -0.1 },
      { ingredientId: validIngredientId, quantity: 1, unit: "g", notes: "a".repeat(201) },
      { ingredientId: validIngredientId, quantity: 1, unit: "g", userId: validUserId },
      { ingredientId: validIngredientId, quantity: 1, unit: "g", extraField: true },
    ]) {
      const result = createPantryItemSchema.safeParse(payload);
      assert.equal(
        result.success,
        false,
        `Expected create rejection for ${JSON.stringify(payload)}`
      );
    }
  });

  it("validates partial updates, clearing nullable fields, and rejects empty/immutable/unknown fields", () => {
    const qtyOnly = updatePantryItemSchema.safeParse({ quantity: 2.5 });
    assert.equal(qtyOnly.success, true);
    assert.deepEqual(qtyOnly.data, { quantity: 2.5 });

    const clearExpiry = updatePantryItemSchema.safeParse({
      expiryDate: null,
      lowStockThreshold: null,
      notes: null,
    });
    assert.equal(clearExpiry.success, true);
    assert.deepEqual(clearExpiry.data, {
      expiryDate: null,
      lowStockThreshold: null,
      notes: null,
    });

    const unitUpdate = updatePantryItemSchema.safeParse({ unit: "  TBSP  " });
    assert.equal(unitUpdate.success, true);
    assert.deepEqual(unitUpdate.data, { unit: "tbsp" });

    for (const payload of [
      {},
      { ingredientId: validIngredientId },
      { userId: validUserId },
      { quantity: 0 },
      { expiryDate: "2026-02-31T00:00:00.000Z" },
      { lowStockThreshold: -1 },
      { unknown: "value" },
    ]) {
      const result = updatePantryItemSchema.safeParse(payload);
      assert.equal(
        result.success,
        false,
        `Expected update rejection for ${JSON.stringify(payload)}`
      );
    }
  });

  it("validates pantry item ID params as strict 24-hex ObjectIds", () => {
    const validId = new mongoose.Types.ObjectId().toHexString();
    const ok = pantryItemIdParamSchema.safeParse({ id: ` ${validId} ` });
    assert.equal(ok.success, true);
    assert.equal(ok.data.id, validId);

    for (const input of [{}, { id: "" }, { id: "bad" }, { id: validId, x: "1" }]) {
      assert.equal(pantryItemIdParamSchema.safeParse(input).success, false);
    }
  });

  it("validates listPantryQuerySchema defaults, filters, booleans, and boundaries", () => {
    const defaults = listPantryQuerySchema.safeParse({});
    assert.equal(defaults.success, true);
    assert.deepEqual(defaults.data, {
      page: 1,
      limit: 12,
      sort: "updated",
    });
    assert.deepEqual([...PANTRY_SORT_OPTIONS], ["updated", "expiry", "name"]);

    const full = listPantryQuerySchema.safeParse({
      category: "  DAIRY ",
      expiryStatus: "  EXPIRING_SOON ",
      lowStock: "true",
      page: "2",
      limit: "50",
      sort: "expiry",
    });
    assert.equal(full.success, true);
    assert.deepEqual(full.data, {
      category: "dairy",
      expiryStatus: "expiring_soon",
      lowStock: true,
      page: 2,
      limit: 50,
      sort: "expiry",
    });

    for (const input of [
      { category: "bakery" },
      { expiryStatus: "stale" },
      { lowStock: "yes" },
      { lowStock: "1" },
      { page: "0" },
      { page: "1001" },
      { limit: "51" },
      { sort: "EXPIRY" },
      { userId: validUserId },
      { unknown: "1" },
    ]) {
      assert.equal(
        listPantryQuerySchema.safeParse(input).success,
        false,
        `Expected list query rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("validates expiringPantryQuerySchema defaults and day/pagination bounds", () => {
    const defaults = expiringPantryQuerySchema.safeParse({});
    assert.equal(defaults.success, true);
    assert.deepEqual(defaults.data, {
      days: 7,
      page: 1,
      limit: 12,
    });

    const custom = expiringPantryQuerySchema.safeParse({
      days: "90",
      page: "1",
      limit: "25",
    });
    assert.equal(custom.success, true);
    assert.deepEqual(custom.data, { days: 90, page: 1, limit: 25 });

    for (const input of [
      { days: "0" },
      { days: "91" },
      { days: "7.5" },
      { days: "" },
      { limit: "51" },
      { userId: validUserId },
    ]) {
      assert.equal(
        expiringPantryQuerySchema.safeParse(input).success,
        false,
        `Expected expiring query rejection for ${JSON.stringify(input)}`
      );
    }
  });
});
