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
const Recipe = require("../../src/models/Recipe");
const Favorite = require("../../src/models/Favorite");
const {
  DEPENDENT_CLEANUP_STEPS,
} = require("../../src/services/accountCleanupService");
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

function buildRecipe(overrides = {}) {
  const slug = overrides.slug || `recipe-${crypto.randomBytes(4).toString("hex")}`;
  return {
    slug,
    name: overrides.name || "Test Dish",
    description: "A simple test dish prepared for Favorites integration testing.",
    category: "dinner",
    cuisine: "indian",
    difficulty: "easy",
    prepTime: 10,
    cookingTime: 20,
    servings: 2,
    dietaryTags: ["vegetarian"],
    allergens: [],
    ingredients: [
      {
        ingredientId: null,
        name: "potato",
        quantity: 200,
        unit: "g",
        notes: null,
        required: true,
      },
    ],
    instructions: ["Chop the potatoes and cook until tender."],
    isCurated: true,
    isPublished: true,
    ...overrides,
  };
}

describe("Favorites API & Account Cleanup Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let recipe1;
  let recipe2;
  let recipe3;
  let draftRecipe;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    await connectDB();
    assert.equal(mongoose.connection.name, "pantryai_test");
    await Promise.all([
      User.syncIndexes(),
      Recipe.syncIndexes(),
      Favorite.syncIndexes(),
    ]);
    server = await startServer(app);
    baseUrl = server.baseUrl;
    await Promise.all([
      Favorite.deleteMany({}),
      Recipe.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    userA = await registerUser(baseUrl, "User A", "fava@example.com");
    userB = await registerUser(baseUrl, "User B", "favb@example.com");
  });

  after(async () => {
    await Promise.all([
      Favorite.deleteMany({}),
      Recipe.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    await mongoose.disconnect();
    if (server) {
      await server.close();
    }
  });

  beforeEach(async () => {
    await Promise.all([
      Favorite.deleteMany({}),
      Recipe.deleteMany({}),
    ]);

    recipe1 = await Recipe.create(buildRecipe({ slug: "fav-recipe-1", name: "First Dish" }));
    recipe2 = await Recipe.create(buildRecipe({ slug: "fav-recipe-2", name: "Second Dish" }));
    recipe3 = await Recipe.create(buildRecipe({ slug: "fav-recipe-3", name: "Third Dish" }));
    draftRecipe = await Recipe.create(
      buildRecipe({ slug: "fav-draft", name: "Draft Dish", isPublished: false })
    );
  });

  it("requires authentication on all four favorite endpoints", async () => {
    const rid = String(recipe1._id);
    for (const [method, url] of [
      ["GET", "/api/v1/favorites"],
      ["GET", `/api/v1/favorites/${rid}`],
      ["POST", `/api/v1/favorites/${rid}`],
      ["DELETE", `/api/v1/favorites/${rid}`],
    ]) {
      const res = await apiRequest(baseUrl, url, { method });
      assert.equal(res.status, 401, `${method} ${url} should require auth`);
      assert.equal(res.body.code, "AUTHENTICATION_REQUIRED");
    }
  });

  it("adds a favorite, ignores body userId injection, rejects duplicates and concurrent duplicates with 409", async () => {
    const rid = String(recipe1._id);
    const created = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { userId: userB.id },
    });

    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.data.recipeId, rid);
    assert.ok(created.body.data.id);
    assert.ok(created.body.data.createdAt);
    assert.equal("userId" in created.body.data, false);
    assert.equal("__v" in created.body.data, false);

    // Confirm ownership is userA, never userB
    const stored = await Favorite.findById(created.body.data.id).lean();
    assert.equal(String(stored.userId), userA.id);

    // Sequential duplicate
    const dup = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "POST",
      token: userA.token,
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "FAVORITE_ALREADY_EXISTS");

    // Concurrent duplicate submission against unique compound index
    const rid2 = String(recipe2._id);
    const [r1, r2] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/favorites/${rid2}`, {
        method: "POST",
        token: userA.token,
      }),
      apiRequest(baseUrl, `/api/v1/favorites/${rid2}`, {
        method: "POST",
        token: userA.token,
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    assert.equal(conflict.body.code, "FAVORITE_ALREADY_EXISTS");
    assert.equal(
      await Favorite.countDocuments({ userId: userA.id, recipeId: rid2 }),
      1
    );
  });

  it("checks favorite status scoped to the authenticated user", async () => {
    const rid = String(recipe1._id);

    const beforeRes = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      token: userA.token,
    });
    assert.equal(beforeRes.status, 200);
    assert.deepEqual(beforeRes.body.data, {
      recipeId: rid,
      isFavorited: false,
      favoriteId: null,
      createdAt: null,
    });

    await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "POST",
      token: userA.token,
    });

    const userAStatus = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      token: userA.token,
    });
    assert.equal(userAStatus.status, 200);
    assert.equal(userAStatus.body.data.isFavorited, true);
    assert.ok(userAStatus.body.data.favoriteId);
    assert.ok(userAStatus.body.data.createdAt);
    assert.equal("userId" in userAStatus.body.data, false);

    // User B must still see isFavorited: false
    const userBStatus = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      token: userB.token,
    });
    assert.equal(userBStatus.status, 200);
    assert.equal(userBStatus.body.data.isFavorited, false);
  });

  it("lists favorites with pagination, newest/oldest sorting, and no sensitive fields", async () => {
    const t1 = new Date("2026-12-01T10:00:00.000Z");
    const t2 = new Date("2026-12-02T10:00:00.000Z");
    const t3 = new Date("2026-12-03T10:00:00.000Z");

    await Favorite.collection.insertMany([
      {
        userId: new mongoose.Types.ObjectId(userA.id),
        recipeId: recipe1._id,
        createdAt: t1,
      },
      {
        userId: new mongoose.Types.ObjectId(userA.id),
        recipeId: recipe2._id,
        createdAt: t2,
      },
      {
        userId: new mongoose.Types.ObjectId(userA.id),
        recipeId: recipe3._id,
        createdAt: t3,
      },
      {
        userId: new mongoose.Types.ObjectId(userB.id),
        recipeId: recipe1._id,
        createdAt: t3,
      },
    ]);

    const newest = await apiRequest(
      baseUrl,
      "/api/v1/favorites?page=1&limit=2&sort=newest",
      { token: userA.token }
    );
    assert.equal(newest.status, 200);
    assert.deepEqual(newest.body.meta, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      unavailableCount: 0,
    });
    assert.deepEqual(
      newest.body.data.map((item) => item.recipeId),
      [String(recipe3._id), String(recipe2._id)]
    );
    for (const item of newest.body.data) {
      assert.equal(item.isAvailable, true);
      assert.ok(item.recipe);
      assert.equal("userId" in item, false);
      assert.equal("__v" in item, false);
      assert.equal("createdBy" in item.recipe, false);
      assert.equal("__v" in item.recipe, false);
    }

    const oldest = await apiRequest(
      baseUrl,
      "/api/v1/favorites?page=1&limit=2&sort=oldest",
      { token: userA.token }
    );
    assert.equal(oldest.status, 200);
    assert.deepEqual(
      oldest.body.data.map((item) => item.recipeId),
      [String(recipe1._id), String(recipe2._id)]
    );
  });

  it("handles missing, unpublished, and deleted recipes safely", async () => {
    const missingId = String(new mongoose.Types.ObjectId());
    const addMissing = await apiRequest(baseUrl, `/api/v1/favorites/${missingId}`, {
      method: "POST",
      token: userA.token,
    });
    assert.equal(addMissing.status, 404);
    assert.equal(addMissing.body.code, "RECIPE_NOT_FOUND");

    const addDraft = await apiRequest(
      baseUrl,
      `/api/v1/favorites/${draftRecipe._id}`,
      { method: "POST", token: userA.token }
    );
    assert.equal(addDraft.status, 404);
    assert.equal(addDraft.body.code, "RECIPE_NOT_FOUND");

    // Save two published recipes, then unpublish one and delete the other
    await apiRequest(baseUrl, `/api/v1/favorites/${recipe1._id}`, {
      method: "POST",
      token: userA.token,
    });
    await apiRequest(baseUrl, `/api/v1/favorites/${recipe2._id}`, {
      method: "POST",
      token: userA.token,
    });

    await Recipe.updateOne({ _id: recipe1._id }, { $set: { isPublished: false } });
    await Recipe.deleteOne({ _id: recipe2._id });

    const listRes = await apiRequest(baseUrl, "/api/v1/favorites", {
      token: userA.token,
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.meta.total, 2);
    assert.equal(listRes.body.meta.unavailableCount, 2);
    for (const item of listRes.body.data) {
      assert.equal(item.isAvailable, false);
      assert.equal(item.recipe, null);
    }

    // Owner can still remove stale favorites
    const delUnpub = await apiRequest(
      baseUrl,
      `/api/v1/favorites/${recipe1._id}`,
      { method: "DELETE", token: userA.token }
    );
    assert.equal(delUnpub.status, 200);

    const delDeleted = await apiRequest(
      baseUrl,
      `/api/v1/favorites/${recipe2._id}`,
      { method: "DELETE", token: userA.token }
    );
    assert.equal(delDeleted.status, 200);
  });

  it("enforces owner-scoped deletion and rejects invalid IDs and query params", async () => {
    const badIdRes = await apiRequest(baseUrl, "/api/v1/favorites/not-an-id", {
      method: "POST",
      token: userA.token,
    });
    assert.equal(badIdRes.status, 400);
    assert.equal(badIdRes.body.code, "INVALID_RESOURCE_ID");

    const badQueryRes = await apiRequest(
      baseUrl,
      "/api/v1/favorites?limit=999",
      { token: userA.token }
    );
    assert.equal(badQueryRes.status, 400);
    assert.equal(badQueryRes.body.code, "VALIDATION_ERROR");

    const rid = String(recipe1._id);
    await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "POST",
      token: userA.token,
    });

    // User B cannot delete User A's favorite
    const crossDelete = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "DELETE",
      token: userB.token,
    });
    assert.equal(crossDelete.status, 404);
    assert.equal(crossDelete.body.code, "FAVORITE_NOT_FOUND");
    assert.equal(
      await Favorite.countDocuments({ userId: userA.id, recipeId: rid }),
      1
    );

    const ownerDelete = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "DELETE",
      token: userA.token,
    });
    assert.equal(ownerDelete.status, 200);
    assert.equal(ownerDelete.body.data.recipeId, rid);

    const repeatDelete = await apiRequest(baseUrl, `/api/v1/favorites/${rid}`, {
      method: "DELETE",
      token: userA.token,
    });
    assert.equal(repeatDelete.status, 404);
    assert.equal(repeatDelete.body.code, "FAVORITE_NOT_FOUND");
  });

  it("registers favorites in DEPENDENT_CLEANUP_STEPS and removes user favorites on account deletion", async () => {
    const stepNames = DEPENDENT_CLEANUP_STEPS.map((step) => step.name);
    assert.ok(stepNames.includes("favorites"));

    await apiRequest(baseUrl, `/api/v1/favorites/${recipe1._id}`, {
      method: "POST",
      token: userA.token,
    });
    await apiRequest(baseUrl, `/api/v1/favorites/${recipe1._id}`, {
      method: "POST",
      token: userB.token,
    });

    const delAccount = await apiRequest(baseUrl, "/api/v1/auth/me", {
      method: "DELETE",
      token: userA.token,
      body: { password: userA.password },
    });
    assert.equal(delAccount.status, 200);

    assert.equal(await Favorite.countDocuments({ userId: userA.id }), 0);
    assert.equal(await Favorite.countDocuments({ userId: userB.id }), 1);
    assert.ok(await Recipe.exists({ _id: recipe1._id }));
  });
});
