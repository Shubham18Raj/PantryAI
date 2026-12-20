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

describe("Recipe Availability API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let flour;
  let oliveOil;
  let potato;
  let milk;
  let cilantro;
  let rice;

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
    userA = await registerUser(baseUrl, "Avail A", "avail-a@example.com");
    userB = await registerUser(baseUrl, "Avail B", "avail-b@example.com");
  });

  beforeEach(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Recipe.deleteMany({}),
    ]);

    [flour, oliveOil, potato, milk, cilantro, rice] = await Ingredient.insertMany([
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
        name: "Olive Oil",
        normalizedName: "olive oil",
        category: "oil",
        aliases: ["extra virgin olive oil"],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "tbsp",
        unitConversions: {},
        allergens: [],
      },
      {
        name: "Potato",
        normalizedName: "potato",
        category: "vegetable",
        aliases: ["aloo", "baby potatoes"],
        unitType: "count",
        canonicalUnit: "piece",
        defaultUnit: "piece",
        unitConversions: { small: 1, medium: 1, large: 1 },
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
        name: "Fresh Cilantro",
        normalizedName: "fresh cilantro",
        category: "herb",
        aliases: ["cilantro"],
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "tbsp",
        unitConversions: {},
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

  it("rejects unauthenticated access, malformed IDs, and missing/unpublished recipes", async () => {
    const draft = await Recipe.create({
      slug: "draft-recipe",
      name: "Draft Recipe",
      description: "Unpublished recipe used to test availability protection.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 10,
      servings: 1,
      ingredients: [{ name: "potato", quantity: 1, unit: "piece", required: true }],
      instructions: ["Cook the draft recipe thoroughly."],
      isPublished: false,
    });

    const unauth = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${draft._id}/availability`
    );
    assert.equal(unauth.status, 401);

    const invalid = await apiRequest(
      baseUrl,
      "/api/v1/recipes/not-an-id/availability",
      { token: userA.token }
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.code, "INVALID_RESOURCE_ID");

    const missingId = new mongoose.Types.ObjectId().toHexString();
    const missing = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${missingId}/availability`,
      { token: userA.token }
    );
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "RECIPE_NOT_FOUND");

    const unpublished = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${draft._id}/availability`,
      { token: userA.token }
    );
    assert.equal(unpublished.status, 404);
    assert.equal(unpublished.body.code, "RECIPE_NOT_FOUND");
  });

  it("reports 100% cookable with compatible unit conversions, expiry today usable, ID/name/alias matching, and missing optional allowed", async () => {
    const recipe = await Recipe.create({
      slug: "herb-potato-flatbread",
      name: "Herb Potato Flatbread",
      description: "Simple skillet flatbread made with flour, potatoes, olive oil, and herbs.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 20,
      servings: 2,
      ingredients: [
        // Exact ID match + compatible mass conversion (1 kg pantry vs 500 g recipe)
        { ingredientId: flour._id, name: "wrong fallback label", quantity: 500, unit: "g", required: true },
        // Alias fallback match ("aloo" -> Potato) + expiry today (usable!)
        { ingredientId: null, name: "aloo", quantity: 2, unit: "medium", required: true },
        // Exact normalizedName fallback + compatible volume conversion (1 cup pantry vs 2 tbsp recipe)
        { ingredientId: null, name: "olive oil", quantity: 2, unit: "tbsp", required: true },
        // Missing optional ingredient must NOT block cookability
        { ingredientId: null, name: "cilantro", quantity: 1, unit: "tbsp", required: false },
      ],
      instructions: ["Mix dough, cook potatoes, and sear flatbread with olive oil."],
      isPublished: true,
    });

    await PantryItem.insertMany([
      { userId: userA.id, ingredientId: flour._id, quantity: 1, unit: "kg" },
      {
        userId: userA.id,
        ingredientId: potato._id,
        quantity: 3,
        unit: "piece",
        expiryDate: isoDaysFromToday(0), // expires today -> still usable!
      },
      { userId: userA.id, ingredientId: oliveOil._id, quantity: 1, unit: "cup" },
    ]);

    const res = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.isCookable, true);
    assert.equal(res.body.data.availabilityPercent, 100);
    assert.equal(res.body.data.summary.requiredCount, 3);
    assert.equal(res.body.data.summary.optionalCount, 1);
    assert.equal(res.body.data.summary.availableRequiredCount, 3);
    assert.equal(res.body.data.summary.missingOptionalCount, 1);

    const [flourRes, potatoRes, oilRes, cilantroRes] = res.body.data.ingredients;
    assert.equal(flourRes.status, "available");
    assert.equal(flourRes.matchMethod, "id");
    assert.equal(flourRes.conversion.canonicalUnit, "g");
    assert.equal(flourRes.conversion.requiredQuantity, 500);
    assert.equal(flourRes.conversion.availableQuantity, 1000);

    assert.equal(potatoRes.status, "available");
    assert.equal(potatoRes.matchMethod, "alias");
    assert.equal(potatoRes.pantryItem.expiryStatus, "expiring_soon");
    assert.equal(potatoRes.pantryItem.daysRemaining, 0);

    assert.equal(oilRes.status, "available");
    assert.equal(oilRes.matchMethod, "name");
    assert.equal(oilRes.conversion.canonicalUnit, "ml");
    assert.equal(oilRes.conversion.requiredQuantity, 30);
    assert.equal(oilRes.conversion.availableQuantity, 240);

    assert.equal(cilantroRes.status, "missing");
    assert.equal(cilantroRes.required, false);
  });

  it("handles missing, insufficient, expired items, and strict ID mismatch without falling back to name/alias", async () => {
    const otherFlourId = new mongoose.Types.ObjectId();
    const recipe = await Recipe.create({
      slug: "mixed-status-dish",
      name: "Mixed Status Dish",
      description: "Test recipe exercising missing, insufficient, expired, and strict ID matching.",
      cuisine: "international",
      difficulty: "medium",
      cookingTime: 25,
      servings: 2,
      ingredients: [
        // Missing ingredient
        { ingredientId: null, name: "basmati rice", quantity: 200, unit: "g", required: true },
        // Insufficient quantity (250 g in pantry vs 500 g needed)
        { ingredientId: flour._id, name: "all-purpose flour", quantity: 500, unit: "g", required: true },
        // Expired milk in pantry (yesterday)
        { ingredientId: milk._id, name: "whole milk", quantity: 1, unit: "cup", required: true },
        // Explicit ingredientId that differs from user's potato -> MUST NOT fallback to alias/name
        { ingredientId: otherFlourId, name: "potato", quantity: 1, unit: "piece", required: true },
      ],
      instructions: ["Combine all ingredients and bake until done."],
      isPublished: true,
    });

    await PantryItem.insertMany([
      { userId: userA.id, ingredientId: flour._id, quantity: 250, unit: "g" },
      {
        userId: userA.id,
        ingredientId: milk._id,
        quantity: 2,
        unit: "cup",
        expiryDate: isoDaysFromToday(-1),
      },
      { userId: userA.id, ingredientId: potato._id, quantity: 5, unit: "piece" },
    ]);

    const res = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.isCookable, false);
    assert.equal(res.body.data.availabilityPercent, 0);
    assert.equal(res.body.data.summary.missingRequiredCount, 2);
    assert.equal(res.body.data.summary.insufficientRequiredCount, 1);
    assert.equal(res.body.data.summary.expiredRequiredCount, 1);

    const [riceRes, flourRes, milkRes, strictIdRes] = res.body.data.ingredients;
    assert.equal(riceRes.status, "missing");
    assert.equal(flourRes.status, "insufficient");
    assert.equal(flourRes.conversion.shortfallQuantity, 250);
    assert.equal(milkRes.status, "expired");
    assert.equal(milkRes.reason, "expired");
    assert.equal(strictIdRes.status, "missing");
    assert.equal(strictIdRes.matchMethod, "id");
  });

  it("reports incompatible unit conversion without inventing quantities", async () => {
    const recipe = await Recipe.create({
      slug: "ambiguous-unit-recipe",
      name: "Ambiguous Unit Recipe",
      description: "Recipe measuring flour in cups when pantry stores grams with no density override.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 15,
      servings: 2,
      ingredients: [
        { ingredientId: flour._id, name: "all-purpose flour", quantity: 1, unit: "cup", required: true },
      ],
      instructions: ["Measure flour carefully and mix with water."],
      isPublished: true,
    });

    await PantryItem.create({
      userId: userA.id,
      ingredientId: flour._id,
      quantity: 500,
      unit: "g",
    });

    const res = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.isCookable, false);
    assert.equal(res.body.data.availabilityPercent, 0);
    assert.equal(res.body.data.summary.unitMismatchRequiredCount, 1);
    assert.equal(res.body.data.ingredients[0].status, "unit_mismatch");
    assert.equal(res.body.data.ingredients[0].reason, "incompatible_dimension");
    assert.equal(res.body.data.ingredients[0].conversion, null);
  });

  it("prevents double-counting the same pantry item and prioritizes required lines over optional lines", async () => {
    const recipe = await Recipe.create({
      slug: "double-count-oil-recipe",
      name: "Double Count Oil Recipe",
      description: "Recipe referencing olive oil three times to verify non-double-counted stock allocation.",
      cuisine: "mediterranean",
      difficulty: "easy",
      cookingTime: 15,
      servings: 2,
      ingredients: [
        // Optional drizzle listed FIRST must NOT starve the required lines below!
        { ingredientId: oliveOil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: false },
        { ingredientId: oliveOil._id, name: "olive oil", quantity: 2, unit: "tbsp", required: true },
        { ingredientId: oliveOil._id, name: "olive oil", quantity: 2, unit: "tbsp", required: true },
      ],
      instructions: ["Use oil to sear, roast, and optionally drizzle before serving."],
      isPublished: true,
    });

    // Pantry has only 3 tbsp (45 ml) total olive oil
    await PantryItem.create({
      userId: userA.id,
      ingredientId: oliveOil._id,
      quantity: 3,
      unit: "tbsp",
    });

    const res = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.isCookable, false);
    assert.equal(res.body.data.availabilityPercent, 50);

    // Output stays in original recipe order: [optional, required #1, required #2]
    const [optDrizzle, req1, req2] = res.body.data.ingredients;
    assert.equal(optDrizzle.required, false);
    assert.equal(optDrizzle.status, "insufficient");
    assert.equal(optDrizzle.reason, "already_allocated");

    assert.equal(req1.required, true);
    assert.equal(req1.status, "available");
    assert.equal(req1.conversion.availableQuantity, 45);
    assert.equal(req1.conversion.requiredQuantity, 30);

    assert.equal(req2.required, true);
    assert.equal(req2.status, "insufficient");
    assert.equal(req2.reason, "insufficient_quantity");
    assert.equal(req2.conversion.availableQuantity, 15);
    assert.equal(req2.conversion.requiredQuantity, 30);
    assert.equal(req2.conversion.shortfallQuantity, 15);
  });

  it("isolates availability calculations strictly per user without leaking another user's pantry", async () => {
    const recipe = await Recipe.create({
      slug: "isolation-check-dish",
      name: "Isolation Check Dish",
      description: "Simple dish used to ensure User B pantry stock never leaks to User A.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 10,
      servings: 1,
      ingredients: [
        { ingredientId: potato._id, name: "potato", quantity: 1, unit: "piece", required: true },
      ],
      instructions: ["Boil the potato until fork-tender."],
      isPublished: true,
    });

    // Only User B owns potatoes
    await PantryItem.create({
      userId: userB.id,
      ingredientId: potato._id,
      quantity: 4,
      unit: "piece",
    });

    const userARes = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(userARes.status, 200);
    assert.equal(userARes.body.data.isCookable, false);
    assert.equal(userARes.body.data.ingredients[0].status, "missing");
    assert.equal(userARes.body.data.ingredients[0].pantryItem, null);

    const userBRes = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userB.token }
    );
    assert.equal(userBRes.status, 200);
    assert.equal(userBRes.body.data.isCookable, true);
    assert.equal(userBRes.body.data.ingredients[0].status, "available");
    assert.equal("userId" in userBRes.body.data.ingredients[0].pantryItem, false);
  });

  it("produces identical order-independent outcomes for unquantified and quantified required lines sharing one pantry item", async () => {
    const salt = await Ingredient.create({
      name: "Salt",
      normalizedName: "salt",
      category: "spice",
      aliases: ["table salt"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tsp",
      unitConversions: {},
      allergens: [],
    });

    const unquantifiedFirst = await Recipe.create({
      slug: "salt-order-a",
      name: "Salt Order A",
      description: "Unquantified required salt listed before quantified required salt.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 10,
      servings: 2,
      ingredients: [
        { ingredientId: salt._id, name: "salt", quantity: null, unit: null, notes: "to taste", required: true },
        { ingredientId: salt._id, name: "salt", quantity: 2, unit: "tsp", notes: "for dough", required: true },
        { ingredientId: oliveOil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: false },
      ],
      instructions: ["Season dough with exact salt and adjust broth to taste."],
      isPublished: true,
    });

    const quantifiedFirst = await Recipe.create({
      slug: "salt-order-b",
      name: "Salt Order B",
      description: "Quantified required salt listed before unquantified required salt.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 10,
      servings: 2,
      ingredients: [
        { ingredientId: salt._id, name: "salt", quantity: 2, unit: "tsp", notes: "for dough", required: true },
        { ingredientId: salt._id, name: "salt", quantity: null, unit: null, notes: "to taste", required: true },
        { ingredientId: oliveOil._id, name: "olive oil", quantity: 1, unit: "tbsp", required: false },
      ],
      instructions: ["Season dough with exact salt and adjust broth to taste."],
      isPublished: true,
    });

    // Exactly 2 tsp (10 ml) salt -> quantified line exhausts stock in BOTH orders
    await PantryItem.create({
      userId: userA.id,
      ingredientId: salt._id,
      quantity: 2,
      unit: "tsp",
    });

    const resA = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${unquantifiedFirst._id}/availability`,
      { token: userA.token }
    );
    const resB = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${quantifiedFirst._id}/availability`,
      { token: userA.token }
    );

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assert.equal(resA.body.data.isCookable, false);
    assert.equal(resB.body.data.isCookable, false);
    assert.equal(resA.body.data.availabilityPercent, 50);
    assert.equal(resB.body.data.availabilityPercent, 50);
    assert.deepEqual(resA.body.data.summary, resB.body.data.summary);

    // Original ingredient response order is preserved in both recipes
    assert.equal(resA.body.data.ingredients[0].recipeQuantity, null);
    assert.equal(resA.body.data.ingredients[0].status, "insufficient");
    assert.equal(resA.body.data.ingredients[0].reason, "already_allocated");
    assert.equal(resA.body.data.ingredients[0].sharedUnquantifiedStock, true);
    assert.equal(resA.body.data.ingredients[1].recipeQuantity, 2);
    assert.equal(resA.body.data.ingredients[1].status, "available");
    assert.equal(resA.body.data.ingredients[1].sharedUnquantifiedStock, true);
    assert.equal(resA.body.data.ingredients[2].required, false);
    assert.equal(resA.body.data.ingredients[2].status, "missing");

    assert.equal(resB.body.data.ingredients[0].recipeQuantity, 2);
    assert.equal(resB.body.data.ingredients[0].status, "available");
    assert.equal(resB.body.data.ingredients[0].sharedUnquantifiedStock, true);
    assert.equal(resB.body.data.ingredients[1].recipeQuantity, null);
    assert.equal(resB.body.data.ingredients[1].status, "insufficient");
    assert.equal(resB.body.data.ingredients[1].reason, "already_allocated");
    assert.equal(resB.body.data.ingredients[1].sharedUnquantifiedStock, true);

    // When surplus stock remains (5 tsp), unquantified line reports shared_unquantified_stock uncertainty
    await PantryItem.updateOne(
      { userId: userA.id, ingredientId: salt._id },
      { $set: { quantity: 5 } }
    );
    const surplus = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${unquantifiedFirst._id}/availability`,
      { token: userA.token }
    );
    assert.equal(surplus.status, 200);
    assert.equal(surplus.body.data.availabilityPercent, 100);
    assert.equal(surplus.body.data.isCookable, true);
    assert.equal(surplus.body.data.ingredients[0].status, "available");
    assert.equal(surplus.body.data.ingredients[0].reason, "shared_unquantified_stock");
    assert.equal(surplus.body.data.ingredients[0].sharedUnquantifiedStock, true);
    assert.equal(surplus.body.data.ingredients[1].status, "available");
    assert.equal(surplus.body.data.ingredients[1].reason, "sufficient_quantity");
    assert.equal(surplus.body.data.ingredients[1].sharedUnquantifiedStock, true);
  });

  it("marks two unquantified lines sharing one pantry item with shared_unquantified_stock without inventing deductions", async () => {
    const salt = await Ingredient.create({
      name: "Salt",
      normalizedName: "salt",
      category: "spice",
      aliases: [],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tsp",
      unitConversions: {},
      allergens: [],
    });

    const recipe = await Recipe.create({
      slug: "two-unquantified-salts",
      name: "Two Unquantified Salts",
      description: "Recipe referencing salt to taste twice without inventing amounts.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 10,
      servings: 2,
      ingredients: [
        { ingredientId: salt._id, name: "salt", quantity: null, unit: null, notes: "for broth", required: true },
        { ingredientId: salt._id, name: "salt", quantity: null, unit: null, notes: "to finish", required: false },
      ],
      instructions: ["Season broth and finish with salt to taste."],
      isPublished: true,
    });

    await PantryItem.create({
      userId: userA.id,
      ingredientId: salt._id,
      quantity: 2,
      unit: "tsp",
    });

    const res = await apiRequest(
      baseUrl,
      `/api/v1/recipes/${recipe._id}/availability`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data.isCookable, true);
    assert.equal(res.body.data.availabilityPercent, 100);
    assert.equal(res.body.data.ingredients[0].status, "available");
    assert.equal(res.body.data.ingredients[0].reason, "shared_unquantified_stock");
    assert.equal(res.body.data.ingredients[0].sharedUnquantifiedStock, true);
    assert.equal(res.body.data.ingredients[1].status, "available");
    assert.equal(res.body.data.ingredients[1].reason, "shared_unquantified_stock");
    assert.equal(res.body.data.ingredients[1].sharedUnquantifiedStock, true);
  });
});
