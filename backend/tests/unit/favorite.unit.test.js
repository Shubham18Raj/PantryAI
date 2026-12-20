const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const Favorite = require("../../src/models/Favorite");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

describe("Favorite model schema & validation", () => {
  it("accepts a valid Favorite document with correct collection, timestamps, and JSON transform", async () => {
    const userId = new mongoose.Types.ObjectId();
    const recipeId = new mongoose.Types.ObjectId();
    const doc = new Favorite({ userId, recipeId });

    const error = await validateDoc(doc);
    assert.equal(error, null);
    assert.equal(doc.collection.name, "favorites");
    assert.deepEqual(Favorite.schema.options.timestamps, {
      createdAt: true,
      updatedAt: false,
    });
    assert.equal(Favorite.schema.path("createdAt") !== undefined, true);
    assert.equal(Favorite.schema.path("updatedAt"), undefined);
    assert.equal(String(doc.userId), String(userId));
    assert.equal(String(doc.recipeId), String(recipeId));

    const json = doc.toJSON();
    assert.equal("__v" in json, false);
    assert.equal("updatedAt" in json, false);
  });

  it("configures ObjectId references and immutability on userId and recipeId", () => {
    const userIdPath = Favorite.schema.path("userId");
    const recipeIdPath = Favorite.schema.path("recipeId");

    assert.equal(userIdPath.instance, "ObjectId");
    assert.equal(userIdPath.options.ref, "User");
    assert.equal(userIdPath.options.immutable, true);
    assert.equal(userIdPath.isRequired, true);

    assert.equal(recipeIdPath.instance, "ObjectId");
    assert.equal(recipeIdPath.options.ref, "Recipe");
    assert.equal(recipeIdPath.options.immutable, true);
    assert.equal(recipeIdPath.isRequired, true);
  });

  it("requires userId and recipeId and rejects invalid ObjectId values", async () => {
    const empty = new Favorite({});
    const emptyError = await validateDoc(empty);
    assert.ok(emptyError);
    assert.ok(emptyError.errors.userId);
    assert.ok(emptyError.errors.recipeId);

    const invalid = new Favorite({
      userId: "not-an-object-id",
      recipeId: "also-invalid",
    });
    const invalidError = await validateDoc(invalid);
    assert.ok(invalidError);
    assert.ok(invalidError.errors.userId);
    assert.ok(invalidError.errors.recipeId);
  });

  it("defines the exact approved Favorite indexes", () => {
    const indexes = Favorite.schema.indexes();
    assert.equal(indexes.length, 3);

    const byName = new Map(
      indexes.map(([keys, options]) => [options.name, { keys, options }])
    );

    assert.deepEqual(byName.get("favorite_user_recipe_unique"), {
      keys: { userId: 1, recipeId: 1 },
      options: { unique: true, name: "favorite_user_recipe_unique" },
    });

    assert.deepEqual(byName.get("favorite_user_created_idx"), {
      keys: { userId: 1, createdAt: -1, _id: -1 },
      options: { name: "favorite_user_created_idx" },
    });

    assert.deepEqual(byName.get("favorite_recipe_ref_idx"), {
      keys: { recipeId: 1 },
      options: { name: "favorite_recipe_ref_idx" },
    });
  });
});
