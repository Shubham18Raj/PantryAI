const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const PantryItem = require("../../src/models/PantryItem");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

const buildValidItem = (overrides = {}) => ({
  userId: new mongoose.Types.ObjectId(),
  ingredientId: new mongoose.Types.ObjectId(),
  quantity: 1.5,
  unit: "kg",
  expiryDate: "2027-01-10",
  lowStockThreshold: 0.5,
  notes: "Bottom shelf",
  ...overrides,
});

describe("PantryItem model schema & validation", () => {
  it("accepts a valid PantryItem document and applies defaults/timestamps", async () => {
    const doc = new PantryItem(
      buildValidItem({
        unit: "  KG  ",
        notes: "  Crisper drawer  ",
      })
    );
    const error = await validateDoc(doc);
    assert.equal(error, null);
    assert.equal(doc.collection.name, "pantryitems");
    assert.equal(PantryItem.schema.options.timestamps, true);
    assert.equal(doc.unit, "kg");
    assert.equal(doc.notes, "Crisper drawer");
    assert.equal(doc.expiryDate.toISOString(), "2027-01-10T00:00:00.000Z");

    const json = doc.toJSON();
    assert.equal("__v" in json, false);

    const minimal = new PantryItem({
      userId: new mongoose.Types.ObjectId(),
      ingredientId: new mongoose.Types.ObjectId(),
      quantity: 2,
      unit: "piece",
    });
    assert.equal(await validateDoc(minimal), null);
    assert.equal(minimal.expiryDate, null);
    assert.equal(minimal.lowStockThreshold, null);
    assert.equal(minimal.notes, null);
  });

  it("configures User and Ingredient refs and marks userId and ingredientId immutable", () => {
    const userPath = PantryItem.schema.path("userId");
    const ingredientPath = PantryItem.schema.path("ingredientId");

    assert.equal(userPath.options.ref, "User");
    assert.equal(userPath.options.immutable, true);
    assert.equal(ingredientPath.options.ref, "Ingredient");
    assert.equal(ingredientPath.options.immutable, true);

    const originalUserId = new mongoose.Types.ObjectId();
    const originalIngredientId = new mongoose.Types.ObjectId();
    const doc = new PantryItem(
      buildValidItem({
        userId: originalUserId,
        ingredientId: originalIngredientId,
      })
    );
    doc.$isNew = false;
    doc.userId = new mongoose.Types.ObjectId();
    doc.ingredientId = new mongoose.Types.ObjectId();
    assert.equal(String(doc.userId), String(originalUserId));
    assert.equal(String(doc.ingredientId), String(originalIngredientId));
  });

  it("requires userId, ingredientId, quantity, and unit", async () => {
    const doc = new PantryItem({});
    const error = await validateDoc(doc);
    assert.ok(error);
    for (const field of ["userId", "ingredientId", "quantity", "unit"]) {
      assert.ok(error.errors[field], `Expected required error for ${field}`);
    }
  });

  it("enforces quantity strictly > 0, finite, and <= 1,000,000", async () => {
    for (const badQty of [0, -1, 1_000_000.01, Number.POSITIVE_INFINITY, Number.NaN]) {
      const doc = new PantryItem(buildValidItem({ quantity: badQty }));
      const error = await validateDoc(doc);
      assert.ok(error?.errors.quantity, `Expected quantity error for ${badQty}`);
    }

    const minValid = new PantryItem(buildValidItem({ quantity: 0.001 }));
    assert.equal(await validateDoc(minValid), null);

    const maxValid = new PantryItem(buildValidItem({ quantity: 1_000_000 }));
    assert.equal(await validateDoc(maxValid), null);
  });

  it("validates unit length and lowStockThreshold / notes bounds", async () => {
    const emptyUnit = new PantryItem(buildValidItem({ unit: "   " }));
    assert.ok((await validateDoc(emptyUnit))?.errors.unit);

    const longUnit = new PantryItem(buildValidItem({ unit: "a".repeat(31) }));
    assert.ok((await validateDoc(longUnit))?.errors.unit);

    const negativeThreshold = new PantryItem(
      buildValidItem({ lowStockThreshold: -0.1 })
    );
    assert.ok((await validateDoc(negativeThreshold))?.errors.lowStockThreshold);

    const infiniteThreshold = new PantryItem(
      buildValidItem({ lowStockThreshold: Number.POSITIVE_INFINITY })
    );
    assert.ok((await validateDoc(infiniteThreshold))?.errors.lowStockThreshold);

    const nanThreshold = new PantryItem(
      buildValidItem({ lowStockThreshold: Number.NaN })
    );
    assert.ok((await validateDoc(nanThreshold))?.errors.lowStockThreshold);

    const zeroThreshold = new PantryItem(
      buildValidItem({ lowStockThreshold: 0 })
    );
    assert.equal(await validateDoc(zeroThreshold), null);

    const longNotes = new PantryItem(buildValidItem({ notes: "a".repeat(201) }));
    assert.ok((await validateDoc(longNotes))?.errors.notes);
  });

  it("normalizes expiryDate to UTC calendar midnight, allows past dates, and rejects invalid dates", async () => {
    const fromIso = new PantryItem(
      buildValidItem({ expiryDate: "2027-03-15T23:45:12.999Z" })
    );
    assert.equal(await validateDoc(fromIso), null);
    assert.equal(fromIso.expiryDate.toISOString(), "2027-03-15T00:00:00.000Z");

    const fromDate = new PantryItem(
      buildValidItem({ expiryDate: new Date("2026-08-04T18:30:00.000Z") })
    );
    assert.equal(await validateDoc(fromDate), null);
    assert.equal(fromDate.expiryDate.toISOString(), "2026-08-04T00:00:00.000Z");

    const pastAllowed = new PantryItem(
      buildValidItem({ expiryDate: "2020-01-01" })
    );
    assert.equal(await validateDoc(pastAllowed), null);
    assert.equal(pastAllowed.expiryDate.toISOString(), "2020-01-01T00:00:00.000Z");

    const offsetTimestamp = new PantryItem(
      buildValidItem({ expiryDate: "2026-12-20T00:30:00+05:30" })
    );
    assert.equal(await validateDoc(offsetTimestamp), null);
    assert.equal(
      offsetTimestamp.expiryDate.toISOString(),
      "2026-12-19T00:00:00.000Z"
    );

    for (const badDate of [
      "2026-02-31",
      "2026-02-31T00:00:00.000Z",
      "2026-04-31T12:00:00Z",
      "not-a-date",
      "   ",
      1766188800000,
      true,
      { date: "2026-12-20" },
      ["2026-12-20"],
    ]) {
      const doc = new PantryItem(buildValidItem({ expiryDate: badDate }));
      const error = await validateDoc(doc);
      assert.ok(
        error?.errors.expiryDate,
        `Expected expiryDate error for ${JSON.stringify(badDate)}`
      );
    }
  });

  it("defines exactly the 4 approved focused indexes", () => {
    const indexes = PantryItem.schema.indexes();
    assert.equal(indexes.length, 4);

    const byName = new Map(indexes.map(([spec, opts]) => [opts.name, { spec, opts }]));

    assert.deepEqual(byName.get("pantry_user_ingredient_unique")?.spec, {
      userId: 1,
      ingredientId: 1,
    });
    assert.equal(byName.get("pantry_user_ingredient_unique")?.opts.unique, true);

    assert.deepEqual(byName.get("pantry_user_expiry_idx")?.spec, {
      userId: 1,
      expiryDate: 1,
    });
    assert.deepEqual(
      byName.get("pantry_user_expiry_idx")?.opts.partialFilterExpression,
      { expiryDate: { $type: "date" } }
    );

    assert.deepEqual(byName.get("pantry_ingredient_ref_idx")?.spec, {
      ingredientId: 1,
    });

    assert.deepEqual(byName.get("pantry_user_updated_idx")?.spec, {
      userId: 1,
      updatedAt: -1,
      _id: -1,
    });
  });
});
