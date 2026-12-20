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
const MealPlan = require("../../src/models/MealPlan");
const {
  cleanupDeletingAccount,
} = require("../../src/services/accountCleanupService");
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

async function registerUser(baseUrl, name, email, password = "StrongPassword123!") {
  const res = await apiRequest(baseUrl, "/api/v1/auth/register", {
    method: "POST",
    body: { name, email, password },
  });
  assert.equal(res.status, 201);
  return {
    id: res.body.data.user.id,
    email,
    password,
    token: res.body.data.accessToken,
  };
}

describe("Meal Planning API & Account Cleanup Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let potato;
  let flour;
  let milk;
  let salt;
  let recipeA;
  let recipeB;
  let draftRecipe;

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
      MealPlan.syncIndexes(),
    ]);
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      Ingredient.deleteMany({}),
      PantryItem.deleteMany({}),
      Recipe.deleteMany({}),
      MealPlan.deleteMany({}),
    ]);

    server = await startServer(app);
    baseUrl = server.baseUrl;
    userA = await registerUser(baseUrl, "Plan A", "plan-a@example.com");
    userB = await registerUser(baseUrl, "Plan B", "plan-b@example.com");
  });

  beforeEach(async () => {
    await Promise.all([
      MealPlan.deleteMany({}),
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Recipe.deleteMany({}),
    ]);

    [potato, flour, milk, salt] = await Ingredient.insertMany([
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
        name: "All-Purpose Flour",
        normalizedName: "all-purpose flour",
        category: "grain",
        aliases: ["flour"],
        unitType: "mass",
        canonicalUnit: "g",
        defaultUnit: "g",
        unitConversions: {},
        allergens: ["gluten"],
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
        name: "Salt",
        normalizedName: "salt",
        category: "spice",
        aliases: [],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "tsp",
        unitConversions: {},
        allergens: [],
      },
    ]);

    [recipeA, recipeB, draftRecipe] = await Recipe.insertMany([
      {
        slug: "aloo-skillet",
        name: "Aloo Skillet",
        description: "Crispy pan-fried spiced potatoes.",
        category: "dinner",
        cuisine: "indian",
        difficulty: "easy",
        cookingTime: 20,
        servings: 2,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [
          { ingredientId: null, name: "aloo", quantity: 2, unit: "medium", required: true },
          { ingredientId: salt._id, name: "salt", quantity: 1, unit: "tsp", required: false },
        ],
        instructions: ["Fry diced potatoes until golden."],
        isPublished: true,
      },
      {
        slug: "potato-flatbread",
        name: "Potato Flatbread",
        description: "Warm flatbread folded with mashed potatoes and milk.",
        category: "lunch",
        cuisine: "indian",
        difficulty: "medium",
        cookingTime: 25,
        servings: 2,
        dietaryTags: ["vegetarian"],
        allergens: ["gluten", "dairy"],
        ingredients: [
          { ingredientId: null, name: "potato", quantity: 2, unit: "piece", required: true },
          { ingredientId: flour._id, name: "flour", quantity: 200, unit: "g", required: true },
          { ingredientId: milk._id, name: "milk", quantity: 1, unit: "cup", required: true },
        ],
        instructions: ["Combine potato, flour, and milk; cook flatbread."],
        isPublished: true,
      },
      {
        slug: "unpublished-draft",
        name: "Unpublished Draft",
        description: "Draft recipe not visible for meal scheduling.",
        category: "snack",
        cuisine: "international",
        difficulty: "easy",
        cookingTime: 10,
        servings: 1,
        dietaryTags: ["vegan", "vegetarian"],
        allergens: [],
        ingredients: [{ ingredientId: potato._id, name: "potato", quantity: 1, unit: "piece", required: true }],
        instructions: ["Draft only."],
        isPublished: false,
      },
    ]);
  });

  after(async () => {
    await Promise.all([
      MealPlan.deleteMany({}),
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

  it("rejects all nine endpoints when unauthenticated and rejects userId injection", async () => {
    const dummy = new mongoose.Types.ObjectId().toHexString();
    const checks = [
      { method: "POST", path: "/api/v1/meal-plans", body: { name: "X", startDate: "2026-12-01", endDate: "2026-12-07" } },
      { method: "GET", path: "/api/v1/meal-plans" },
      { method: "GET", path: `/api/v1/meal-plans/${dummy}` },
      { method: "PATCH", path: `/api/v1/meal-plans/${dummy}`, body: { name: "Y" } },
      { method: "DELETE", path: `/api/v1/meal-plans/${dummy}` },
      { method: "POST", path: `/api/v1/meal-plans/${dummy}/meals`, body: { date: "2026-12-01", mealType: "lunch", recipeId: dummy } },
      { method: "PATCH", path: `/api/v1/meal-plans/${dummy}/meals/${dummy}`, body: { status: "cooked" } },
      { method: "DELETE", path: `/api/v1/meal-plans/${dummy}/meals/${dummy}` },
      { method: "GET", path: `/api/v1/meal-plans/${dummy}/shopping-list` },
    ];

    for (const c of checks) {
      const res = await apiRequest(baseUrl, c.path, { method: c.method, body: c.body });
      assert.equal(res.status, 401, `Expected 401 for ${c.method} ${c.path}`);
    }

    const injectedCreate = await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: {
        userId: userB.id,
        name: "Bad",
        startDate: "2026-12-01",
        endDate: "2026-12-07",
      },
    });
    assert.equal(injectedCreate.status, 400);
    assert.equal(injectedCreate.body.code, "VALIDATION_ERROR");
  });

  it("supports full plan & meal CRUD, ownership isolation, pagination, activeOn, and graceful unavailable recipes", async () => {
    const createRes = await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: {
        name: "Week 1",
        startDate: "2026-12-01",
        endDate: "2026-12-07",
      },
    });
    assert.equal(createRes.status, 201);
    const planId = createRes.body.data.id;
    assert.equal("userId" in createRes.body.data, false);
    assert.equal("_id" in createRes.body.data, false);

    // Second plan for activeOn / pagination check
    await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: {
        name: "Week 2",
        startDate: "2026-12-10",
        endDate: "2026-12-16",
      },
    });

    const active = await apiRequest(
      baseUrl,
      "/api/v1/meal-plans?activeOn=2026-12-05",
      { token: userA.token }
    );
    assert.equal(active.status, 200);
    assert.equal(active.body.meta.total, 1);
    assert.equal(active.body.data[0].name, "Week 1");

    // Draft recipe cannot be scheduled
    const draftAdd = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-02", mealType: "dinner", recipeId: String(draftRecipe._id) },
    });
    assert.equal(draftAdd.status, 404);
    assert.equal(draftAdd.body.code, "RECIPE_NOT_FOUND");

    // Out-of-range meal date rejected
    const outOfRange = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-08", mealType: "dinner", recipeId: String(recipeA._id) },
    });
    assert.equal(outOfRange.status, 400);
    assert.equal(outOfRange.body.code, "MEAL_DATE_OUT_OF_RANGE");

    // Add meal omitting servings -> defaults to recipe.servings (2)
    const addedA = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-02", mealType: "dinner", recipeId: String(recipeA._id) },
    });
    assert.equal(addedA.status, 201);
    assert.equal(addedA.body.data.servings, 2);
    assert.equal(addedA.body.data.recipe.name, "Aloo Skillet");
    const mealAId = addedA.body.data.id;

    // Different recipe in same (date, mealType) slot is allowed
    const addedB = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-02", mealType: "dinner", recipeId: String(recipeB._id), servings: 4 },
    });
    assert.equal(addedB.status, 201);

    // Cross-user access returns 404
    for (const req of [
      { method: "GET", path: `/api/v1/meal-plans/${planId}` },
      { method: "PATCH", path: `/api/v1/meal-plans/${planId}`, body: { name: "Hijack" } },
      { method: "DELETE", path: `/api/v1/meal-plans/${planId}` },
      { method: "GET", path: `/api/v1/meal-plans/${planId}/shopping-list` },
      { method: "PATCH", path: `/api/v1/meal-plans/${planId}/meals/${mealAId}`, body: { status: "cooked" } },
      { method: "DELETE", path: `/api/v1/meal-plans/${planId}/meals/${mealAId}` },
    ]) {
      const res = await apiRequest(baseUrl, req.path, {
        method: req.method,
        token: userB.token,
        body: req.body,
      });
      assert.equal(res.status, 404, `Expected 404 for cross-user ${req.method} ${req.path}`);
    }

    // Shrinking dates over existing meal returns 409
    const shrink = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}`, {
      method: "PATCH",
      token: userA.token,
      body: { startDate: "2026-12-03" },
    });
    assert.equal(shrink.status, 409);
    assert.equal(shrink.body.code, "MEAL_PLAN_DATE_CONFLICT");

    // Unpublish recipeB -> plan GET returns recipe: null and reports meta.unavailableRecipes
    await Recipe.updateOne({ _id: recipeB._id }, { $set: { isPublished: false } });
    const details = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}`, {
      token: userA.token,
    });
    assert.equal(details.status, 200);
    assert.deepEqual(details.body.meta.unavailableRecipes, [String(recipeB._id)]);

    // Update & delete mealA, then delete plan
    const patchedMeal = await apiRequest(
      baseUrl,
      `/api/v1/meal-plans/${planId}/meals/${mealAId}`,
      {
        method: "PATCH",
        token: userA.token,
        body: { status: "cooked", servings: 3, notes: "Extra crisp" },
      }
    );
    assert.equal(patchedMeal.status, 200);
    assert.equal(patchedMeal.body.data.status, "cooked");
    assert.equal(patchedMeal.body.data.servings, 3);
    assert.equal(patchedMeal.body.data.notes, "Extra crisp");

    const delMeal = await apiRequest(
      baseUrl,
      `/api/v1/meal-plans/${planId}/meals/${mealAId}`,
      { method: "DELETE", token: userA.token }
    );
    assert.equal(delMeal.status, 200);

    const delPlan = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}`, {
      method: "DELETE",
      token: userA.token,
    });
    assert.equal(delPlan.status, 200);
  });

  it("enforces atomic concurrency for duplicate adds, duplicate moves, date shrink vs add, and 100-meal limit", async () => {
    const planRes = await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: { name: "Concurrency Plan", startDate: "2026-12-01", endDate: "2026-12-10" },
    });
    const planId = planRes.body.data.id;

    // 1. Concurrent duplicate add
    const addPayload = { date: "2026-12-01", mealType: "dinner", recipeId: String(recipeA._id) };
    const [dupAdd1, dupAdd2] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, { method: "POST", token: userA.token, body: addPayload }),
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, { method: "POST", token: userA.token, body: addPayload }),
    ]);
    assert.deepEqual([dupAdd1.status, dupAdd2.status].sort(), [201, 409]);

    // 2. Concurrent duplicate moves (move two meals of same recipe onto 2026-12-05 dinner)
    const meal1Id = dupAdd1.status === 201 ? dupAdd1.body.data.id : dupAdd2.body.data.id;
    const meal2 = await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-02", mealType: "dinner", recipeId: String(recipeA._id) },
    });
    const meal2Id = meal2.body.data.id;

    const [move1, move2] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals/${meal1Id}`, {
        method: "PATCH",
        token: userA.token,
        body: { date: "2026-12-05" },
      }),
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals/${meal2Id}`, {
        method: "PATCH",
        token: userA.token,
        body: { date: "2026-12-05" },
      }),
    ]);
    assert.deepEqual([move1.status, move2.status].sort(), [200, 409]);

    // 3. Concurrent date shrink to end 2026-12-06 and add meal on 2026-12-09 -> never orphaned
    const [shrinkRes, lateAddRes] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}`, {
        method: "PATCH",
        token: userA.token,
        body: { endDate: "2026-12-06" },
      }),
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
        method: "POST",
        token: userA.token,
        body: { date: "2026-12-09", mealType: "lunch", recipeId: String(recipeB._id) },
      }),
    ]);
    assert.equal(
      shrinkRes.status === 200 && lateAddRes.status === 201,
      false,
      "Date shrink and out-of-range meal add must not both succeed"
    );
    const afterRace = await MealPlan.findById(planId).lean();
    for (const m of afterRace.meals) {
      assert.ok(m.date.getTime() >= afterRace.startDate.getTime());
      assert.ok(m.date.getTime() <= afterRace.endDate.getTime());
    }

    // 4. Concurrent additions at 99 meals -> never exceed 100
    const seed99 = Array.from({ length: 99 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      date: new Date("2026-12-01T00:00:00.000Z"),
      mealType: "snack",
      recipeId: new mongoose.Types.ObjectId(),
      servings: 1,
      status: "planned",
      notes: null,
    }));
    await MealPlan.updateOne({ _id: planId }, { $set: { meals: seed99 } });

    const [cap1, cap2] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
        method: "POST",
        token: userA.token,
        body: { date: "2026-12-02", mealType: "lunch", recipeId: String(recipeA._id) },
      }),
      apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
        method: "POST",
        token: userA.token,
        body: { date: "2026-12-03", mealType: "lunch", recipeId: String(recipeB._id) },
      }),
    ]);
    assert.deepEqual([cap1.status, cap2.status].sort(), [201, 409]);
    const finalPlan = await MealPlan.findById(planId).lean();
    assert.equal(finalPlan.meals.length, 100);
  });

  it("generates dynamic shopping list from real records without mutating pantry stock", async () => {
    const planRes = await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: { name: "Shop Week", startDate: "2026-12-01", endDate: "2026-12-07" },
    });
    const planId = planRes.body.data.id;

    // recipeA (2x servings=4 -> 4 aloo + optional 2 tsp salt) + recipeB (1x servings=2 -> 2 potato, 200g flour, 1 cup milk)
    await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-01", mealType: "dinner", recipeId: String(recipeA._id), servings: 4 },
    });
    await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-02", mealType: "lunch", recipeId: String(recipeB._id), servings: 2 },
    });
    await apiRequest(baseUrl, `/api/v1/meal-plans/${planId}/meals`, {
      method: "POST",
      token: userA.token,
      body: { date: "2026-12-03", mealType: "snack", recipeId: String(recipeA._id), servings: 2 },
    });
    // Unpublish recipeA after scheduling? Wait - keep recipeA published and add a raw missing recipeId slot!
    const missingRecipeId = new mongoose.Types.ObjectId();
    await MealPlan.updateOne(
      { _id: planId },
      {
        $push: {
          meals: {
            _id: new mongoose.Types.ObjectId(),
            date: new Date("2026-12-04T00:00:00.000Z"),
            mealType: "dinner",
            recipeId: missingRecipeId,
            servings: 2,
            status: "planned",
            notes: null,
          },
        },
      }
    );

    await PantryItem.insertMany([
      { userId: userA.id, ingredientId: potato._id, quantity: 3, unit: "piece" },
      { userId: userA.id, ingredientId: flour._id, quantity: 500, unit: "g" },
      {
        userId: userA.id,
        ingredientId: milk._id,
        quantity: 2,
        unit: "cup",
        expiryDate: isoDaysFromToday(-1), // expired!
      },
    ]);

    const res = await apiRequest(
      baseUrl,
      `/api/v1/meal-plans/${planId}/shopping-list`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.summary.coveredCount, 1); // flour (500g >= 200g)
    assert.equal(res.body.meta.unavailableRecipes.length, 1);
    assert.equal(res.body.meta.unavailableRecipes[0].recipeId, String(missingRecipeId));

    const byName = new Map(res.body.data.items.map((i) => [i.normalizedName, i]));
    // Total potato: recipeA(4) + recipeB(2) + recipeA(2) = 8; pantry = 3 -> shortfall 5!
    assert.equal(byName.get("potato").status, "insufficient");
    assert.equal(byName.get("potato").requiredQuantity, 8);
    assert.equal(byName.get("potato").availableQuantity, 3);
    assert.equal(byName.get("potato").shortfallQuantity, 5);
    // Milk expired -> unavailable with expiredStock: true
    assert.equal(byName.get("whole milk").status, "unavailable");
    assert.equal(byName.get("whole milk").expiredStock, true);
    assert.equal(byName.has("salt"), false);

    // includeOptional=true surfaces salt
    const withOpt = await apiRequest(
      baseUrl,
      `/api/v1/meal-plans/${planId}/shopping-list?includeOptional=true`,
      { token: userA.token }
    );
    assert.equal(withOpt.status, 200);
    assert.ok(withOpt.body.data.items.some((i) => i.normalizedName === "salt"));

    // Pantry stock must remain completely unchanged
    const potatoAfter = await PantryItem.findOne({ userId: userA.id, ingredientId: potato._id }).lean();
    assert.equal(potatoAfter.quantity, 3);
  });

  it("removes only the deleted user's meal plans on account deletion and supports interrupted cleanup retry", async () => {
    const userC = await registerUser(baseUrl, "Plan C", "plan-c@example.com");
    const userD = await registerUser(baseUrl, "Plan D", "plan-d@example.com");

    await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userA.token,
      body: { name: "User A Plan", startDate: "2026-12-01", endDate: "2026-12-07" },
    });
    await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userC.token,
      body: { name: "User C Plan", startDate: "2026-12-01", endDate: "2026-12-07" },
    });
    await apiRequest(baseUrl, "/api/v1/meal-plans", {
      method: "POST",
      token: userD.token,
      body: { name: "User D Plan", startDate: "2026-12-01", endDate: "2026-12-07" },
    });

    const delC = await apiRequest(baseUrl, "/api/v1/auth/me", {
      method: "DELETE",
      token: userC.token,
      body: { password: userC.password },
    });
    assert.equal(delC.status, 200);
    assert.equal(await MealPlan.countDocuments({ userId: userC.id }), 0);
    assert.equal(await MealPlan.countDocuments({ userId: userA.id }), 1);
    assert.equal(await Recipe.countDocuments({}), 3);
    assert.equal(await Ingredient.countDocuments({}), 4);

    // Simulate interruption during MealPlan.deleteMany for User D, then retry cleanup
    const originalDeleteMany = MealPlan.deleteMany;
    const originalError = console.error;
    MealPlan.deleteMany = async () => {
      throw new Error("Simulated mealplan cleanup outage");
    };
    console.error = () => {};

    try {
      const delD = await apiRequest(baseUrl, "/api/v1/auth/me", {
        method: "DELETE",
        token: userD.token,
        body: { password: userD.password },
      });
      assert.equal(delD.status, 500);
    } finally {
      MealPlan.deleteMany = originalDeleteMany;
      console.error = originalError;
    }

    const stuckD = await User.findById(userD.id).lean();
    assert.equal(stuckD.accountStatus, "deleting");
    assert.equal(await MealPlan.countDocuments({ userId: userD.id }), 1);

    const retry = await cleanupDeletingAccount(userD.id);
    assert.equal(retry.status, "deleted");
    assert.equal(await MealPlan.countDocuments({ userId: userD.id }), 0);
    assert.equal(await User.findById(userD.id), null);
    assert.equal(await MealPlan.countDocuments({ userId: userA.id }), 1);
  });
});
