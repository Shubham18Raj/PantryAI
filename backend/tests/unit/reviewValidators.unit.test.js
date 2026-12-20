const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  REVIEW_SORT_OPTIONS,
  reviewRecipeIdParamSchema,
  reviewIdParamSchema,
  listReviewsQuerySchema,
  createReviewBodySchema,
  updateReviewBodySchema,
} = require("../../src/validators/reviewValidators");

const VALID_ID = "65f1a2b3c4d5e6f7a8b9c0d1";

describe("reviewValidators", () => {
  it("exports approved sort options", () => {
    assert.deepEqual(REVIEW_SORT_OPTIONS, [
      "newest",
      "oldest",
      "highest",
      "lowest",
    ]);
  });

  it("validates recipeId and review id params strictly", () => {
    assert.deepEqual(reviewRecipeIdParamSchema.parse({ recipeId: VALID_ID }), {
      recipeId: VALID_ID,
    });
    assert.deepEqual(reviewIdParamSchema.parse({ id: VALID_ID }), {
      id: VALID_ID,
    });

    for (const badId of [
      "",
      "short",
      "65f1a2b3c4d5e6f7a8b9c0d",
      "65f1a2b3c4d5e6f7a8b9c0d1f",
      "65f1a2b3c4d5e6f7a8b9c0dg",
    ]) {
      assert.equal(
        reviewRecipeIdParamSchema.safeParse({ recipeId: badId }).success,
        false
      );
      assert.equal(reviewIdParamSchema.safeParse({ id: badId }).success, false);
    }

    assert.equal(
      reviewRecipeIdParamSchema.safeParse({ recipeId: VALID_ID, extra: "x" })
        .success,
      false
    );
    assert.equal(
      reviewIdParamSchema.safeParse({ id: VALID_ID, userId: VALID_ID }).success,
      false
    );
  });

  it("validates listing query defaults, boundaries, all sort values, and rejects invalid/unknown params", () => {
    assert.deepEqual(listReviewsQuerySchema.parse({}), {
      page: 1,
      limit: 12,
      sort: "newest",
    });

    for (const sort of REVIEW_SORT_OPTIONS) {
      assert.deepEqual(
        listReviewsQuerySchema.parse({ page: "1", limit: "50", sort }),
        { page: 1, limit: 50, sort }
      );
    }

    assert.deepEqual(listReviewsQuerySchema.parse({ page: "1000", limit: "1" }), {
      page: 1000,
      limit: 1,
      sort: "newest",
    });

    for (const badQuery of [
      { page: "0" },
      { page: "-1" },
      { page: "1.5" },
      { page: "abc" },
      { page: "1001" },
      { limit: "0" },
      { limit: "51" },
      { limit: "2.2" },
      { sort: "popular" },
      { sort: "HIGHEST" },
      { userId: VALID_ID },
      { unknown: "true" },
    ]) {
      assert.equal(
        listReviewsQuerySchema.safeParse(badQuery).success,
        false,
        `Expected failure for ${JSON.stringify(badQuery)}`
      );
    }
  });

  it("validates createReviewBodySchema rating boundaries, comment normalization, and strict fields", () => {
    assert.deepEqual(createReviewBodySchema.parse({ rating: 1 }), {
      rating: 1,
      comment: null,
    });
    assert.deepEqual(
      createReviewBodySchema.parse({ rating: 5, comment: "  Loved it!  " }),
      { rating: 5, comment: "Loved it!" }
    );
    assert.deepEqual(createReviewBodySchema.parse({ rating: 3, comment: null }), {
      rating: 3,
      comment: null,
    });

    for (const blank of ["", "   ", "\t\n"]) {
      assert.deepEqual(
        createReviewBodySchema.parse({ rating: 4, comment: blank }),
        { rating: 4, comment: null }
      );
    }

    const maxComment = `  ${"a".repeat(1000)}  `;
    assert.equal(
      createReviewBodySchema.parse({ rating: 5, comment: maxComment }).comment
        .length,
      1000
    );

    assert.equal(
      createReviewBodySchema.safeParse({ rating: 5, comment: "a".repeat(1001) })
        .success,
      false
    );

    for (const badRating of [0, 6, -2, 3.5, "5", "abc", true, null, undefined]) {
      assert.equal(
        createReviewBodySchema.safeParse({ rating: badRating }).success,
        false,
        `Expected rating failure for ${JSON.stringify(badRating)}`
      );
    }

    for (const extraField of [
      { userId: VALID_ID },
      { recipeId: VALID_ID },
      { createdAt: new Date().toISOString() },
      { updatedAt: new Date().toISOString() },
      { extra: "nope" },
    ]) {
      assert.equal(
        createReviewBodySchema.safeParse({ rating: 4, ...extraField }).success,
        false,
        `Expected strict-object failure for ${JSON.stringify(extraField)}`
      );
    }
  });

  it("validates updateReviewBodySchema PATCH semantics and rejects empty or unauthorized fields", () => {
    assert.deepEqual(updateReviewBodySchema.parse({ rating: 4 }), { rating: 4 });
    assert.deepEqual(
      updateReviewBodySchema.parse({ comment: "  Updated note  " }),
      { comment: "Updated note" }
    );
    assert.deepEqual(updateReviewBodySchema.parse({ comment: "   " }), {
      comment: null,
    });
    assert.deepEqual(updateReviewBodySchema.parse({ comment: null }), {
      comment: null,
    });
    assert.deepEqual(
      updateReviewBodySchema.parse({ rating: 2, comment: "Too salty" }),
      { rating: 2, comment: "Too salty" }
    );

    assert.equal(updateReviewBodySchema.safeParse({}).success, false);
    assert.equal(updateReviewBodySchema.safeParse({ rating: 0 }).success, false);
    assert.equal(updateReviewBodySchema.safeParse({ rating: 6 }).success, false);
    assert.equal(
      updateReviewBodySchema.safeParse({ rating: 4.5 }).success,
      false
    );
    assert.equal(
      updateReviewBodySchema.safeParse({ rating: "4" }).success,
      false
    );
    assert.equal(
      updateReviewBodySchema.safeParse({ comment: "a".repeat(1001) }).success,
      false
    );

    for (const badBody of [
      { userId: VALID_ID, rating: 4 },
      { recipeId: VALID_ID, rating: 4 },
      { createdAt: "2026-01-01T00:00:00.000Z", rating: 4 },
      { updatedAt: "2026-01-01T00:00:00.000Z", rating: 4 },
      { unknown: true },
    ]) {
      assert.equal(
        updateReviewBodySchema.safeParse(badBody).success,
        false,
        `Expected strict-object failure for ${JSON.stringify(badBody)}`
      );
    }
  });
});
