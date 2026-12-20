const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  INGREDIENT_SORT_OPTIONS,
  listIngredientsQuerySchema,
  searchIngredientsQuerySchema,
  ingredientIdParamSchema,
} = require("../../src/validators/ingredientValidators");

describe("Ingredient Zod validators", () => {
  it("applies default pagination and sort for empty list queries", () => {
    const parsed = listIngredientsQuerySchema.safeParse({});
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, {
      page: 1,
      limit: 12,
      sort: "name",
    });
    assert.deepEqual([...INGREDIENT_SORT_OPTIONS], ["name", "newest"]);
  });

  it("parses and normalizes valid list query parameters and boundaries", () => {
    const parsed = listIngredientsQuerySchema.safeParse({
      category: "  VEGETABLE ",
      page: "1000",
      limit: "50",
      sort: "newest",
    });
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, {
      category: "vegetable",
      page: 1000,
      limit: 50,
      sort: "newest",
    });
  });

  it("rejects invalid category, sort, pagination values, and unknown query keys", () => {
    for (const input of [
      { category: "bakery" },
      { sort: "oldest" },
      { sort: "NAME" },
      { page: "0" },
      { page: "1001" },
      { page: "-1" },
      { page: "1.5" },
      { page: "1abc" },
      { page: ["1", "2"] },
      { limit: "0" },
      { limit: "51" },
      { limit: "" },
      { unknownKey: "value" },
    ]) {
      const result = listIngredientsQuerySchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("validates search query q trimming, bounds, and optional filters", () => {
    const valid = searchIngredientsQuerySchema.safeParse({
      q: "  green peas  ",
      category: "LEGUME",
      page: "2",
      limit: "10",
    });
    assert.equal(valid.success, true);
    assert.deepEqual(valid.data, {
      q: "green peas",
      category: "legume",
      page: 2,
      limit: 10,
      sort: "name",
    });

    const maxQ = searchIngredientsQuerySchema.safeParse({ q: "a".repeat(80) });
    assert.equal(maxQ.success, true);

    for (const input of [
      {},
      { q: "" },
      { q: "   " },
      { q: "a".repeat(81) },
      { q: ["onion", "garlic"] },
      { q: "onion", extra: "1" },
    ]) {
      const result = searchIngredientsQuerySchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected search rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("validates ingredient ID route params as strict 24-hex ObjectIds", () => {
    const validId = new mongoose.Types.ObjectId().toHexString();
    const ok = ingredientIdParamSchema.safeParse({ id: `  ${validId}  ` });
    assert.equal(ok.success, true);
    assert.equal(ok.data.id, validId);

    for (const input of [
      {},
      { id: "" },
      { id: "not-an-id" },
      { id: "123456789012" },
      { id: `${validId}0` },
      { id: validId, extra: "nope" },
    ]) {
      const result = ingredientIdParamSchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected ID rejection for ${JSON.stringify(input)}`
      );
    }
  });
});
