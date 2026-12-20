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
const Ingredient = require("../../src/models/Ingredient");
const app = require("../../src/app");

async function startServer(expressApp) {
  const server = http.createServer(expressApp);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function getJson(baseUrl, pathname) {
  const response = await fetch(`${baseUrl}${pathname}`);
  const body = await response.json();
  return { status: response.status, body };
}

function makeFixtures() {
  const baseTime = new Date("2026-12-01T10:00:00.000Z").getTime();
  const at = (minutes) => new Date(baseTime + minutes * 60 * 1000);

  return [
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
      createdAt: at(10),
      updatedAt: at(10),
    },
    {
      name: "Turmeric Powder",
      normalizedName: "turmeric powder",
      category: "spice",
      aliases: ["haldi", "yellow spice"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tsp",
      unitConversions: {},
      allergens: [],
      createdAt: at(20),
      updatedAt: at(20),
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
      createdAt: at(30),
      updatedAt: at(30),
    },
    {
      name: "Green Chili",
      normalizedName: "green chili",
      category: "vegetable",
      aliases: ["green chilies", "spicy pepper"],
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      unitConversions: { small: 1, medium: 1, large: 1 },
      allergens: [],
      createdAt: at(40),
      updatedAt: at(40),
    },
    {
      name: "Yellow Onion",
      normalizedName: "yellow onion",
      category: "vegetable",
      aliases: ["brown onion", "white onion"],
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      unitConversions: { small: 1, medium: 1, large: 1 },
      allergens: [],
      createdAt: at(50),
      updatedAt: at(50),
    },
    {
      name: "Natural Peanut Butter",
      normalizedName: "natural peanut butter",
      category: "condiment",
      aliases: ["peanut butter"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      unitConversions: {},
      allergens: ["peanuts"],
      createdAt: at(60),
      updatedAt: at(60),
    },
  ];
}

function assertSanitizedSummary(item) {
  assert.equal("_id" in item, false, "_id must be mapped to id");
  assert.equal("__v" in item, false, "__v must not be exposed");
  assert.equal("score" in item, false, "score must not be exposed");
  assert.equal("isCurated" in item, false, "isCurated must not be exposed");
  assert.equal("unitConversions" in item, false, "list summary omits unitConversions");
  assert.equal(typeof item.id, "string");
  assert.match(item.id, /^[a-f0-9]{24}$/);
  assert.equal(typeof item.name, "string");
  assert.equal(typeof item.normalizedName, "string");
  assert.equal(typeof item.category, "string");
  assert.ok(Array.isArray(item.aliases));
  assert.ok(Array.isArray(item.allergens));
}

describe("Ingredient Read API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let byName;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    assert.match(
      config.mongodbTestUri,
      /\/pantryai_test(\?|$)/,
      "Refusing to run integration tests against a non-test database"
    );
    await connectDB();
    await Ingredient.syncIndexes();
    server = await startServer(app);
    baseUrl = server.baseUrl;
  });

  beforeEach(async () => {
    await Ingredient.deleteMany({});
    const docs = await Ingredient.insertMany(makeFixtures());
    byName = new Map(docs.map((doc) => [doc.normalizedName, doc]));
  });

  after(async () => {
    await Ingredient.deleteMany({});
    if (server) {
      await server.close();
    }
    await mongoose.disconnect().catch(() => {});
  });

  it("lists ingredients publicly without auth, sorted by name by default, with accurate pagination", async () => {
    const page1 = await getJson(baseUrl, "/api/v1/ingredients?page=1&limit=2");
    assert.equal(page1.status, 200);
    assert.equal(page1.body.success, true);
    assert.deepEqual(
      page1.body.data.map((i) => i.normalizedName),
      ["green chili", "natural peanut butter"]
    );
    assert.deepEqual(page1.body.meta, {
      page: 1,
      limit: 2,
      total: 6,
      totalPages: 3,
    });
    page1.body.data.forEach(assertSanitizedSummary);

    const beyond = await getJson(baseUrl, "/api/v1/ingredients?page=5&limit=2");
    assert.equal(beyond.status, 200);
    assert.deepEqual(beyond.body.data, []);
    assert.deepEqual(beyond.body.meta, {
      page: 5,
      limit: 2,
      total: 6,
      totalPages: 3,
    });
  });

  it("filters by category and returns totalPages=0 when empty", async () => {
    const veggies = await getJson(
      baseUrl,
      "/api/v1/ingredients?category=VEGETABLE"
    );
    assert.equal(veggies.status, 200);
    assert.deepEqual(
      veggies.body.data.map((i) => i.normalizedName),
      ["green chili", "potato", "yellow onion"]
    );
    assert.equal(veggies.body.meta.total, 3);

    const empty = await getJson(baseUrl, "/api/v1/ingredients?category=dairy");
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data, []);
    assert.deepEqual(empty.body.meta, {
      page: 1,
      limit: 12,
      total: 0,
      totalPages: 0,
    });
  });

  it("supports newest and name sorting", async () => {
    const newest = await getJson(baseUrl, "/api/v1/ingredients?sort=newest");
    assert.equal(newest.status, 200);
    assert.deepEqual(
      newest.body.data.map((i) => i.normalizedName),
      [
        "natural peanut butter",
        "yellow onion",
        "green chili",
        "olive oil",
        "turmeric powder",
        "potato",
      ]
    );

    const byName = await getJson(baseUrl, "/api/v1/ingredients?sort=name");
    assert.equal(byName.status, 200);
    assert.deepEqual(
      byName.body.data.map((i) => i.normalizedName),
      [
        "green chili",
        "natural peanut butter",
        "olive oil",
        "potato",
        "turmeric powder",
        "yellow onion",
      ]
    );
  });

  it("searches by name and aliases case-insensitively and ranks name above alias", async () => {
    // "yellow" is in name of "Yellow Onion" (weight 5) and alias "yellow spice" of "Turmeric Powder" (weight 2)
    const ranked = await getJson(baseUrl, "/api/v1/ingredients/search?q=YELLOW");
    assert.equal(ranked.status, 200);
    assert.equal(ranked.body.success, true);
    assert.deepEqual(
      ranked.body.data.map((i) => i.normalizedName),
      ["yellow onion", "turmeric powder"]
    );
    ranked.body.data.forEach(assertSanitizedSummary);

    // Search strictly by alias
    const byAlias = await getJson(baseUrl, "/api/v1/ingredients/search?q=HALDI");
    assert.equal(byAlias.status, 200);
    assert.deepEqual(
      byAlias.body.data.map((i) => i.normalizedName),
      ["turmeric powder"]
    );

    // Search combined with category filter and explicit sort override
    const filtered = await getJson(
      baseUrl,
      "/api/v1/ingredients/search?q=yellow&category=spice"
    );
    assert.equal(filtered.status, 200);
    assert.deepEqual(
      filtered.body.data.map((i) => i.normalizedName),
      ["turmeric powder"]
    );

    const sortedByName = await getJson(
      baseUrl,
      "/api/v1/ingredients/search?q=yellow&sort=name"
    );
    assert.equal(sortedByName.status, 200);
    assert.deepEqual(
      sortedByName.body.data.map((i) => i.normalizedName),
      ["turmeric powder", "yellow onion"]
    );
  });

  it("returns sanitized ingredient details including plain unitConversions and supportedUnits", async () => {
    const potato = byName.get("potato");
    const res = await getJson(baseUrl, `/api/v1/ingredients/${potato._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal("_id" in res.body.data, false);
    assert.equal("__v" in res.body.data, false);
    assert.equal(res.body.data.id, String(potato._id));
    assert.equal(res.body.data.normalizedName, "potato");
    assert.deepEqual(res.body.data.unitConversions, {
      small: 1,
      medium: 1,
      large: 1,
    });
    assert.deepEqual(res.body.data.supportedUnits, [
      "large",
      "medium",
      "piece",
      "small",
      "whole",
    ]);
    assert.ok(res.body.data.createdAt);
    assert.ok(res.body.data.updatedAt);
  });

  it("returns 400 INVALID_RESOURCE_ID for malformed IDs and 404 INGREDIENT_NOT_FOUND for missing IDs", async () => {
    for (const badId of ["not-an-id", "123456789012", `${"a".repeat(25)}`]) {
      const res = await getJson(baseUrl, `/api/v1/ingredients/${badId}`);
      assert.equal(res.status, 400, `Expected 400 for "${badId}"`);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "INVALID_RESOURCE_ID");
    }

    const missingId = new mongoose.Types.ObjectId().toHexString();
    const missing = await getJson(baseUrl, `/api/v1/ingredients/${missingId}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.success, false);
    assert.equal(missing.body.code, "INGREDIENT_NOT_FOUND");
  });

  it("rejects invalid query parameters and unknown fields with 400 VALIDATION_ERROR", async () => {
    for (const pathname of [
      "/api/v1/ingredients?category=bakery",
      "/api/v1/ingredients?sort=oldest",
      "/api/v1/ingredients?page=0",
      "/api/v1/ingredients?limit=51",
      "/api/v1/ingredients?unknown=1",
      "/api/v1/ingredients/search",
      "/api/v1/ingredients/search?q=",
      `/api/v1/ingredients/search?q=${"a".repeat(81)}`,
      "/api/v1/ingredients/search?q=onion&extra=1",
    ]) {
      const res = await getJson(baseUrl, pathname);
      assert.equal(res.status, 400, `Expected 400 for ${pathname}`);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "VALIDATION_ERROR");
      assert.ok(Array.isArray(res.body.errors) && res.body.errors.length > 0);
    }
  });

  it("forwards unexpected database failures to the centralized error handler", async () => {
    const originalFind = Ingredient.find;
    const originalError = console.error;
    Ingredient.find = () => {
      throw new Error("Simulated ingredient DB failure");
    };
    console.error = () => {};

    try {
      const res = await getJson(baseUrl, "/api/v1/ingredients");
      assert.equal(res.status, 500);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "INTERNAL_SERVER_ERROR");
      assert.equal(
        res.body.message.includes("Simulated ingredient DB failure"),
        false
      );
    } finally {
      Ingredient.find = originalFind;
      console.error = originalError;
    }
  });
});
