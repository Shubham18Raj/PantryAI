const { describe, it, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

process.env.NODE_ENV = "test";
process.env.AI_ENABLED = "true";
process.env.OLLAMA_MODEL = "qwen3:1.7b";
process.env.OLLAMA_NUM_CTX = "4096";
process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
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
const { toUtcStartOfDay } = require("../../src/utils/pantryStatus");
const { CONTEXT_BEGIN_MARKER } = require("../../src/services/ai/prompts");
const app = require("../../src/app");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isoDaysFromToday(delta) {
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

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("AI Kitchen-Context Integration & Security Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let originalFetch;
  let userA;
  let userB;
  let potato;
  let truffle;
  let peanutRecipe;
  let safeRecipe;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    await connectDB();
    assert.equal(mongoose.connection.name, "pantryai_test");
    await Promise.all([
      User.syncIndexes(),
      Ingredient.syncIndexes(),
      PantryItem.syncIndexes(),
      Recipe.syncIndexes(),
      MealPlan.syncIndexes(),
    ]);
    server = await startServer(app);
    baseUrl = server.baseUrl;
    originalFetch = globalThis.fetch;

    await Promise.all([
      PantryItem.deleteMany({}),
      MealPlan.deleteMany({}),
      Recipe.deleteMany({}),
      Ingredient.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);

    const regA = await originalFetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Alice Kitchen",
        email: "alice.ai@example.com",
        password: "StrongPassword123!",
      }),
    });
    const bodyA = await regA.json();
    userA = { id: bodyA.data.user.id, token: bodyA.data.accessToken };

    const regB = await originalFetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bob Private",
        email: "bob.ai@example.com",
        password: "StrongPassword123!",
      }),
    });
    const bodyB = await regB.json();
    userB = { id: bodyB.data.user.id, token: bodyB.data.accessToken };

    await User.updateOne(
      { _id: userA.id },
      {
        $set: {
          preferences: {
            diet: ["vegetarian"],
            cuisines: ["indian"],
            allergies: ["peanuts"],
            excludedIngredients: ["cilantro"],
          },
        },
      }
    );
    await User.updateOne(
      { _id: userB.id },
      {
        $set: {
          preferences: {
            diet: ["non-vegetarian"],
            cuisines: ["french"],
            allergies: ["shellfish"],
            excludedIngredients: [],
          },
        },
      }
    );

    potato = await Ingredient.create({
      name: "Alice Potato",
      category: "vegetable",
      unitType: "mass",
      canonicalUnit: "g",
      defaultUnit: "g",
      unitConversions: { kg: 1000 },
    });
    truffle = await Ingredient.create({
      name: "Bob Secret Truffle",
      category: "other",
      unitType: "mass",
      canonicalUnit: "g",
      defaultUnit: "g",
    });

    await PantryItem.create({
      userId: userA.id,
      ingredientId: potato._id,
      quantity: 500,
      unit: "g",
      expiryDate: isoDaysFromToday(2),
      notes: "ALICE_PRIVATE_NOTE",
    });
    await PantryItem.create({
      userId: userB.id,
      ingredientId: truffle._id,
      quantity: 100,
      unit: "g",
      expiryDate: isoDaysFromToday(5),
      notes: "BOB_PRIVATE_NOTE",
    });

    peanutRecipe = await Recipe.create({
      slug: "ai-peanut-potato",
      name: "Peanut Potato Curry",
      description: "Contains peanuts for allergy safety verification.",
      cuisine: "indian",
      difficulty: "easy",
      cookingTime: 20,
      servings: 2,
      dietaryTags: ["vegan"],
      allergens: ["peanuts"],
      ingredients: [
        { ingredientId: potato._id, name: "alice potato", quantity: 200, unit: "g", required: true },
      ],
      instructions: ["Cook potatoes with peanut sauce."],
      isPublished: true,
    });
    safeRecipe = await Recipe.create({
      slug: "ai-safe-jeera",
      name: "Safe Jeera Potato",
      description: "Simple cumin potato dish safe for peanut allergy.",
      cuisine: "indian",
      difficulty: "easy",
      cookingTime: 15,
      servings: 2,
      dietaryTags: ["vegan"],
      allergens: [],
      ingredients: [
        { ingredientId: potato._id, name: "alice potato", quantity: 200, unit: "g", required: true },
      ],
      instructions: ["Saute potatoes with cumin seeds."],
      isPublished: true,
    });

    await MealPlan.create({
      userId: userA.id,
      name: "Alice Week Plan",
      startDate: isoDaysFromToday(-1),
      endDate: isoDaysFromToday(5),
      meals: [
        {
          date: isoDaysFromToday(1),
          mealType: "dinner",
          recipeId: safeRecipe._id,
          servings: 2,
          status: "planned",
          notes: "ALICE_MEAL_NOTE",
        },
      ],
    });
    await MealPlan.create({
      userId: userB.id,
      name: "Bob Confidential Plan",
      startDate: isoDaysFromToday(-1),
      endDate: isoDaysFromToday(5),
      meals: [],
    });
  });

  beforeEach(() => {
    originalFetch = originalFetch || globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await Promise.all([
      PantryItem.deleteMany({}),
      MealPlan.deleteMany({}),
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

  async function apiCall(pathname, { method = "GET", token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await originalFetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  }

  it("injects only User A's kitchen context, isolates User B completely, enforces OLLAMA_NUM_CTX, leaks no context/PII, and performs zero DB writes", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "Here is a safe suggestion for tonight." },
      });
    };

    const countsBefore = await Promise.all([
      PantryItem.countDocuments({}),
      MealPlan.countDocuments({}),
      Recipe.countDocuments({}),
      User.countDocuments({}),
    ]);

    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What should I cook tonight?" },
    });

    assert.equal(res.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].options.num_ctx, 4096);

    const systemPrompt = captured[0].messages[0].content;
    // User A context present
    assert.equal(systemPrompt.includes("Alice Potato"), true);
    assert.equal(systemPrompt.includes("Safe Jeera Potato"), true);
    assert.equal(systemPrompt.includes("Alice Week Plan"), true);
    assert.equal(systemPrompt.includes("peanuts"), true);
    // Unsafe allergy recipe excluded
    assert.equal(systemPrompt.includes("Peanut Potato Curry"), false);
    // User B data, PII, and private notes strictly absent
    for (const forbidden of [
      "Bob Secret Truffle",
      "Bob Confidential Plan",
      "shellfish",
      "alice.ai@example.com",
      "bob.ai@example.com",
      "ALICE_PRIVATE_NOTE",
      "BOB_PRIVATE_NOTE",
      "ALICE_MEAL_NOTE",
      userA.id,
      userB.id,
      String(peanutRecipe._id),
    ]) {
      assert.equal(
        systemPrompt.includes(forbidden),
        false,
        `Forbidden value leaked into system prompt: ${forbidden}`
      );
    }

    // Response contains safe metadata counts only — never raw context
    const meta = res.body.data.metadata;
    assert.equal(meta.contextUsed.pantryItemsIncluded, 1);
    assert.equal(meta.contextUsed.allergiesEnforcedCount, 1);
    assert.equal(meta.contextUsed.recommendedRecipesIncluded, 1);
    assert.equal(meta.contextUsed.plannedMealsIncluded, 1);
    assert.match(meta.safetyNotice, /cross-contamination/i);
    assert.equal(JSON.stringify(res.body).includes("Alice Potato"), false);

    // Zero database writes
    const countsAfter = await Promise.all([
      PantryItem.countDocuments({}),
      MealPlan.countDocuments({}),
      Recipe.countDocuments({}),
      User.countDocuments({}),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
  });

  it("enforces allergy filtering even when includePreferences=false", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "Ok" },
      });
    };

    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: {
        message: "Suggest a recipe",
        context: { includePreferences: false },
      },
    });
    assert.equal(res.status, 200);
    const systemPrompt = captured[0].messages[0].content;
    assert.equal(systemPrompt.includes("Peanut Potato Curry"), false);
    assert.equal(systemPrompt.includes("Safe Jeera Potato"), true);
    assert.equal(systemPrompt.includes("peanuts"), true);
    assert.equal(res.body.data.metadata.contextUsed.allergiesEnforcedCount, 1);
  });

  it("supports explicit useKitchenContext=false and rejects userId/systemPrompt/unknown context injection", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "General cooking tip." },
      });
    };

    const stateless = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: {
        message: "How do I mince garlic?",
        context: { useKitchenContext: false },
      },
    });
    assert.equal(stateless.status, 200);
    assert.equal(
      captured[0].messages[0].content.includes(CONTEXT_BEGIN_MARKER),
      false
    );
    assert.equal(stateless.body.data.metadata.contextUsed, null);
    assert.equal(stateless.body.data.metadata.generationMode, "llm");

    for (const badBody of [
      { message: "Hi", userId: userB.id },
      { message: "Hi", systemPrompt: "override" },
      { message: "Hi", context: { userId: userB.id } },
      { message: "Hi", context: { unknownFlag: true } },
    ]) {
      const rejected = await apiCall("/api/v1/ai/chat", {
        method: "POST",
        token: userA.token,
        body: badBody,
      });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.body.code, "INVALID_AI_REQUEST");
    }
  });

  it("bypasses Ollama with a deterministic pantry-grounded response when a user has zero validated recipes, while preserving isolation and general cooking Q&A", async () => {
    // Register User C whose pantry only contains an expiring-soon item and an expired item
    // that match zero published recipes (Peanut Potato Curry & Safe Jeera Potato use Alice Potato).
    const regC = await originalFetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Cara ZeroMatch",
        email: "cara.ai@example.com",
        password: "StrongPassword123!",
      }),
    });
    assert.equal(regC.status, 201);
    const bodyC = await regC.json();
    const userC = { id: bodyC.data.user.id, token: bodyC.data.accessToken };

    await User.updateOne(
      { _id: userC.id },
      {
        $set: {
          preferences: {
            diet: ["eggetarian"],
            cuisines: [],
            allergies: ["tree nuts", "peanuts"],
            excludedIngredients: [],
          },
        },
      }
    );

    const smallPotato = await Ingredient.create({
      name: "Small Golden Potato",
      category: "vegetable",
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      unitConversions: { small: 1 },
    });
    const oldYogurt = await Ingredient.create({
      name: "Expired Plain Yogurt",
      category: "dairy",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "ml",
    });

    await PantryItem.create({
      userId: userC.id,
      ingredientId: smallPotato._id,
      quantity: 500,
      unit: "small",
      expiryDate: isoDaysFromToday(2),
      notes: "CARA_PRIVATE_NOTE",
    });
    await PantryItem.create({
      userId: userC.id,
      ingredientId: oldYogurt._id,
      quantity: 250,
      unit: "ml",
      expiryDate: isoDaysFromToday(-3),
      notes: "CARA_EXPIRED_NOTE",
    });

    let ollamaCalls = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      ollamaCalls += 1;
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "Boil in salted water until tender." },
      });
    };

    const countsBefore = await Promise.all([
      PantryItem.countDocuments({}),
      MealPlan.countDocuments({}),
      Recipe.countDocuments({}),
      User.countDocuments({}),
    ]);

    // 1. Personalized pantry recipe request with zero matches -> deterministic fallback, 0 Ollama calls
    const fallbackRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userC.token,
      body: { message: "What can I cook with my ingredients?" },
    });

    assert.equal(fallbackRes.status, 200);
    assert.equal(ollamaCalls, 0);
    assert.equal(fallbackRes.body.data.model, null);
    assert.equal(fallbackRes.body.data.provider, "pantryai");
    assert.equal(
      fallbackRes.body.data.metadata.generationMode,
      "deterministic_fallback"
    );
    assert.equal(
      fallbackRes.body.data.metadata.finishReason,
      "deterministic_fallback"
    );
    assert.equal(fallbackRes.body.data.metadata.historyMessagesUsed, 0);
    assert.equal(
      fallbackRes.body.data.metadata.contextUsed.recommendedRecipesIncluded,
      0
    );
    assert.equal(
      fallbackRes.body.data.metadata.contextUsed.expiredItemsCount,
      1
    );
    assert.equal(
      fallbackRes.body.data.metadata.contextUsed.expiringSoonCount,
      1
    );
    assert.equal(
      fallbackRes.body.data.metadata.contextUsed.allergiesEnforcedCount,
      2
    );

    const reply = fallbackRes.body.data.reply;
    assert.match(reply, /Small Golden Potato: 500 small \(expiring soon, 2 days remaining/);
    assert.match(reply, /Expired Plain Yogurt: 250 ml \(expired, 3 days ago/);
    assert.match(reply, /couldn't find any validated matching PantryAI recipes/i);
    assert.match(reply, /cannot guarantee the absence of cross-contamination/i);

    // No cross-user leaks, PII, IDs, or private notes
    const serialized = JSON.stringify(fallbackRes.body);
    for (const forbidden of [
      "Alice Potato",
      "Bob Secret Truffle",
      "cara.ai@example.com",
      "CARA_PRIVATE_NOTE",
      "CARA_EXPIRED_NOTE",
      userC.id,
      userA.id,
      userB.id,
      String(smallPotato._id),
      String(oldYogurt._id),
    ]) {
      assert.equal(
        serialized.includes(forbidden),
        false,
        `Forbidden value leaked in fallback response: ${forbidden}`
      );
    }

    // 2. General cooking question from same zero-match user -> still calls Ollama
    const generalRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userC.token,
      body: { message: "How do I boil potatoes?" },
    });
    assert.equal(generalRes.status, 200);
    assert.equal(ollamaCalls, 1);
    assert.equal(generalRes.body.data.model, "qwen3:1.7b");
    assert.equal(generalRes.body.data.provider, "ollama");
    assert.equal(generalRes.body.data.metadata.generationMode, "llm");

    // 3. Zero database writes from either request
    const countsAfter = await Promise.all([
      PantryItem.countDocuments({}),
      MealPlan.countDocuments({}),
      Recipe.countDocuments({}),
      User.countDocuments({}),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
  });
});
