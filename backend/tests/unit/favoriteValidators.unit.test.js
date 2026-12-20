const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  FAVORITE_SORT_OPTIONS,
  favoriteRecipeIdParamSchema,
  listFavoritesQuerySchema,
} = require("../../src/validators/favoriteValidators");

const VALID_ID = "65f1a2b3c4d5e6f7a8b9c0d1";

describe("favoriteValidators", () => {
  it("exports approved sort options", () => {
    assert.deepEqual(FAVORITE_SORT_OPTIONS, ["newest", "oldest"]);
  });

  it("validates recipeId param strictly", () => {
    assert.deepEqual(
      favoriteRecipeIdParamSchema.parse({ recipeId: VALID_ID }),
      { recipeId: VALID_ID }
    );
    assert.deepEqual(
      favoriteRecipeIdParamSchema.parse({ recipeId: `  ${VALID_ID.toUpperCase()}  ` }),
      { recipeId: VALID_ID.toUpperCase() }
    );

    for (const badId of [
      "",
      "123",
      "65f1a2b3c4d5e6f7a8b9c0d",
      "65f1a2b3c4d5e6f7a8b9c0d12",
      "65f1a2b3c4d5e6f7a8b9c0dz",
      null,
      123,
    ]) {
      const result = favoriteRecipeIdParamSchema.safeParse({ recipeId: badId });
      assert.equal(result.success, false, `Expected failure for ${String(badId)}`);
    }

    const unknown = favoriteRecipeIdParamSchema.safeParse({
      recipeId: VALID_ID,
      userId: VALID_ID,
    });
    assert.equal(unknown.success, false);
  });

  it("applies pagination and sort defaults", () => {
    assert.deepEqual(listFavoritesQuerySchema.parse({}), {
      page: 1,
      limit: 12,
      sort: "newest",
    });
  });

  it("accepts valid pagination boundaries and sort options", () => {
    assert.deepEqual(
      listFavoritesQuerySchema.parse({ page: "1", limit: "1", sort: "newest" }),
      { page: 1, limit: 1, sort: "newest" }
    );
    assert.deepEqual(
      listFavoritesQuerySchema.parse({
        page: "1000",
        limit: "50",
        sort: "oldest",
      }),
      { page: 1000, limit: 50, sort: "oldest" }
    );
  });

  it("rejects invalid pagination, sort values, and unknown query fields", () => {
    for (const badPage of ["0", "-1", "1.5", "abc", "1001", "", "1e2"]) {
      assert.equal(
        listFavoritesQuerySchema.safeParse({ page: badPage }).success,
        false,
        `Expected page failure for ${badPage}`
      );
    }

    for (const badLimit of ["0", "-5", "12.5", "many", "51", ""]) {
      assert.equal(
        listFavoritesQuerySchema.safeParse({ limit: badLimit }).success,
        false,
        `Expected limit failure for ${badLimit}`
      );
    }

    for (const badSort of ["highest", "name", "NEWEST", ""]) {
      assert.equal(
        listFavoritesQuerySchema.safeParse({ sort: badSort }).success,
        false,
        `Expected sort failure for ${badSort}`
      );
    }

    assert.equal(
      listFavoritesQuerySchema.safeParse({ userId: VALID_ID }).success,
      false
    );
    assert.equal(
      listFavoritesQuerySchema.safeParse({ extra: "1" }).success,
      false
    );
  });
});
