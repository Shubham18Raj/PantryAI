const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET && Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32
    ? process.env.JWT_SECRET
    : crypto.randomBytes(48).toString("base64url");
process.env.JWT_ISSUER = process.env.JWT_ISSUER || "pantryai-api";
process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE || "pantryai-client";
process.env.FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
process.env.COOKIE_SECURE = "false";
process.env.TRUST_PROXY = "0";

const mongoose = require("mongoose");
const config = require("../../src/config/env");
const { connectDB } = require("../../src/config/db");
const User = require("../../src/models/User");
const Session = require("../../src/models/Session");
const SessionLock = require("../../src/models/SessionLock");
const Ingredient = require("../../src/models/Ingredient");
const PantryItem = require("../../src/models/PantryItem");
const Recipe = require("../../src/models/Recipe");
const { toUtcStartOfDay } = require("../../src/utils/pantryStatus");
const app = require("../../src/app");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysFromToday(delta) {
  const today = toUtcStartOfDay(new Date());
  return new Date(today.getTime() + delta * MS_PER_DAY);
}

async function startServer(expressApp) {
  const server = http.createServer(expressApp);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe("Recipe Substitution API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let butter;
  let oliveOil;
  let vegetableOil;
  let egg;
  let chia;
  let banana;
  let sauteRecipe;
  let scrambleRecipe;
  let unpublishedRecipe;

  async function apiCall(pathname, { method = "GET", token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  }

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    await connectDB();
    assert.equal(mongoose.connection.name, "pantryai_test");
    await Promise.all([
      User.syncIndexes(),
      Ingredient.syncIndexes(),
      PantryItem.syncIndexes(),
      Recipe.syncIndexes(),
    ]);

    server = await startServer(app);
    baseUrl = server.baseUrl;

    await Promise.all([
      PantryItem.deleteMany({}),
      Recipe.deleteMany({}),
      Ingredient.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);

    const regA = await apiCall("/api/v1/auth/register", {
      method: "POST",
      body: {
        name: "Alice Chef",
        email: "alice.recsub@example.com",
        password: "StrongPassword123!",
      },
    });
    userA = { id: regA.body.data.user.id, token: regA.body.data.accessToken };

    const regB = await apiCall("/api/v1/auth/register", {
      method: "POST",
      body: {
        name: "Bob Chef",
        email: "bob.recsub@example.com",
        password: "StrongPassword123!",
      },
    });
    userB = { id: regB.body.data.user.id, token: regB.body.data.accessToken };

    butter = await Ingredient.create({
      name: "Unsalted Butter",
      category: "dairy",
      aliases: ["butter"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["dairy"],
    });
    oliveOil = await Ingredient.create({
      name: "Olive Oil",
      category: "oil",
      aliases: ["extra virgin olive oil"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    vegetableOil = await Ingredient.create({
      name: "Vegetable Oil",
      category: "oil",
      aliases: ["neutral oil"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    egg = await Ingredient.create({
      name: "Egg",
      category: "protein",
      aliases: ["eggs"],
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      allergens: ["eggs"],
    });
    chia = await Ingredient.create({
      name: "Chia Seeds",
      category: "other",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    banana = await Ingredient.create({
      name: "Banana",
      category: "fruit",
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      allergens: [],
    });

    // User A stocks only olive oil (2 tbsp = 30 ml, fresh) — enough for 2 tbsp butter * 0.75 = 1.5 tbsp (22.5 ml)
    await PantryItem.create({
      userId: userA.id,
      ingredientId: oliveOil._id,
      quantity: 2,
      unit: "tbsp",
      expiryDate: daysFromToday(30),
      notes: "ALICE_PRIVATE_NOTE",
    });
    // User B stocks vegetable oil — must NEVER leak to User A
    await PantryItem.create({
      userId: userB.id,
      ingredientId: vegetableOil._id,
      quantity: 500,
      unit: "ml",
      expiryDate: daysFromToday(30),
      notes: "BOB_PRIVATE_NOTE",
    });

    sauteRecipe = await Recipe.create({
      slug: "garlic-butter-saute",
      name: "Garlic Butter Saute",
      description: "Simple sautéed dish using butter with null ingredientId.",
      category: "dinner",
      cuisine: "continental",
      difficulty: "easy",
      cookingTime: 15,
      servings: 2,
      dietaryTags: ["vegetarian"],
      allergens: ["dairy"],
      ingredients: [
        { ingredientId: null, name: "butter", quantity: 2, unit: "tbsp", notes: "for sautéing", required: true },
      ],
      instructions: ["Sauté gently in butter over medium heat."],
      isPublished: true,
    });
    scrambleRecipe = await Recipe.create({
      slug: "morning-scrambled-eggs",
      name: "Morning Scrambled Eggs",
      description: "Classic soft scrambled eggs recipe for context exclusion test.",
      category: "breakfast",
      cuisine: "continental",
      difficulty: "easy",
      cookingTime: 10,
      servings: 2,
      dietaryTags: ["eggetarian"],
      allergens: ["eggs"],
      ingredients: [
        { ingredientId: egg._id, name: "egg", quantity: 2, unit: "piece", required: true },
      ],
      instructions: ["Whisk eggs and scramble softly in a nonstick pan."],
      isPublished: true,
    });
    unpublishedRecipe = await Recipe.create({
      slug: "secret-draft-recipe",
      name: "Secret Draft Recipe",
      description: "Draft recipe that must remain inaccessible to substitution API.",
      category: "dinner",
      cuisine: "continental",
      difficulty: "easy",
      cookingTime: 15,
      servings: 2,
      dietaryTags: ["vegetarian"],
      allergens: ["dairy"],
      ingredients: [
        { ingredientId: butter._id, name: "butter", quantity: 1, unit: "tbsp", required: true },
      ],
      instructions: ["Melt butter gently."],
      isPublished: false,
    });
  });

  after(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
      Recipe.deleteMany({}),
      Ingredient.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    await mongoose.disconnect();
    if (server) {
      await server.close();
    }
  });

  it("resolves null ingredientId lines, respects recipe quantity/unit, isolates User A from User B, and performs zero DB writes", async () => {
    const countsBefore = await Promise.all([
      PantryItem.countDocuments({}),
      Recipe.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);

    const res = await apiCall(
      `/api/v1/recipes/${sauteRecipe._id}/substitutions?ingredient=butter`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const data = res.body.data;
    assert.equal(data.source.normalizedName, "unsalted butter");
    assert.equal(data.source.quantity, 2);
    assert.equal(data.source.unit, "tbsp");
    assert.equal(data.recipeContext.primaryContext, "sauteing");

    // Olive oil is fresh & sufficient for User A (ranked first); vegetable oil is User B's so User A sees unavailable!
    const olive = data.substitutes.find((s) => s.normalizedName === "olive oil");
    const veg = data.substitutes.find((s) => s.normalizedName === "vegetable oil");
    assert.ok(olive && veg);
    assert.equal(data.substitutes[0].normalizedName, "olive oil");
    assert.equal(olive.suggestedQuantity.quantity, 1.5);
    assert.equal(olive.suggestedQuantity.unit, "tbsp");
    assert.equal(olive.pantry.status, "available_sufficient");
    assert.equal(veg.pantry.status, "unavailable");

    const serialized = JSON.stringify(res.body);
    for (const forbidden of [
      "ALICE_PRIVATE_NOTE",
      "BOB_PRIVATE_NOTE",
      userA.id,
      userB.id,
      "alice.recsub@example.com",
      "bob.recsub@example.com",
    ]) {
      assert.equal(serialized.includes(forbidden), false);
    }

    const countsAfter = await Promise.all([
      PantryItem.countDocuments({}),
      Recipe.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
  });

  it("enforces authentication, strict validation, ingredient membership, unpublished rejection, and context exclusions", async () => {
    // Missing auth -> 401
    const unauth = await apiCall(
      `/api/v1/recipes/${sauteRecipe._id}/substitutions?ingredient=butter`
    );
    assert.equal(unauth.status, 401);

    // Invalid recipe ID -> 400
    const badId = await apiCall(
      `/api/v1/recipes/not-an-id/substitutions?ingredient=butter`,
      { token: userA.token }
    );
    assert.equal(badId.status, 400);
    assert.equal(badId.body.code, "INVALID_RESOURCE_ID");

    // Missing / unpublished recipe -> 404
    const draftRes = await apiCall(
      `/api/v1/recipes/${unpublishedRecipe._id}/substitutions?ingredient=butter`,
      { token: userA.token }
    );
    assert.equal(draftRes.status, 404);
    assert.equal(draftRes.body.code, "RECIPE_NOT_FOUND");

    // Missing ingredient param, quantity/unit override attempt, or userId param -> 400
    for (const qs of [
      "",
      "?ingredient=butter&quantity=99&unit=tbsp",
      `?ingredient=butter&userId=${userB.id}`,
      "?ingredient=butter&context=invalid",
    ]) {
      const badQ = await apiCall(
        `/api/v1/recipes/${sauteRecipe._id}/substitutions${qs}`,
        { token: userA.token }
      );
      assert.equal(badQ.status, 400, `Expected 400 for query "${qs}"`);
    }

    // Ingredient not in recipe -> 404 RECIPE_INGREDIENT_NOT_FOUND
    const notInRecipe = await apiCall(
      `/api/v1/recipes/${sauteRecipe._id}/substitutions?ingredient=egg`,
      { token: userA.token }
    );
    assert.equal(notInRecipe.status, 404);
    assert.equal(notInRecipe.body.code, "RECIPE_INGREDIENT_NOT_FOUND");

    // Context restriction: egg substitutes (chia, banana) excluded for scrambling!
    const scrambled = await apiCall(
      `/api/v1/recipes/${scrambleRecipe._id}/substitutions?ingredient=${egg._id}`,
      { token: userA.token }
    );
    assert.equal(scrambled.status, 200);
    assert.equal(scrambled.body.data.substitutes.length, 0);
    assert.equal(scrambled.body.data.excludedCountByReason.context, 2);
  });

  it("excludes substitutes conflicting with declared allergies", async () => {
    const peanutButter = await Ingredient.create({
      name: "Natural Peanut Butter",
      category: "condiment",
      aliases: ["peanut butter"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["peanuts"],
    });
    const tahini = await Ingredient.create({
      name: "Tahini",
      category: "condiment",
      aliases: ["sesame paste"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["sesame"],
    });
    const sauceRecipe = await Recipe.create({
      slug: "peanut-noodle-sauce",
      name: "Peanut Noodle Sauce",
      description: "Savory peanut sauce for allergy substitution exclusion test.",
      category: "dinner",
      cuisine: "asian",
      difficulty: "easy",
      cookingTime: 10,
      servings: 2,
      dietaryTags: ["vegan"],
      allergens: ["peanuts"],
      ingredients: [
        { ingredientId: peanutButter._id, name: "natural peanut butter", quantity: 2, unit: "tbsp", required: true },
      ],
      instructions: ["Whisk sauce ingredients together."],
      isPublished: true,
    });

    await User.updateOne(
      { _id: userA.id },
      { $set: { preferences: { allergies: ["sesame seed"] } } }
    );

    const res = await apiCall(
      `/api/v1/recipes/${sauceRecipe._id}/substitutions?ingredient=${peanutButter._id}&context=sauce`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.substitutes.length, 0);
    assert.equal(res.body.data.excludedCountByReason.allergy, 1);

    // Confirm tahini exists cleanly in catalog check
    assert.ok(tahini._id && chia._id && banana._id);
  });

  it("preserves backward compatibility for existing recipe list, detail, and availability endpoints", async () => {
    const listRes = await apiCall("/api/v1/recipes");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.success, true);
    assert.ok(Array.isArray(listRes.body.data));

    const detailRes = await apiCall(`/api/v1/recipes/${sauteRecipe._id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.slug, "garlic-butter-saute");

    const availUnauth = await apiCall(`/api/v1/recipes/${sauteRecipe._id}/availability`);
    assert.equal(availUnauth.status, 401);

    const availAuth = await apiCall(`/api/v1/recipes/${sauteRecipe._id}/availability`, {
      token: userA.token,
    });
    assert.equal(availAuth.status, 200);
    assert.equal(availAuth.body.data.recipe.slug, "garlic-butter-saute");
  });
});
