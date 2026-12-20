const { describe, it, before, after, beforeEach } = require("node:test");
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

function isoDaysFromToday(deltaDays) {
  const todayUtc = toUtcStartOfDay(new Date());
  return new Date(todayUtc.getTime() + deltaDays * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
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

async function apiRequest(baseUrl, pathname, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  return { status: response.status, body: data };
}

async function registerUser(baseUrl, name, email) {
  const res = await apiRequest(baseUrl, "/api/v1/auth/register", {
    method: "POST",
    body: { name, email, password: "StrongPassword123!" },
  });
  assert.equal(res.status, 201);
  return { id: res.body.data.user.id, token: res.body.data.accessToken };
}

function assertSanitizedItem(item) {
  assert.equal("_id" in item.recipe, false);
  assert.equal("__v" in item.recipe, false);
  assert.equal("createdBy" in item.recipe, false);
  assert.equal("isPublished" in item.recipe, false);
  assert.equal("userId" in item.recommendation, false);
  assert.equal(typeof item.recipe.id, "string");
  assert.match(item.recipe.id, /^[a-f0-9]{24}$/);
  assert.equal(typeof item.recommendation.score, "number");
  assert.ok(item.recommendation.scoreBreakdown);
}

describe("Recipe Recommendation API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let potato;
  let rice;
  let oil;
  let milk;
  let peanut;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    assert.match(
      config.mongodbTestUri,
      /\/pantryai_test(\?|$)/,
      "Refusing to run integration tests against a non-test database"
    );
    await connectDB();
    await Promise.all([
      User.syncIndexes(),
      Session.syncIndexes(),
      SessionLock.syncIndexes(),
      Ingredient.syncIndexes(),
      PantryItem.syncIndexes(),
      Recipe.syncIndexes(),
    ]);
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      Ingredient.deleteMany({}),
      PantryItem.deleteMany({}),
      Recipe.deleteMany({}),
    ]);

    server = await startServer(app);
    baseUrl = server.baseUrl;
    userA = await registerUser(baseUrl, "Rec A", "rec-a@example.com");
    userB = await registerUser(baseUrl, "Rec B", "rec-b@example.com");
  });

  beforeEach(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Recipe.deleteMany({}),
      User.updateOne(
        { _id: userA.id },
        {
          $set: {
            preferences: {
              diet: [],
              cuisines: [],
              allergies: [],
              excludedIngredients: [],
            },
          },
        }
      ),
    ]);

    [potato, rice, oil, milk, peanut] = await Ingredient.insertMany([
      {
        name: "Potato",
        normalizedName: "potato",
        category: "vegetable",
        aliases: ["aloo"],
        unitType: "count",
        canonicalUnit: "piece",
        defaultUnit: "piece",
        unitConversions: { small: 1, medium: 1, large: 1 },
        allergens: [],
      },
      {
        name: "Basmati Rice",
        normalizedName: "basmati rice",
        category: "grain",
        aliases: ["rice"],
        unitType: "mass",
        canonicalUnit: "g",
        defaultUnit: "g",
        unitConversions: {},
        allergens: [],
      },
      {
        name: "Olive Oil",
        normalizedName: "olive oil",
        category: "oil",
        aliases: [],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "tbsp",
        unitConversions: {},
        allergens: [],
      },
      {
        name: "Whole Milk",
        normalizedName: "whole milk",
        category: "dairy",
        aliases: ["milk"],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "cup",
        unitConversions: {},
        allergens: ["dairy"],
      },
      {
        name: "Peanut Butter",
        normalizedName: "peanut butter",
        category: "condiment",
        aliases: [],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "tbsp",
        unitConversions: {},
        allergens: ["peanuts"],
      },
    ]);
  });

  after(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Recipe.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    if (server) {
      await server.close();
    }
    await mongoose.disconnect().catch(() => {});
  });

  it("requires authentication and rejects malformed/unknown query parameters", async () => {
    const unauth = await apiRequest(baseUrl, "/api/v1/recipes/recommend");
    assert.equal(unauth.status, 401);

    for (const pathname of [
      "/api/v1/recipes/recommend?expiringSoonDays=0",
      "/api/v1/recipes/recommend?expiringSoonDays=91",
      "/api/v1/recipes/recommend?onlyCookable=yes",
      "/api/v1/recipes/recommend?usePreferences=nope",
      "/api/v1/recipes/recommend?unknown=1",
    ]) {
      const res = await apiRequest(baseUrl, pathname, { token: userA.token });
      assert.equal(res.status, 400, `Expected 400 for ${pathname}`);
      assert.equal(res.body.code, "VALIDATION_ERROR");
    }
  });

  it("ranks cookable and expiring recipes ahead of partial recipes and excludes zero-required or unpublished recipes", async () => {
    await Recipe.insertMany([
      {
        slug: "expiring-potato-fry",
        name: "Expiring Potato Fry",
        description: "Simple skillet potatoes cooked in olive oil.",
        category: "side",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 15,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free"],
        allergens: [],
        ingredients: [
          { ingredientId: potato._id, name: "potato", quantity: 2, unit: "piece", required: true },
          { ingredientId: oil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: true },
        ],
        instructions: ["Dice potatoes and fry gently in olive oil."],
        isPublished: true,
      },
      {
        slug: "plain-rice-bowl",
        name: "Plain Rice Bowl",
        description: "Simple steamed basmati rice with a drizzle of olive oil.",
        category: "lunch",
        cuisine: "international",
        difficulty: "easy",
        cookingTime: 20,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free"],
        allergens: [],
        ingredients: [
          { ingredientId: rice._id, name: "basmati rice", quantity: 200, unit: "g", required: true },
          { ingredientId: oil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: true },
        ],
        instructions: ["Cook rice and finish with olive oil."],
        isPublished: true,
      },
      {
        slug: "milky-rice-pudding",
        name: "Milky Rice Pudding",
        description: "Rice simmered with expired whole milk.",
        category: "dessert",
        cuisine: "indian",
        difficulty: "medium",
        cookingTime: 30,
        servings: 2,
        dietaryTags: ["vegetarian", "gluten-free"],
        allergens: ["dairy"],
        ingredients: [
          { ingredientId: rice._id, name: "basmati rice", quantity: 100, unit: "g", required: true },
          { ingredientId: milk._id, name: "whole milk", quantity: 1, unit: "cup", required: true },
        ],
        instructions: ["Simmer rice in milk until thick."],
        isPublished: true,
      },
      {
        slug: "optional-only-recipe",
        name: "Optional Only Recipe",
        description: "Recipe with no required ingredients that must be excluded.",
        category: "snack",
        cuisine: "international",
        difficulty: "easy",
        cookingTime: 5,
        servings: 1,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [
          { ingredientId: oil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: false },
        ],
        instructions: ["Optional drizzle only."],
        isPublished: true,
      },
      {
        slug: "unpublished-potato",
        name: "Unpublished Potato",
        description: "Draft recipe that must never appear in recommendations.",
        category: "side",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 5,
        servings: 1,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [
          { ingredientId: potato._id, name: "potato", quantity: 1, unit: "piece", required: true },
        ],
        instructions: ["Draft only."],
        isPublished: false,
      },
    ]);

    await PantryItem.insertMany([
      {
        userId: userA.id,
        ingredientId: potato._id,
        quantity: 3,
        unit: "piece",
        expiryDate: isoDaysFromToday(2), // expiring soon (+10)
      },
      {
        userId: userA.id,
        ingredientId: rice._id,
        quantity: 500,
        unit: "g",
        expiryDate: isoDaysFromToday(30), // fresh (no bonus)
      },
      {
        userId: userA.id,
        ingredientId: oil._id,
        quantity: 5,
        unit: "tbsp",
        expiryDate: null,
      },
      {
        userId: userA.id,
        ingredientId: milk._id,
        quantity: 2,
        unit: "cup",
        expiryDate: isoDaysFromToday(-1), // expired (-6 penalty, no bonus!)
      },
    ]);

    const res = await apiRequest(baseUrl, "/api/v1/recipes/recommend", {
      token: userA.token,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.meta.total, 3);
    assert.deepEqual(
      res.body.data.map((item) => item.recipe.slug),
      ["expiring-potato-fry", "plain-rice-bowl", "milky-rice-pudding"]
    );
    res.body.data.forEach(assertSanitizedItem);

    // Expiring cookable: 60 + 25 + 10 = 95
    assert.equal(res.body.data[0].recommendation.score, 95);
    assert.equal(res.body.data[0].recommendation.expiringIngredientsUsed.length, 1);

    // Fresh cookable: 60 + 25 = 85
    assert.equal(res.body.data[1].recommendation.score, 85);
    assert.equal(res.body.data[1].recommendation.expiringIngredientsUsed.length, 0);

    // Partial with expired milk: 50*0.6 - 6 = 24
    assert.equal(res.body.data[2].recommendation.score, 24);
    assert.equal(res.body.data[2].recommendation.scoreBreakdown.expiredPenalty, 6);
    assert.equal(res.body.data[2].recommendation.scoreBreakdown.expiryBonus, 0);

    // onlyCookable=true excludes milky-rice-pudding
    const cookableOnly = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?onlyCookable=true",
      { token: userA.token }
    );
    assert.equal(cookableOnly.status, 200);
    assert.equal(cookableOnly.body.meta.total, 2);
  });

  it("enforces saved allergies even with usePreferences=false, intersects diet, applies excludedIngredients and cuisine bonus", async () => {
    await User.updateOne(
      { _id: userA.id },
      {
        $set: {
          preferences: {
            diet: ["vegan"],
            cuisines: ["indian"],
            allergies: ["peanuts"],
            excludedIngredients: ["onion"],
          },
        },
      }
    );

    await Recipe.insertMany([
      {
        slug: "indian-vegan-rice",
        name: "Indian Vegan Rice",
        description: "Vegan rice with olive oil and no onion or peanuts.",
        category: "dinner",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 20,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free"],
        allergens: [],
        ingredients: [
          { ingredientId: rice._id, name: "basmati rice", quantity: 100, unit: "g", required: true },
        ],
        instructions: ["Steam rice until fluffy."],
        isPublished: true,
      },
      {
        slug: "italian-vegan-rice",
        name: "Italian Vegan Rice",
        description: "Simple Italian vegan rice with no onion or peanuts.",
        category: "dinner",
        cuisine: "italian",
        difficulty: "easy",
        cookingTime: 20,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [
          { ingredientId: rice._id, name: "basmati rice", quantity: 100, unit: "g", required: true },
        ],
        instructions: ["Cook rice gently."],
        isPublished: true,
      },
      {
        slug: "vegetarian-dairy-dish",
        name: "Vegetarian Dairy Dish",
        description: "Vegetarian milk dish that must be excluded by saved vegan diet.",
        category: "dinner",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 20,
        servings: 2,
        dietaryTags: ["vegetarian"],
        allergens: ["dairy"],
        ingredients: [
          { ingredientId: milk._id, name: "whole milk", quantity: 1, unit: "cup", required: true },
        ],
        instructions: ["Simmer milk."],
        isPublished: true,
      },
      {
        slug: "peanut-vegan-snack",
        name: "Peanut Vegan Snack",
        description: "Vegan dish containing peanuts that must ALWAYS be excluded.",
        category: "snack",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 5,
        servings: 1,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: ["peanuts"],
        ingredients: [
          { ingredientId: peanut._id, name: "peanut butter", quantity: 1, unit: "tbsp", required: true },
        ],
        instructions: ["Scoop peanut butter."],
        isPublished: true,
      },
      {
        slug: "onion-vegan-potato",
        name: "Onion Vegan Potato",
        description: "Vegan dish with excluded ingredient onion.",
        category: "side",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 15,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [
          { ingredientId: null, name: "onion", quantity: 1, unit: "piece", required: true },
        ],
        instructions: ["Saute onion."],
        isPublished: true,
      },
    ]);

    // Saved vegan intersected with query diet=vegetarian -> ONLY vegan (excludes vegetarian-dairy-dish)
    // Saved allergy peanuts -> excludes peanut-vegan-snack
    // Saved excludedIngredients onion -> excludes onion-vegan-potato
    // Saved cuisine indian -> +5 bonus so indian-vegan-rice outranks italian-vegan-rice
    const res = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?diet=vegetarian",
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.preferencesApplied, true);
    assert.deepEqual(res.body.meta.effectiveAllergens, ["peanuts"]);
    assert.deepEqual(
      res.body.data.map((i) => i.recipe.slug),
      ["indian-vegan-rice", "italian-vegan-rice"]
    );
    assert.equal(res.body.data[0].recommendation.scoreBreakdown.cuisinePreferenceBonus, 5);
    assert.equal(res.body.data[1].recommendation.scoreBreakdown.cuisinePreferenceBonus, 0);

    // usePreferences=false disables saved diet/excludedIngredients/cuisine, NEVER saved allergies!
    const noPrefs = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?usePreferences=false&excludeAllergens=dairy",
      { token: userA.token }
    );
    assert.equal(noPrefs.status, 200);
    assert.equal(noPrefs.body.meta.preferencesApplied, false);
    assert.deepEqual(noPrefs.body.meta.effectiveAllergens, ["peanuts", "dairy"]);
    const slugs = noPrefs.body.data.map((i) => i.recipe.slug).sort();
    assert.deepEqual(slugs, [
      "indian-vegan-rice",
      "italian-vegan-rice",
      "onion-vegan-potato",
    ]);
    assert.equal(
      noPrefs.body.data.every(
        (i) => i.recommendation.scoreBreakdown.cuisinePreferenceBonus === 0
      ),
      true
    );
  });

  it("handles empty catalog, empty pantry, filters, pagination, and cross-user isolation", async () => {
    // Empty catalog
    const emptyCatalog = await apiRequest(baseUrl, "/api/v1/recipes/recommend", {
      token: userA.token,
    });
    assert.equal(emptyCatalog.status, 200);
    assert.deepEqual(emptyCatalog.body.data, []);
    assert.deepEqual(emptyCatalog.body.meta, {
      page: 1,
      limit: 12,
      total: 0,
      totalPages: 0,
      expiringSoonDays: 7,
      preferencesApplied: true,
      effectiveAllergens: [],
    });

    await Recipe.insertMany([
      {
        slug: "alpha-quick",
        name: "Alpha Quick",
        description: "Quick potato dish for tie-breaking and filter tests.",
        category: "side",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 10,
        servings: 1,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [{ ingredientId: potato._id, name: "potato", quantity: 1, unit: "piece", required: true }],
        instructions: ["Cook quickly."],
        isPublished: true,
      },
      {
        slug: "beta-slow",
        name: "Beta Slow",
        description: "Slower rice dish for filter and pagination tests.",
        category: "dinner",
        cuisine: "italian",
        difficulty: "hard",
        cookingTime: 45,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [{ ingredientId: rice._id, name: "basmati rice", quantity: 100, unit: "g", required: true }],
        instructions: ["Cook slowly."],
        isPublished: true,
      },
    ]);

    // User A empty pantry still gets eligible recipes with 0% availability
    const emptyPantry = await apiRequest(baseUrl, "/api/v1/recipes/recommend", {
      token: userA.token,
    });
    assert.equal(emptyPantry.status, 200);
    assert.equal(emptyPantry.body.meta.total, 2);
    assert.equal(emptyPantry.body.data[0].recommendation.availabilityPercent, 0);
    assert.equal(emptyPantry.body.data[0].recipe.slug, "alpha-quick"); // shorter cookingTime wins tie

    // User B owns potatoes -> must affect ONLY User B, never User A
    await PantryItem.create({
      userId: userB.id,
      ingredientId: potato._id,
      quantity: 3,
      unit: "piece",
    });

    const userACheck = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?onlyCookable=true",
      { token: userA.token }
    );
    assert.equal(userACheck.status, 200);
    assert.deepEqual(userACheck.body.data, []);

    const userBCheck = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?onlyCookable=true",
      { token: userB.token }
    );
    assert.equal(userBCheck.status, 200);
    assert.deepEqual(
      userBCheck.body.data.map((i) => i.recipe.slug),
      ["alpha-quick"]
    );

    // Filter + pagination
    const filtered = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?maxCookingTime=20&difficulty=easy&cuisine=indian&category=side",
      { token: userA.token }
    );
    assert.equal(filtered.status, 200);
    assert.deepEqual(
      filtered.body.data.map((i) => i.recipe.slug),
      ["alpha-quick"]
    );

    const page2 = await apiRequest(
      baseUrl,
      "/api/v1/recipes/recommend?page=2&limit=1",
      { token: userA.token }
    );
    assert.equal(page2.status, 200);
    assert.equal(page2.body.meta.total, 2);
    assert.equal(page2.body.meta.totalPages, 2);
    assert.deepEqual(
      page2.body.data.map((i) => i.recipe.slug),
      ["beta-slow"]
    );
  });
});
