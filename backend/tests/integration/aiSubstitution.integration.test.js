const { describe, it, before, after, afterEach } = require("node:test");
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
const { toUtcStartOfDay } = require("../../src/utils/pantryStatus");
const { CONTEXT_BEGIN_MARKER } = require("../../src/services/ai/prompts");
const app = require("../../src/app");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysFromToday(delta) {
  const today = toUtcStartOfDay(new Date());
  return new Date(today.getTime() + delta * MS_PER_DAY);
}

function makeJsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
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

describe("AI Substitution Integration & Security Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let originalFetch;
  let userA;
  let userB;
  let oliveOil;
  let vegOil;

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
    originalFetch = globalThis.fetch;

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
      body: { name: "Alice Sub", email: "alice.aisub@example.com", password: "StrongPassword123!" },
    });
    userA = { id: regA.body.data.user.id, token: regA.body.data.accessToken };

    const regB = await apiCall("/api/v1/auth/register", {
      method: "POST",
      body: { name: "Bob Sub", email: "bob.aisub@example.com", password: "StrongPassword123!" },
    });
    userB = { id: regB.body.data.user.id, token: regB.body.data.accessToken };

    await User.updateOne(
      { _id: userA.id },
      { $set: { preferences: { diet: ["vegan"], allergies: ["sesame seed"], excludedIngredients: ["neutral oil"] } } }
    );
    await User.updateOne(
      { _id: userB.id },
      { $set: { preferences: { diet: [], allergies: ["dairy"], excludedIngredients: [] } } }
    );

    await Ingredient.create({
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
    vegOil = await Ingredient.create({
      name: "Vegetable Oil",
      category: "oil",
      aliases: ["neutral oil"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    await Ingredient.create({
      name: "Natural Peanut Butter",
      category: "condiment",
      aliases: ["peanut butter"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["peanuts"],
    });
    await Ingredient.create({
      name: "Tahini",
      category: "condiment",
      aliases: ["sesame paste"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["sesame"],
    });

    await PantryItem.create({
      userId: userA.id,
      ingredientId: oliveOil._id,
      quantity: 250,
      unit: "ml",
      expiryDate: daysFromToday(30),
      notes: "ALICE_PRIVATE_SUB_NOTE",
    });
    await PantryItem.create({
      userId: userB.id,
      ingredientId: vegOil._id,
      quantity: 999,
      unit: "ml",
      expiryDate: daysFromToday(30),
      notes: "BOB_PRIVATE_SUB_NOTE",
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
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

  it("requires authentication on AI chat", async () => {
    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      body: { message: "What can I substitute for butter?" },
    });
    assert.equal(res.status, 401);
  });

  it("isolates User A from User B, sends only approved substitutes (excluding Vegetable Oil), leaks no PII/notes, and writes nothing to DB", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "Olive oil works well for sautéing." },
      });
    };

    const countsBefore = await Promise.all([
      PantryItem.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);

    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for butter for sautéing?" },
    });
    assert.equal(res.status, 200);
    // Strict deterministic grounding: Ollama is NOT called for verified substitution replies
    assert.equal(captured.length, 0);
    assert.equal(res.body.data.model, null);
    assert.equal(res.body.data.provider, "pantryai");
    assert.equal(res.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(
      res.body.message,
      "Verified deterministic substitution response returned."
    );
    assert.equal(res.body.data.metadata.substitution.substitutionUsed, true);
    assert.equal(res.body.data.metadata.substitution.approvedCandidatesCount, 1);
    assert.equal(res.body.data.metadata.substitution.excludedByPreferenceCount, 1);
    assert.equal(res.body.data.metadata.substitution.substitutionAvailabilityIncluded, true);

    assert.equal(res.body.data.reply.includes("Olive Oil"), true);
    assert.equal(res.body.data.reply.includes("Vegetable Oil"), false);
    assert.equal(res.body.data.reply.includes("Cooking notes (AI explanation):"), false);
    for (const secret of [
      "999",
      "ALICE_PRIVATE_SUB_NOTE",
      "BOB_PRIVATE_SUB_NOTE",
      "alice.aisub@example.com",
      "bob.aisub@example.com",
      userA.id,
      userB.id,
    ]) {
      assert.equal(JSON.stringify(res.body).includes(secret), false, `Leaked into response: ${secret}`);
    }

    const countsAfter = await Promise.all([
      PantryItem.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
  });

  it("enforces allergies unconditionally even with includePreferences=false and useKitchenContext=false, and omits pantry stock when includePantry=false", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({ model: "qwen3:1.7b", done_reason: "stop", message: { content: "Explanation." } });
    };

    // 1. includePreferences=false -> sesame allergy still blocks peanut butter -> tahini (0 Ollama calls!)
    const noPrefs = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: {
        message: "What can I substitute for peanut butter?",
        context: { includePreferences: false },
      },
    });
    assert.equal(noPrefs.status, 200);
    assert.equal(captured.length, 0);
    assert.equal(noPrefs.body.data.model, null);
    assert.equal(noPrefs.body.data.provider, "pantryai");
    assert.equal(noPrefs.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(noPrefs.body.data.metadata.substitution.excludedByAllergyCount, 1);
    assert.equal(
      noPrefs.body.message,
      "No eligible verified substitutions found; deterministic response returned."
    );
    assert.match(noPrefs.body.data.reply, /declared allergy rules/i);

    // 2. useKitchenContext=false -> allergy STILL blocks peanut butter -> tahini!
    const noKitchen = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: {
        message: "What can I substitute for peanut butter?",
        context: { useKitchenContext: false },
      },
    });
    assert.equal(noKitchen.status, 200);
    assert.equal(captured.length, 0);
    assert.equal(noKitchen.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(noKitchen.body.data.metadata.substitution.excludedByAllergyCount, 1);
    assert.equal(noKitchen.body.data.metadata.substitution.substitutionAvailabilityIncluded, false);

    // 3. includePantry=false on valid substitution -> does NOT disclose 250 ml stock or call Ollama!
    const noPantry = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: {
        message: "What can I substitute for butter for sautéing?",
        context: { includePantry: false },
      },
    });
    assert.equal(noPantry.status, 200);
    assert.equal(captured.length, 0);
    assert.equal(noPantry.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(noPantry.body.data.metadata.substitution.substitutionAvailabilityIncluded, false);
    assert.equal(noPantry.body.data.reply.includes("250"), false);
    assert.match(noPantry.body.data.reply, /Pantry availability: omitted/i);
  });

  it("handles unknown ingredients without calling Ollama and falls back deterministically when Ollama is unavailable or model is missing", async () => {
    let calls = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      calls += 1;
      throw new TypeError("ECONNREFUSED");
    };

    // Unknown ingredient -> clarification, 0 Ollama calls
    const unknownRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for unicorn tears?" },
    });
    assert.equal(unknownRes.status, 200);
    assert.equal(calls, 0);
    assert.equal(unknownRes.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(unknownRes.body.data.metadata.substitution.substitutionSourceRecognized, false);
    assert.equal(
      unknownRes.body.message,
      "Ingredient could not be uniquely resolved; deterministic clarification returned."
    );

    // Ollama unavailable with NFD diacritic context -> deterministic verified substitution + ratio
    const offlineRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for butter for saute\u0301ing?" },
    });
    assert.equal(offlineRes.status, 200);
    assert.equal(calls, 0);
    assert.equal(offlineRes.body.data.model, null);
    assert.equal(offlineRes.body.data.provider, "pantryai");
    assert.equal(offlineRes.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(
      offlineRes.body.message,
      "Verified deterministic substitution response returned."
    );
    assert.match(offlineRes.body.data.reply, /Olive Oil/);
    assert.match(
      offlineRes.body.data.reply,
      /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./
    );

    // Model missing -> deterministic verified substitution + ratio (Ollama bypassed)
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      calls += 1;
      return makeJsonResponse({ error: "model missing" }, 404);
    };
    const missingModelRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for butter for saut\u00e9ing?" },
    });
    assert.equal(missingModelRes.status, 200);
    assert.equal(calls, 0);
    assert.equal(missingModelRes.body.data.model, null);
    assert.equal(missingModelRes.body.data.provider, "pantryai");
    assert.equal(missingModelRes.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(
      missingModelRes.body.message,
      "Verified deterministic substitution response returned."
    );
    assert.match(missingModelRes.body.data.reply, /Olive Oil/);
    assert.match(
      missingModelRes.body.data.reply,
      /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./
    );
  });

  it("preserves general cooking Q&A, stateless Q&A, and existing recipe deterministic fallback", async () => {
    const captured = [];
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      captured.push(JSON.parse(opts.body));
      return makeJsonResponse({ model: "qwen3:1.7b", done_reason: "stop", message: { content: "Boil until tender." } });
    };

    const stateless = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "How do I boil potatoes?", context: { useKitchenContext: false } },
    });
    assert.equal(stateless.status, 200);
    assert.equal(stateless.body.data.metadata.generationMode, "llm");
    assert.equal(captured[0].messages[0].content.includes(CONTEXT_BEGIN_MARKER), false);

    // Zero published recipes -> existing recipe grounding fallback still bypasses Ollama
    const recipeFallback = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I cook with my ingredients?" },
    });
    assert.equal(recipeFallback.status, 200);
    assert.equal(captured.length, 1);
    assert.equal(recipeFallback.body.data.metadata.generationMode, "deterministic_fallback");
    assert.equal(
      recipeFallback.body.message,
      "No validated matching recipes found; deterministic pantry summary returned."
    );
    assert.match(recipeFallback.body.data.reply, /validated matching PantryAI recipes/i);
  });

  it("returns authoritative backend substitution facts deterministically without calling Ollama", async () => {
    let ollamaCalls = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      ollamaCalls += 1;
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: {
          content:
            "Use 1 tbsp of olive oil for 0.75 tbsp of butter. No fixed guaranteed ratio applies.",
        },
      });
    };

    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for butter for sautéing?" },
    });
    assert.equal(res.status, 200);
    assert.equal(ollamaCalls, 0);
    assert.equal(res.body.data.model, null);
    assert.equal(res.body.data.provider, "pantryai");
    assert.equal(res.body.data.metadata.generationMode, "deterministic_fallback");
    const reply = res.body.data.reply;
    assert.equal(reply.includes("1 tbsp of olive oil for 0.75 tbsp of butter"), false);
    assert.equal(reply.includes("Cooking notes (AI explanation):"), false);
    assert.match(
      reply,
      /Ratio \(approximate — results may vary\): For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./
    );
    assert.match(reply, /Pantry availability: present \(250 ml\), exact sufficiency unknown\./);
    assert.match(reply, /Suitable for sautéing\./);
  });

  it("never emits percentages, fractions, baking advice, or AI prose during sauteing", async () => {
    let ollamaCalls = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      ollamaCalls += 1;
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: {
          content:
            "Butter contains about 15–20% water. Use roughly 3/4 the volume of olive oil. It creates softer baked crumbs when creaming butter.",
        },
      });
    };

    const res = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userA.token,
      body: { message: "What can I substitute for butter for sautéing?" },
    });
    assert.equal(res.status, 200);
    assert.equal(ollamaCalls, 0);
    const reply = res.body.data.reply;
    assert.equal(reply.includes("15-20%"), false);
    assert.equal(reply.includes("15–20%"), false);
    assert.equal(reply.includes("3/4 the volume"), false);
    assert.equal(reply.includes("baked crumbs"), false);
    assert.equal(reply.includes("creaming butter"), false);
    assert.equal(reply.includes("Cooking notes (AI explanation):"), false);
    const ratioMatches = reply.match(
      /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./g
    );
    assert.equal(ratioMatches?.length, 1);
    assert.match(reply, /Cooking notes:\n- Olive Oil:/);
  });

  it("omits all four Phase 8.4.7 unsupported claims, baking notes, and smoke-point claims from sautéing responses while keeping verified notes and exact ratios once", async () => {
    // Temporarily remove User A's vegetable oil exclusion so BOTH Olive Oil and Vegetable Oil appear
    await User.updateOne(
      { _id: userA.id },
      { $set: { preferences: { diet: ["vegan"], allergies: ["sesame seed"], excludedIngredients: [] } } }
    );

    let ollamaCalls = 0;
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      ollamaCalls += 1;
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: {
          content:
            "Olive oil remains liquid at room temperature and lacks butter's milk solids for browning. Heating gently over medium heat preserves olive oil aroma. Vegetable oil has no butter's nutty, creamy notes.",
        },
      });
    };

    try {
      const res = await apiCall("/api/v1/ai/chat", {
        method: "POST",
        token: userA.token,
        body: { message: "What can I substitute for butter for sautéing?" },
      });
      assert.equal(res.status, 200);
      assert.equal(ollamaCalls, 0);
      assert.equal(res.body.data.metadata.generationMode, "deterministic_fallback");
      const reply = res.body.data.reply;

      // Final reply must NOT contain any Phase 8.4.7 unsupported claims
      assert.equal(/liquid at room temperature/i.test(reply), false);
      assert.equal(/milk solids/i.test(reply), false);
      assert.equal(/preserve(?:s|ing)?\s+[^.]*aroma/i.test(reply), false);
      assert.equal(/nutty,?\s+creamy notes/i.test(reply), false);

      // Final reply must NOT contain baking, water/moisture, higher-heat, smoking, or free-form AI prose
      assert.equal(reply.includes("Cooking notes (AI explanation):"), false);
      assert.equal(reply.includes("softer, moister results"), false);
      assert.equal(reply.includes("simple batters"), false);
      assert.equal(reply.includes("baked crumbs"), false);
      assert.equal(reply.includes("creamed solid butter"), false);
      assert.equal(reply.includes("avoid smoking"), false);
      assert.equal(reply.includes("avoids smoking"), false);
      assert.equal(/contains water|water content|moisture/i.test(reply), false);
      assert.equal(/higher[- ]heat|high[- ]heat/i.test(reply), false);

      // Approved, relevant sautéing notes and exact directional ratios appear exactly once
      const oliveRatioMatches = reply.match(
        /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./g
      );
      const vegRatioMatches = reply.match(
        /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Vegetable Oil\./g
      );
      assert.equal(oliveRatioMatches?.length, 1);
      assert.equal(vegRatioMatches?.length, 1);
      assert.match(reply, /Suitable for sautéing\./);
      assert.match(reply, /mild fruity and savory olive notes/i);
      assert.match(reply, /Liquid oil texture\./);
      assert.match(reply, /Neutral flavor\./);
    } finally {
      await User.updateOne(
        { _id: userA.id },
        { $set: { preferences: { diet: ["vegan"], allergies: ["sesame seed"], excludedIngredients: ["neutral oil"] } } }
      );
    }
  });
});
