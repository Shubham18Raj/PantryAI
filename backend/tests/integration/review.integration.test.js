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
const Review = require("../../src/models/Review");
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
    name,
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
    description: "A simple test dish prepared for Reviews integration testing.",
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

describe("Reviews API & Account Cleanup Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let userC;
  let recipe1;
  let recipe2;
  let draftRecipe;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    await connectDB();
    assert.equal(mongoose.connection.name, "pantryai_test");
    await Promise.all([
      User.syncIndexes(),
      Recipe.syncIndexes(),
      Review.syncIndexes(),
    ]);
    server = await startServer(app);
    baseUrl = server.baseUrl;

    await Promise.all([
      Review.deleteMany({}),
      Recipe.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);

    // Register users once to stay well inside authRegisterLimiter
    userA = await registerUser(baseUrl, "Alice Cook", "alice.rev@example.com");
    userB = await registerUser(baseUrl, "Bob Chef", "bob.rev@example.com");
    userC = await registerUser(baseUrl, "Cara Baker", "cara.rev@example.com");
  });

  after(async () => {
    await Promise.all([
      Review.deleteMany({}),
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
    await Promise.all([Review.deleteMany({}), Recipe.deleteMany({})]);
    recipe1 = await Recipe.create(buildRecipe({ slug: "rev-recipe-1", name: "First Dish" }));
    recipe2 = await Recipe.create(buildRecipe({ slug: "rev-recipe-2", name: "Second Dish" }));
    draftRecipe = await Recipe.create(
      buildRecipe({ slug: "rev-draft", name: "Draft Dish", isPublished: false })
    );
  });

  it("returns empty summary for published recipe with zero reviews and 404 for missing/unpublished recipes", async () => {
    const emptyRes = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${recipe1._id}`
    );
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(emptyRes.body.data, {
      summary: { averageRating: null, reviewCount: 0 },
      reviews: [],
    });
    assert.deepEqual(emptyRes.body.meta, {
      page: 1,
      limit: 12,
      total: 0,
      totalPages: 0,
    });

    const missingId = String(new mongoose.Types.ObjectId());
    const missingRes = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${missingId}`
    );
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.body.code, "RECIPE_NOT_FOUND");

    const draftRes = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${draftRecipe._id}`
    );
    assert.equal(draftRes.status, 404);
    assert.equal(draftRes.body.code, "RECIPE_NOT_FOUND");
  });

  it("requires authentication for private review endpoints", async () => {
    const rid = String(recipe1._id);
    const fakeReviewId = String(new mongoose.Types.ObjectId());

    for (const [method, url, body] of [
      ["GET", `/api/v1/reviews/recipe/${rid}/me`, undefined],
      ["POST", `/api/v1/reviews/recipe/${rid}`, { rating: 5 }],
      ["PATCH", `/api/v1/reviews/${fakeReviewId}`, { rating: 4 }],
      ["DELETE", `/api/v1/reviews/${fakeReviewId}`, undefined],
    ]) {
      const res = await apiRequest(baseUrl, url, { method, body });
      assert.equal(res.status, 401, `${method} ${url} should require auth`);
      assert.equal(res.body.code, "AUTHENTICATION_REQUIRED");
    }
  });

  it("creates reviews, rejects mass assignment and duplicate/concurrent submissions with 409", async () => {
    const rid = String(recipe1._id);

    const massAssign = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { rating: 5, userId: userB.id },
    });
    assert.equal(massAssign.status, 400);
    assert.equal(massAssign.body.code, "VALIDATION_ERROR");

    const draftPost = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${draftRecipe._id}`,
      { method: "POST", token: userA.token, body: { rating: 4 } }
    );
    assert.equal(draftPost.status, 404);
    assert.equal(draftPost.body.code, "RECIPE_NOT_FOUND");

    const created = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { rating: 5, comment: "  Loved this dish!  " },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.rating, 5);
    assert.equal(created.body.data.comment, "Loved this dish!");
    assert.equal("userId" in created.body.data, false);
    assert.equal("__v" in created.body.data, false);

    // Sequential duplicate
    const dup = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { rating: 3 },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "REVIEW_ALREADY_EXISTS");

    // Concurrent duplicate submission against unique compound index
    const rid2 = String(recipe2._id);
    const [r1, r2] = await Promise.all([
      apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid2}`, {
        method: "POST",
        token: userA.token,
        body: { rating: 4 },
      }),
      apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid2}`, {
        method: "POST",
        token: userA.token,
        body: { rating: 5 },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    assert.equal(conflict.body.code, "REVIEW_ALREADY_EXISTS");
    assert.equal(
      await Review.countDocuments({ userId: userA.id, recipeId: rid2 }),
      1
    );
  });

  it("lists reviews with pagination, all four sort modes, rounded averageRating, and author privacy", async () => {
    const rid = String(recipe1._id);
    const t1 = new Date("2026-12-01T10:00:00.000Z");
    const t2 = new Date("2026-12-02T10:00:00.000Z");
    const t3 = new Date("2026-12-03T10:00:00.000Z");

    await Review.collection.insertMany([
      {
        userId: new mongoose.Types.ObjectId(userA.id),
        recipeId: recipe1._id,
        rating: 5,
        comment: "Awesome",
        createdAt: t1,
        updatedAt: t1,
      },
      {
        userId: new mongoose.Types.ObjectId(userB.id),
        recipeId: recipe1._id,
        rating: 4,
        comment: "Very good",
        createdAt: t2,
        updatedAt: t2,
      },
      {
        userId: new mongoose.Types.ObjectId(userC.id),
        recipeId: recipe1._id,
        rating: 4,
        comment: null,
        createdAt: t3,
        updatedAt: t3,
      },
    ]);

    // (5 + 4 + 4) / 3 = 4.3333... -> rounded to 4.33
    const newest = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}?page=1&limit=2&sort=newest`
    );
    assert.equal(newest.status, 200);
    assert.deepEqual(newest.body.data.summary, {
      averageRating: 4.33,
      reviewCount: 3,
    });
    assert.deepEqual(newest.body.meta, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });
    assert.deepEqual(
      newest.body.data.reviews.map((r) => r.author.name),
      ["Cara Baker", "Bob Chef"]
    );

    // Author privacy: only { name } exposed, no email/role/userId
    for (const review of newest.body.data.reviews) {
      assert.deepEqual(Object.keys(review.author), ["name"]);
      assert.equal("userId" in review, false);
      assert.equal("email" in review.author, false);
      assert.equal("role" in review.author, false);
      assert.equal("__v" in review, false);
    }

    const oldest = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}?sort=oldest`
    );
    assert.deepEqual(
      oldest.body.data.reviews.map((r) => r.author.name),
      ["Alice Cook", "Bob Chef", "Cara Baker"]
    );

    const highest = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}?sort=highest`
    );
    assert.deepEqual(
      highest.body.data.reviews.map((r) => `${r.rating}:${r.author.name}`),
      ["5:Alice Cook", "4:Cara Baker", "4:Bob Chef"]
    );

    const lowest = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}?sort=lowest`
    );
    assert.deepEqual(
      lowest.body.data.reviews.map((r) => `${r.rating}:${r.author.name}`),
      ["4:Cara Baker", "4:Bob Chef", "5:Alice Cook"]
    );
  });

  it("supports current-user review lookup, partial PATCH updates, owner-only enforcement, and unpublished recipe edits/deletes", async () => {
    const rid = String(recipe1._id);

    const noneRes = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}/me`,
      { token: userA.token }
    );
    assert.equal(noneRes.status, 200);
    assert.equal(noneRes.body.data, null);

    const created = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { rating: 3, comment: "Original comment" },
    });
    const reviewId = created.body.data.id;

    // Cross-user /me isolation
    const otherMe = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}/me`,
      { token: userB.token }
    );
    assert.equal(otherMe.status, 200);
    assert.equal(otherMe.body.data, null);

    // Reject empty and invalid PATCH bodies
    const emptyPatch = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "PATCH",
      token: userA.token,
      body: {},
    });
    assert.equal(emptyPatch.status, 400);
    assert.equal(emptyPatch.body.code, "VALIDATION_ERROR");

    // Cross-user PATCH and DELETE must return 404
    const crossPatch = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "PATCH",
      token: userB.token,
      body: { rating: 1 },
    });
    assert.equal(crossPatch.status, 404);
    assert.equal(crossPatch.body.code, "REVIEW_NOT_FOUND");

    const crossDel = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "DELETE",
      token: userB.token,
    });
    assert.equal(crossDel.status, 404);
    assert.equal(crossDel.body.code, "REVIEW_NOT_FOUND");

    // PATCH rating only preserves comment
    const patchRating = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "PATCH",
      token: userA.token,
      body: { rating: 5 },
    });
    assert.equal(patchRating.status, 200);
    assert.equal(patchRating.body.data.rating, 5);
    assert.equal(patchRating.body.data.comment, "Original comment");

    // PATCH comment only preserves rating
    const patchComment = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "PATCH",
      token: userA.token,
      body: { comment: "  " },
    });
    assert.equal(patchComment.status, 200);
    assert.equal(patchComment.body.data.rating, 5);
    assert.equal(patchComment.body.data.comment, null);

    // Unpublish recipe: owner can still view /me, PATCH both fields, and DELETE
    await Recipe.updateOne({ _id: recipe1._id }, { $set: { isPublished: false } });

    const ownUnpub = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${rid}/me`,
      { token: userA.token }
    );
    assert.equal(ownUnpub.status, 200);
    assert.equal(ownUnpub.body.data.id, reviewId);

    const patchBoth = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "PATCH",
      token: userA.token,
      body: { rating: 2, comment: "Updated after unpublish" },
    });
    assert.equal(patchBoth.status, 200);
    assert.equal(patchBoth.body.data.rating, 2);
    assert.equal(patchBoth.body.data.comment, "Updated after unpublish");

    const ownerDel = await apiRequest(baseUrl, `/api/v1/reviews/${reviewId}`, {
      method: "DELETE",
      token: userA.token,
    });
    assert.equal(ownerDel.status, 200);
    assert.deepEqual(ownerDel.body.data, { id: reviewId, recipeId: rid });
  });

  it("rejects invalid ObjectIds and invalid query params cleanly", async () => {
    const badListId = await apiRequest(
      baseUrl,
      "/api/v1/reviews/recipe/not-an-id"
    );
    assert.equal(badListId.status, 400);
    assert.equal(badListId.body.code, "INVALID_RESOURCE_ID");

    const badSort = await apiRequest(
      baseUrl,
      `/api/v1/reviews/recipe/${recipe1._id}?sort=trending`
    );
    assert.equal(badSort.status, 400);
    assert.equal(badSort.body.code, "VALIDATION_ERROR");

    const badPatchId = await apiRequest(baseUrl, "/api/v1/reviews/bad-id", {
      method: "PATCH",
      token: userA.token,
      body: { rating: 4 },
    });
    assert.equal(badPatchId.status, 400);
    assert.equal(badPatchId.body.code, "INVALID_RESOURCE_ID");
  });

  it("registers reviews in DEPENDENT_CLEANUP_STEPS, cleans up on account deletion, and updates rating aggregation", async () => {
    const stepNames = DEPENDENT_CLEANUP_STEPS.map((step) => step.name);
    assert.ok(stepNames.includes("favorites"));
    assert.ok(stepNames.includes("reviews"));
    assert.ok(stepNames.indexOf("reviews") > stepNames.indexOf("favorites"));

    const rid = String(recipe1._id);
    await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userA.token,
      body: { rating: 5, comment: "Amazing!" },
    });
    await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`, {
      method: "POST",
      token: userB.token,
      body: { rating: 1, comment: "Not for me." },
    });

    const beforeDel = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`);
    assert.deepEqual(beforeDel.body.data.summary, {
      averageRating: 3,
      reviewCount: 2,
    });

    // Delete userA's account
    const delAccount = await apiRequest(baseUrl, "/api/v1/auth/me", {
      method: "DELETE",
      token: userA.token,
      body: { password: userA.password },
    });
    assert.equal(delAccount.status, 200);

    assert.equal(await Review.countDocuments({ userId: userA.id }), 0);
    assert.equal(await Review.countDocuments({ userId: userB.id }), 1);
    assert.ok(await Recipe.exists({ _id: recipe1._id }));

    const afterDel = await apiRequest(baseUrl, `/api/v1/reviews/recipe/${rid}`);
    assert.deepEqual(afterDel.body.data.summary, {
      averageRating: 1,
      reviewCount: 1,
    });
  });
});
