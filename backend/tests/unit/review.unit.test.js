const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Review = require("../../src/models/Review");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

const buildValidReview = (overrides = {}) => ({
  userId: new mongoose.Types.ObjectId(),
  recipeId: new mongoose.Types.ObjectId(),
  rating: 5,
  comment: "Great recipe!",
  ...overrides,
});

describe("Review model schema & validation", () => {
  it("accepts a valid Review document with collection, timestamps, defaults, and JSON transform", async () => {
    const doc = new Review(buildValidReview());

    const error = await validateDoc(doc);
    assert.equal(error, null);
    assert.equal(doc.collection.name, "reviews");
    assert.equal(Review.schema.options.timestamps, true);
    assert.ok(Review.schema.path("createdAt"));
    assert.ok(Review.schema.path("updatedAt"));
    assert.equal(doc.rating, 5);
    assert.equal(doc.comment, "Great recipe!");

    const json = doc.toJSON();
    assert.equal("__v" in json, false);

    const minimal = new Review({
      userId: new mongoose.Types.ObjectId(),
      recipeId: new mongoose.Types.ObjectId(),
      rating: 1,
    });
    assert.equal(await validateDoc(minimal), null);
    assert.equal(minimal.comment, null);
  });

  it("configures ObjectId references and immutability on userId and recipeId", () => {
    const userIdPath = Review.schema.path("userId");
    const recipeIdPath = Review.schema.path("recipeId");

    assert.equal(userIdPath.instance, "ObjectId");
    assert.equal(userIdPath.options.ref, "User");
    assert.equal(userIdPath.options.immutable, true);
    assert.equal(userIdPath.isRequired, true);

    assert.equal(recipeIdPath.instance, "ObjectId");
    assert.equal(recipeIdPath.options.ref, "Recipe");
    assert.equal(recipeIdPath.options.immutable, true);
    assert.equal(recipeIdPath.isRequired, true);
  });

  it("requires userId, recipeId, and rating, and rejects invalid ObjectId values", async () => {
    const empty = new Review({});
    const emptyError = await validateDoc(empty);
    assert.ok(emptyError);
    assert.ok(emptyError.errors.userId);
    assert.ok(emptyError.errors.recipeId);
    assert.ok(emptyError.errors.rating);

    const invalidIds = new Review(
      buildValidReview({
        userId: "bad-user-id",
        recipeId: "bad-recipe-id",
      })
    );
    const idError = await validateDoc(invalidIds);
    assert.ok(idError);
    assert.ok(idError.errors.userId);
    assert.ok(idError.errors.recipeId);
  });

  it("accepts integer ratings 1 through 5 and rejects 0, 6, 3.5, NaN, Infinity, and strings", async () => {
    for (const validRating of [1, 2, 3, 4, 5]) {
      const doc = new Review(buildValidReview({ rating: validRating }));
      assert.equal(
        await validateDoc(doc),
        null,
        `Expected rating ${validRating} to be valid`
      );
    }

    for (const invalidRating of [
      0,
      6,
      -1,
      3.5,
      NaN,
      Infinity,
      "5",
      "great",
      true,
      null,
      {},
    ]) {
      const doc = new Review(buildValidReview({ rating: invalidRating }));
      const error = await validateDoc(doc);
      assert.ok(
        error?.errors?.rating,
        `Expected rating error for ${JSON.stringify(invalidRating)}`
      );
    }
  });

  it("trims comments, normalizes empty/whitespace/null to null, and enforces 1000-char limit", async () => {
    const trimmed = new Review(
      buildValidReview({ comment: "  Flavorful and quick.  " })
    );
    assert.equal(await validateDoc(trimmed), null);
    assert.equal(trimmed.comment, "Flavorful and quick.");

    for (const blank of ["", "   ", "\t\n  ", null, undefined]) {
      const doc = new Review(buildValidReview({ comment: blank }));
      assert.equal(await validateDoc(doc), null);
      assert.equal(doc.comment, null);
    }

    const maxValid = new Review(
      buildValidReview({ comment: `  ${"a".repeat(1000)}  ` })
    );
    assert.equal(await validateDoc(maxValid), null);
    assert.equal(maxValid.comment.length, 1000);

    const tooLong = new Review(buildValidReview({ comment: "a".repeat(1001) }));
    const error = await validateDoc(tooLong);
    assert.ok(error?.errors?.comment);
  });

  it("defines the exact approved Review indexes", () => {
    const indexes = Review.schema.indexes();
    assert.equal(indexes.length, 4);

    const byName = new Map(
      indexes.map(([keys, options]) => [options.name, { keys, options }])
    );

    assert.deepEqual(byName.get("review_user_recipe_unique"), {
      keys: { userId: 1, recipeId: 1 },
      options: { unique: true, name: "review_user_recipe_unique" },
    });

    assert.deepEqual(byName.get("review_recipe_created_idx"), {
      keys: { recipeId: 1, createdAt: -1, _id: -1 },
      options: { name: "review_recipe_created_idx" },
    });

    assert.deepEqual(byName.get("review_recipe_rating_idx"), {
      keys: { recipeId: 1, rating: -1, createdAt: -1, _id: -1 },
      options: { name: "review_recipe_rating_idx" },
    });

    assert.deepEqual(byName.get("review_user_created_idx"), {
      keys: { userId: 1, createdAt: -1, _id: -1 },
      options: { name: "review_user_created_idx" },
    });
  });
});
