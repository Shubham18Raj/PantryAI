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

async function apiRequest(
  baseUrl,
  pathname,
  { method = "GET", body, token } = {}
) {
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
  assert.equal(res.status, 201, `Failed registering ${email}: ${JSON.stringify(res.body)}`);
  return {
    id: res.body.data.user.id,
    email,
    password,
    token: res.body.data.accessToken,
  };
}

function assertSanitizedPantryItem(item) {
  assert.equal("userId" in item, false, "userId must not be exposed");
  assert.equal("_id" in item, false, "_id must be mapped to id");
  assert.equal("__v" in item, false, "__v must not be exposed");
  assert.equal(typeof item.id, "string");
  assert.match(item.id, /^[a-f0-9]{24}$/);
  assert.ok(item.ingredient && typeof item.ingredient.id === "string");
  assert.equal("_id" in item.ingredient, false);
  assert.equal("__v" in item.ingredient, false);
}

describe("Pantry API & Account Cleanup Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let flour;
  let milk;
  let potato;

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
    ]);
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      Ingredient.deleteMany({}),
      PantryItem.deleteMany({}),
    ]);

    server = await startServer(app);
    baseUrl = server.baseUrl;

    userA = await registerUser(baseUrl, "User A", "pantry-a@example.com");
    userB = await registerUser(baseUrl, "User B", "pantry-b@example.com");
  });

  beforeEach(async () => {
    await Promise.all([PantryItem.deleteMany({}), Ingredient.deleteMany({})]);

    [flour, milk, potato] = await Ingredient.insertMany([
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
    ]);
  });

  after(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    if (server) {
      await server.close();
    }
    await mongoose.disconnect().catch(() => {});
  });

  it("rejects all unauthenticated pantry requests with 401", async () => {
    const dummyId = new mongoose.Types.ObjectId().toHexString();
    const checks = [
      { method: "GET", path: "/api/v1/pantry" },
      { method: "GET", path: "/api/v1/pantry/expiring" },
      { method: "GET", path: `/api/v1/pantry/${dummyId}` },
      {
        method: "POST",
        path: "/api/v1/pantry",
        body: { ingredientId: String(flour._id), quantity: 1, unit: "kg" },
      },
      { method: "PATCH", path: `/api/v1/pantry/${dummyId}`, body: { quantity: 2 } },
      { method: "DELETE", path: `/api/v1/pantry/${dummyId}` },
    ];

    for (const c of checks) {
      const res = await apiRequest(baseUrl, c.path, {
        method: c.method,
        body: c.body,
      });
      assert.equal(res.status, 401, `Expected 401 for ${c.method} ${c.path}`);
      assert.equal(res.body.success, false);
    }
  });

  it("supports authenticated CRUD, sanitization, computed status, and does not persist computed fields", async () => {
    const expiry = isoDaysFromToday(5);
    const created = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: {
        ingredientId: String(flour._id),
        quantity: 0.5,
        unit: "KG",
        expiryDate: expiry,
        lowStockThreshold: 0.5,
        notes: "Top shelf",
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assertSanitizedPantryItem(created.body.data);
    assert.equal(created.body.data.unit, "kg");
    assert.equal(created.body.data.daysRemaining, 5);
    assert.equal(created.body.data.expiryStatus, "expiring_soon");
    assert.equal(created.body.data.isLowStock, true);

    const rawDoc = await PantryItem.findById(created.body.data.id).lean();
    assert.equal("daysRemaining" in rawDoc, false);
    assert.equal("expiryStatus" in rawDoc, false);
    assert.equal("isLowStock" in rawDoc, false);

    const fetched = await apiRequest(
      baseUrl,
      `/api/v1/pantry/${created.body.data.id}`,
      { token: userA.token }
    );
    assert.equal(fetched.status, 200);
    assertSanitizedPantryItem(fetched.body.data);
    assert.equal(fetched.body.data.notes, "Top shelf");

    const updated = await apiRequest(
      baseUrl,
      `/api/v1/pantry/${created.body.data.id}`,
      {
        method: "PATCH",
        token: userA.token,
        body: { quantity: 2, notes: null, expiryDate: null, lowStockThreshold: null },
      }
    );
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.quantity, 2);
    assert.equal(updated.body.data.notes, null);
    assert.equal(updated.body.data.expiryDate, null);
    assert.equal(updated.body.data.daysRemaining, null);
    assert.equal(updated.body.data.expiryStatus, "no_expiry");
    assert.equal(updated.body.data.lowStockThreshold, null);
    assert.equal(updated.body.data.isLowStock, false);

    const deleted = await apiRequest(
      baseUrl,
      `/api/v1/pantry/${created.body.data.id}`,
      { method: "DELETE", token: userA.token }
    );
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.data.deleted, true);

    const afterDelete = await apiRequest(
      baseUrl,
      `/api/v1/pantry/${created.body.data.id}`,
      { token: userA.token }
    );
    assert.equal(afterDelete.status, 404);
    assert.equal(afterDelete.body.code, "PANTRY_ITEM_NOT_FOUND");
  });

  it("prevents sequential and concurrent duplicate (userId, ingredientId) creation with 409", async () => {
    const payload = {
      ingredientId: String(potato._id),
      quantity: 4,
      unit: "piece",
    };

    const [r1, r2] = await Promise.all([
      apiRequest(baseUrl, "/api/v1/pantry", {
        method: "POST",
        token: userA.token,
        body: payload,
      }),
      apiRequest(baseUrl, "/api/v1/pantry", {
        method: "POST",
        token: userA.token,
        body: payload,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    assert.equal(conflict.body.code, "DUPLICATE_PANTRY_ITEM");

    const count = await PantryItem.countDocuments({
      userId: userA.id,
      ingredientId: potato._id,
    });
    assert.equal(count, 1);

    // Different user CAN add the same ingredient independently
    const userBCreate = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userB.token,
      body: payload,
    });
    assert.equal(userBCreate.status, 201);
  });

  it("validates ingredient existence and deterministic unit compatibility", async () => {
    const missingIngId = new mongoose.Types.ObjectId().toHexString();
    const missing = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: missingIngId, quantity: 1, unit: "g" },
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "INGREDIENT_NOT_FOUND");

    // Cross-dimension cup -> mass flour without explicit override must fail
    const crossDim = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: String(flour._id), quantity: 1, unit: "cup" },
    });
    assert.equal(crossDim.status, 400);
    assert.equal(crossDim.body.code, "INVALID_UNIT");

    // Unknown unit must fail
    const unknown = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: String(milk._id), quantity: 1, unit: "splash" },
    });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.body.code, "INVALID_UNIT");

    // Explicit ingredient override ("medium" on potato) must succeed
    const overrideOk = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: String(potato._id), quantity: 3, unit: "medium" },
    });
    assert.equal(overrideOk.status, 201);
    assert.equal(overrideOk.body.data.unit, "medium");
  });

  it("enforces strict ownership isolation, malformed ID handling, and rejects userId injection", async () => {
    const created = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: String(milk._id), quantity: 1, unit: "l" },
    });
    const itemId = created.body.data.id;

    // User B cannot see, read, update, or delete User A's item (404, no existence leak)
    const bList = await apiRequest(baseUrl, "/api/v1/pantry", { token: userB.token });
    assert.equal(bList.status, 200);
    assert.deepEqual(bList.body.data, []);

    const bGet = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      token: userB.token,
    });
    assert.equal(bGet.status, 404);
    assert.equal(bGet.body.code, "PANTRY_ITEM_NOT_FOUND");

    const bPatch = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      method: "PATCH",
      token: userB.token,
      body: { quantity: 5 },
    });
    assert.equal(bPatch.status, 404);
    assert.equal(bPatch.body.code, "PANTRY_ITEM_NOT_FOUND");

    const bDelete = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      method: "DELETE",
      token: userB.token,
    });
    assert.equal(bDelete.status, 404);
    assert.equal(bDelete.body.code, "PANTRY_ITEM_NOT_FOUND");

    // Malformed IDs return 400 INVALID_RESOURCE_ID
    const badGet = await apiRequest(baseUrl, "/api/v1/pantry/not-an-id", {
      token: userA.token,
    });
    assert.equal(badGet.status, 400);
    assert.equal(badGet.body.code, "INVALID_RESOURCE_ID");

    // Ownership field injection rejected
    for (const req of [
      {
        method: "POST",
        path: "/api/v1/pantry",
        body: {
          userId: userB.id,
          ingredientId: String(flour._id),
          quantity: 1,
          unit: "kg",
        },
      },
      {
        method: "PATCH",
        path: `/api/v1/pantry/${itemId}`,
        body: { userId: userB.id, quantity: 2 },
      },
      {
        method: "PATCH",
        path: `/api/v1/pantry/${itemId}`,
        body: { ingredientId: String(flour._id) },
      },
      { method: "GET", path: `/api/v1/pantry?userId=${userB.id}` },
      { method: "GET", path: `/api/v1/pantry/expiring?userId=${userB.id}` },
    ]) {
      const res = await apiRequest(baseUrl, req.path, {
        method: req.method,
        token: userA.token,
        body: req.body,
      });
      assert.equal(res.status, 400, `Expected 400 for ${req.method} ${req.path}`);
      assert.equal(res.body.code, "VALIDATION_ERROR");
    }
  });

  it("enforces unit-change lowStockThreshold requirement without silently reinterpreting thresholds", async () => {
    const created = await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: {
        ingredientId: String(flour._id),
        quantity: 2,
        unit: "kg",
        lowStockThreshold: 0.5,
      },
    });
    const itemId = created.body.data.id;

    // Changing unit without lowStockThreshold -> 400
    const missingThreshold = await apiRequest(
      baseUrl,
      `/api/v1/pantry/${itemId}`,
      {
        method: "PATCH",
        token: userA.token,
        body: { unit: "g", quantity: 2000 },
      }
    );
    assert.equal(missingThreshold.status, 400);
    assert.equal(missingThreshold.body.code, "LOW_STOCK_THRESHOLD_REQUIRED");

    // Same unit PATCH does NOT require lowStockThreshold
    const sameUnit = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      method: "PATCH",
      token: userA.token,
      body: { unit: "kg", quantity: 1.5 },
    });
    assert.equal(sameUnit.status, 200);
    assert.equal(sameUnit.body.data.lowStockThreshold, 0.5);

    // Changing unit WITH explicit numeric threshold succeeds
    const withThreshold = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      method: "PATCH",
      token: userA.token,
      body: { unit: "g", quantity: 1500, lowStockThreshold: 500 },
    });
    assert.equal(withThreshold.status, 200);
    assert.equal(withThreshold.body.data.unit, "g");
    assert.equal(withThreshold.body.data.lowStockThreshold, 500);

    // Changing unit WITH explicit null succeeds and clears threshold
    const withNull = await apiRequest(baseUrl, `/api/v1/pantry/${itemId}`, {
      method: "PATCH",
      token: userA.token,
      body: { unit: "kg", quantity: 1.5, lowStockThreshold: null },
    });
    assert.equal(withNull.status, 200);
    assert.equal(withNull.body.data.unit, "kg");
    assert.equal(withNull.body.data.lowStockThreshold, null);
    assert.equal(withNull.body.data.isLowStock, false);
  });

  it("filters by category, expiryStatus, lowStock, sorts deterministically, and handles expiring windows", async () => {
    // 1. Expired (yesterday) + low stock
    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: {
        ingredientId: String(milk._id),
        quantity: 0.25,
        unit: "l",
        expiryDate: isoDaysFromToday(-1),
        lowStockThreshold: 0.5,
      },
    });
    // 2. Expiring soon (exactly day 7) + not low stock
    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: {
        ingredientId: String(potato._id),
        quantity: 5,
        unit: "piece",
        expiryDate: isoDaysFromToday(7),
        lowStockThreshold: 2,
      },
    });
    // 3. No expiry + no threshold
    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: {
        ingredientId: String(flour._id),
        quantity: 1,
        unit: "kg",
        expiryDate: null,
        lowStockThreshold: null,
      },
    });

    const dairyOnly = await apiRequest(baseUrl, "/api/v1/pantry?category=DAIRY", {
      token: userA.token,
    });
    assert.equal(dairyOnly.status, 200);
    assert.deepEqual(
      dairyOnly.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk"]
    );

    const expired = await apiRequest(
      baseUrl,
      "/api/v1/pantry?expiryStatus=expired",
      { token: userA.token }
    );
    assert.deepEqual(
      expired.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk"]
    );
    assert.equal(expired.body.data[0].daysRemaining, -1);

    const soon = await apiRequest(
      baseUrl,
      "/api/v1/pantry?expiryStatus=expiring_soon",
      { token: userA.token }
    );
    assert.deepEqual(
      soon.body.data.map((i) => i.ingredient.normalizedName),
      ["potato"]
    );
    assert.equal(soon.body.data[0].daysRemaining, 7);

    const noExpiry = await apiRequest(
      baseUrl,
      "/api/v1/pantry?expiryStatus=no_expiry",
      { token: userA.token }
    );
    assert.deepEqual(
      noExpiry.body.data.map((i) => i.ingredient.normalizedName),
      ["all-purpose flour"]
    );

    const lowStock = await apiRequest(baseUrl, "/api/v1/pantry?lowStock=true", {
      token: userA.token,
    });
    assert.deepEqual(
      lowStock.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk"]
    );

    const notLowStock = await apiRequest(
      baseUrl,
      "/api/v1/pantry?lowStock=false&sort=name",
      { token: userA.token }
    );
    assert.deepEqual(
      notLowStock.body.data.map((i) => i.ingredient.normalizedName),
      ["all-purpose flour", "potato"]
    );

    // sort=expiry places null expiry last
    const byExpiry = await apiRequest(baseUrl, "/api/v1/pantry?sort=expiry", {
      token: userA.token,
    });
    assert.deepEqual(
      byExpiry.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk", "potato", "all-purpose flour"]
    );

    // /expiring with default days=7 includes expired (-1) and day 7, excludes no_expiry
    const expiring7 = await apiRequest(baseUrl, "/api/v1/pantry/expiring", {
      token: userA.token,
    });
    assert.equal(expiring7.status, 200);
    assert.equal(expiring7.body.meta.days, 7);
    assert.deepEqual(
      expiring7.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk", "potato"]
    );

    // /expiring?days=6 excludes day 7
    const expiring6 = await apiRequest(baseUrl, "/api/v1/pantry/expiring?days=6", {
      token: userA.token,
    });
    assert.equal(expiring6.status, 200);
    assert.deepEqual(
      expiring6.body.data.map((i) => i.ingredient.normalizedName),
      ["whole milk"]
    );
  });

  it("removes user's pantry items on account deletion and supports interrupted cleanup retry", async () => {
    const userC = await registerUser(baseUrl, "User C", "pantry-c@example.com");
    const userD = await registerUser(baseUrl, "User D", "pantry-d@example.com");

    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userA.token,
      body: { ingredientId: String(flour._id), quantity: 1, unit: "kg" },
    });
    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userC.token,
      body: { ingredientId: String(flour._id), quantity: 2, unit: "kg" },
    });
    await apiRequest(baseUrl, "/api/v1/pantry", {
      method: "POST",
      token: userD.token,
      body: { ingredientId: String(milk._id), quantity: 1, unit: "l" },
    });

    // Normal account deletion removes User C's pantry items only
    const delC = await apiRequest(baseUrl, "/api/v1/auth/me", {
      method: "DELETE",
      token: userC.token,
      body: { password: userC.password },
    });
    assert.equal(delC.status, 200);
    assert.equal(await PantryItem.countDocuments({ userId: userC.id }), 0);
    assert.equal(await PantryItem.countDocuments({ userId: userA.id }), 1);
    assert.equal(await Ingredient.countDocuments({}), 3);

    // Simulate interruption during pantry cleanup for User D, then recover
    const originalDeleteMany = PantryItem.deleteMany;
    const originalError = console.error;
    PantryItem.deleteMany = async () => {
      throw new Error("Simulated pantry cleanup outage");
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
      PantryItem.deleteMany = originalDeleteMany;
      console.error = originalError;
    }

    const stuckD = await User.findById(userD.id).lean();
    assert.equal(stuckD.accountStatus, "deleting");
    assert.equal(await PantryItem.countDocuments({ userId: userD.id }), 1);

    const retryResult = await cleanupDeletingAccount(userD.id);
    assert.equal(retryResult.status, "deleted");
    assert.equal(await PantryItem.countDocuments({ userId: userD.id }), 0);
    assert.equal(await User.findById(userD.id), null);
    assert.equal(await PantryItem.countDocuments({ userId: userA.id }), 1);
  });
});
