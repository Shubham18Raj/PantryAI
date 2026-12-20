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
const Recipe = require("../../src/models/Recipe");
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

function makeFixtureRecipes(adminId) {
  const baseTime = new Date("2026-12-01T10:00:00.000Z").getTime();
  const at = (minutes) => new Date(baseTime + minutes * 60 * 1000);

  return [
    {
      slug: "vegan-chana-pulao",
      name: "Vegan Chana Pulao",
      description: "Fragrant basmati rice simmered with chickpeas and warm spices.",
      category: "dinner",
      cuisine: "indian",
      difficulty: "easy",
      prepTime: 10,
      cookingTime: 20,
      servings: 3,
      dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free", "nut-free"],
      allergens: [],
      ingredients: [
        { name: "basmati rice", quantity: 1, unit: "cup", required: true },
        { name: "chickpeas", quantity: 1, unit: "cup", required: true },
      ],
      instructions: ["Simmer rice and chickpeas with whole spices until tender."],
      nutrition: {
        perServing: true,
        calories: 320,
        protein: 10,
        carbohydrates: 56,
        fat: 6,
        source: "PantryAI estimate",
      },
      imageUrl: null,
      source: {
        name: "PantryAI Curated",
        url: null,
        license: "original",
        attribution: "Authored for integration tests.",
      },
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(10),
      updatedAt: at(10),
    },
    {
      slug: "vegetarian-paneer-curry",
      name: "Vegetarian Paneer Curry",
      description: "Rich tomato curry with cubes of soft paneer and cream.",
      category: "dinner",
      cuisine: "indian",
      difficulty: "medium",
      prepTime: 15,
      cookingTime: 35,
      servings: 4,
      dietaryTags: ["vegetarian", "gluten-free", "nut-free"],
      allergens: ["dairy"],
      ingredients: [{ name: "paneer", quantity: 250, unit: "g", required: true }],
      instructions: ["Simmer tomato gravy and fold in cubed paneer."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(20),
      updatedAt: at(20),
    },
    {
      slug: "masala-egg-scramble",
      name: "Masala Egg Scramble",
      description: "Spiced scrambled eggs cooked with onion, tomato, and saffron rice on the side.",
      category: "breakfast",
      cuisine: "indian",
      difficulty: "easy",
      prepTime: 5,
      cookingTime: 10,
      servings: 2,
      dietaryTags: ["eggetarian", "dairy-free", "gluten-free", "nut-free"],
      allergens: ["eggs"],
      ingredients: [{ name: "eggs", quantity: 3, unit: "large", required: true }],
      instructions: ["Whisk eggs and scramble gently with spiced vegetables."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(30),
      updatedAt: at(30),
    },
    {
      slug: "lemon-garlic-salmon",
      name: "Lemon Garlic Salmon",
      description: "Crisp pan-seared salmon finished with butter and bright lemon.",
      category: "dinner",
      cuisine: "european",
      difficulty: "hard",
      prepTime: 10,
      cookingTime: 15,
      servings: 2,
      dietaryTags: ["non-vegetarian", "gluten-free", "nut-free"],
      allergens: ["fish", "dairy"],
      ingredients: [{ name: "salmon", quantity: 2, unit: "fillet", required: true }],
      instructions: ["Sear salmon skin-side down and baste with garlic butter."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(40),
      updatedAt: at(40),
    },
    {
      slug: "peanut-sesame-noodles",
      name: "Peanut Sesame Noodles",
      description: "Chilled wheat noodles tossed in creamy peanut sauce and toasted sesame oil.",
      category: "lunch",
      cuisine: "asian",
      difficulty: "easy",
      prepTime: 10,
      cookingTime: 12,
      servings: 2,
      dietaryTags: ["vegan", "vegetarian", "dairy-free"],
      allergens: ["gluten", "peanuts", "sesame"],
      ingredients: [
        { name: "wheat noodles", quantity: 200, unit: "g", required: true },
        { name: "peanut butter", quantity: 3, unit: "tbsp", required: true },
      ],
      instructions: ["Boil noodles, rinse cool, and toss with peanut sesame sauce."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(50),
      updatedAt: at(50),
    },
    {
      slug: "almond-cardamom-rice",
      name: "Almond Cardamom Rice",
      description: "Sweet aromatic pudding with slow-cooked grains and sliced almonds.",
      category: "dessert",
      cuisine: "indian",
      difficulty: "medium",
      prepTime: 10,
      cookingTime: 40,
      servings: 4,
      dietaryTags: ["vegetarian", "gluten-free"],
      allergens: ["dairy", "tree-nuts"],
      ingredients: [{ name: "milk", quantity: 4, unit: "cup", required: true }],
      instructions: ["Simmer grains in milk with cardamom and sliced almonds."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: true,
      isPublished: true,
      createdAt: at(60),
      updatedAt: at(60),
    },
    {
      slug: "secret-unpublished-rice",
      name: "Secret Unpublished Rice",
      description: "Draft rice recipe that must never be exposed on public routes.",
      category: "dinner",
      cuisine: "indian",
      difficulty: "easy",
      prepTime: 5,
      cookingTime: 5,
      servings: 1,
      dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free", "nut-free"],
      allergens: [],
      ingredients: [{ name: "rice", quantity: 1, unit: "cup", required: true }],
      instructions: ["Do not publish this draft recipe yet."],
      nutrition: null,
      imageUrl: null,
      source: null,
      createdBy: adminId,
      isCurated: false,
      isPublished: false,
      createdAt: at(70),
      updatedAt: at(70),
    },
  ];
}

function assertSanitizedPublicFields(recipe) {
  assert.equal("createdBy" in recipe, false, "createdBy must not be exposed");
  assert.equal("__v" in recipe, false, "__v must not be exposed");
  assert.equal("_id" in recipe, false, "_id should be mapped to id");
  assert.equal("isPublished" in recipe, false, "isPublished must not be exposed");
  assert.equal("score" in recipe, false, "textScore metadata must not be exposed");
  assert.equal(typeof recipe.id, "string");
  assert.match(recipe.id, /^[a-f0-9]{24}$/);
}

describe("Recipe API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let adminId;
  let insertedBySlug;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    assert.match(
      config.mongodbTestUri,
      /\/pantryai_test(\?|$)/,
      "Refusing to run integration tests against a non-test database"
    );
    await connectDB();
    await Recipe.syncIndexes();
    server = await startServer(app);
    baseUrl = server.baseUrl;
  });

  beforeEach(async () => {
    await Recipe.deleteMany({});
    adminId = new mongoose.Types.ObjectId();
    const docs = await Recipe.insertMany(makeFixtureRecipes(adminId));
    insertedBySlug = new Map(docs.map((doc) => [doc.slug, doc]));
  });

  after(async () => {
    await Recipe.deleteMany({});
    if (server) {
      await server.close();
    }
    await mongoose.disconnect().catch(() => {});
  });

  it("lists published recipes publicly without authentication and paginates accurately", async () => {
    const page1 = await getJson(baseUrl, "/api/v1/recipes?page=1&limit=2");
    assert.equal(page1.status, 200);
    assert.equal(page1.body.success, true);
    assert.equal(page1.body.data.length, 2);
    assert.deepEqual(page1.body.meta, {
      page: 1,
      limit: 2,
      total: 6, // excludes secret-unpublished-rice
      totalPages: 3,
    });
    // Default sort is newest first
    assert.deepEqual(
      page1.body.data.map((r) => r.slug),
      ["almond-cardamom-rice", "peanut-sesame-noodles"]
    );
    page1.body.data.forEach(assertSanitizedPublicFields);

    const page3 = await getJson(baseUrl, "/api/v1/recipes?page=3&limit=2");
    assert.equal(page3.status, 200);
    assert.deepEqual(
      page3.body.data.map((r) => r.slug),
      ["vegetarian-paneer-curry", "vegan-chana-pulao"]
    );

    const beyondEnd = await getJson(baseUrl, "/api/v1/recipes?page=5&limit=2");
    assert.equal(beyondEnd.status, 200);
    assert.deepEqual(beyondEnd.body.data, []);
    assert.equal(beyondEnd.body.meta.total, 6);
    assert.equal(beyondEnd.body.meta.totalPages, 3);
  });

  it("returns empty list with totalPages=0 when no recipes match", async () => {
    const res = await getJson(baseUrl, "/api/v1/recipes?cuisine=antarctican");
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.deepEqual(res.body.data, []);
    assert.deepEqual(res.body.meta, {
      page: 1,
      limit: 12,
      total: 0,
      totalPages: 0,
    });
  });

  it("filters by cuisine, category, difficulty, and maxCookingTime", async () => {
    const byCuisine = await getJson(baseUrl, "/api/v1/recipes?cuisine=INDIAN");
    assert.equal(byCuisine.status, 200);
    assert.equal(byCuisine.body.meta.total, 4);

    const byCategory = await getJson(baseUrl, "/api/v1/recipes?category=dinner");
    assert.equal(byCategory.status, 200);
    assert.deepEqual(
      byCategory.body.data.map((r) => r.slug).sort(),
      ["lemon-garlic-salmon", "vegan-chana-pulao", "vegetarian-paneer-curry"]
    );

    const byDifficulty = await getJson(baseUrl, "/api/v1/recipes?difficulty=hard");
    assert.equal(byDifficulty.status, 200);
    assert.deepEqual(
      byDifficulty.body.data.map((r) => r.slug),
      ["lemon-garlic-salmon"]
    );

    const byTime = await getJson(baseUrl, "/api/v1/recipes?maxCookingTime=15");
    assert.equal(byTime.status, 200);
    assert.deepEqual(
      byTime.body.data.map((r) => r.slug).sort(),
      ["lemon-garlic-salmon", "masala-egg-scramble", "peanut-sesame-noodles"]
    );
  });

  it("includes vegan recipes in vegetarian filter while keeping vegan and eggetarian exact", async () => {
    const vegetarian = await getJson(baseUrl, "/api/v1/recipes?diet=vegetarian");
    assert.equal(vegetarian.status, 200);
    assert.deepEqual(
      vegetarian.body.data.map((r) => r.slug).sort(),
      [
        "almond-cardamom-rice",
        "peanut-sesame-noodles",
        "vegan-chana-pulao",
        "vegetarian-paneer-curry",
      ]
    );
    // Must never include eggetarian or non-vegetarian
    assert.equal(
      vegetarian.body.data.some((r) => r.slug === "masala-egg-scramble"),
      false
    );
    assert.equal(
      vegetarian.body.data.some((r) => r.slug === "lemon-garlic-salmon"),
      false
    );

    const vegan = await getJson(baseUrl, "/api/v1/recipes?diet=vegan");
    assert.equal(vegan.status, 200);
    // Must include only vegan, NOT vegetarian dairy dishes
    assert.deepEqual(
      vegan.body.data.map((r) => r.slug).sort(),
      ["peanut-sesame-noodles", "vegan-chana-pulao"]
    );

    const eggetarian = await getJson(baseUrl, "/api/v1/recipes?diet=eggetarian");
    assert.equal(eggetarian.status, 200);
    assert.deepEqual(
      eggetarian.body.data.map((r) => r.slug),
      ["masala-egg-scramble"]
    );

    const nonVeg = await getJson(baseUrl, "/api/v1/recipes?diet=non-vegetarian");
    assert.equal(nonVeg.status, 200);
    assert.deepEqual(
      nonVeg.body.data.map((r) => r.slug),
      ["lemon-garlic-salmon"]
    );
  });

  it("excludes recipes containing any requested allergen", async () => {
    const single = await getJson(baseUrl, "/api/v1/recipes?excludeAllergens=dairy");
    assert.equal(single.status, 200);
    assert.deepEqual(
      single.body.data.map((r) => r.slug).sort(),
      ["masala-egg-scramble", "peanut-sesame-noodles", "vegan-chana-pulao"]
    );

    const multiple = await getJson(
      baseUrl,
      "/api/v1/recipes?excludeAllergens=dairy,eggs,peanuts"
    );
    assert.equal(multiple.status, 200);
    assert.deepEqual(
      multiple.body.data.map((r) => r.slug),
      ["vegan-chana-pulao"]
    );
  });

  it("supports newest, cookingTime, and name sorting", async () => {
    const byCookTime = await getJson(baseUrl, "/api/v1/recipes?sort=cookingTime");
    assert.equal(byCookTime.status, 200);
    assert.deepEqual(
      byCookTime.body.data.map((r) => r.cookingTime),
      [10, 12, 15, 20, 35, 40]
    );

    const byName = await getJson(baseUrl, "/api/v1/recipes?sort=name");
    assert.equal(byName.status, 200);
    assert.deepEqual(
      byName.body.data.map((r) => r.name),
      [
        "Almond Cardamom Rice",
        "Lemon Garlic Salmon",
        "Masala Egg Scramble",
        "Peanut Sesame Noodles",
        "Vegan Chana Pulao",
        "Vegetarian Paneer Curry",
      ]
    );
  });

  it("searches published recipes with MongoDB $text, ranks name above description, and combines filters", async () => {
    // "rice" appears in name of almond-cardamom-rice (weight 5) and description of vegan-chana-pulao / masala-egg-scramble (weight 1).
    // secret-unpublished-rice must never appear.
    const ranked = await getJson(baseUrl, "/api/v1/recipes/search?q=rice");
    assert.equal(ranked.status, 200);
    assert.equal(ranked.body.success, true);
    assert.equal(ranked.body.data[0].slug, "almond-cardamom-rice");
    assert.equal(ranked.body.meta.total, 3);
    assert.equal(
      ranked.body.data.some((r) => r.slug === "secret-unpublished-rice"),
      false
    );
    ranked.body.data.forEach(assertSanitizedPublicFields);

    const combined = await getJson(
      baseUrl,
      "/api/v1/recipes/search?q=rice&diet=vegetarian&excludeAllergens=tree-nuts&limit=5&page=1"
    );
    assert.equal(combined.status, 200);
    assert.deepEqual(
      combined.body.data.map((r) => r.slug),
      ["vegan-chana-pulao"]
    );
    assert.deepEqual(combined.body.meta, {
      page: 1,
      limit: 5,
      total: 1,
      totalPages: 1,
    });

    const sortedByTime = await getJson(
      baseUrl,
      "/api/v1/recipes/search?q=rice&sort=cookingTime"
    );
    assert.equal(sortedByTime.status, 200);
    assert.deepEqual(
      sortedByTime.body.data.map((r) => r.slug),
      ["masala-egg-scramble", "vegan-chana-pulao", "almond-cardamom-rice"]
    );

    const explicitNewest = await getJson(
      baseUrl,
      "/api/v1/recipes/search?q=rice&sort=newest"
    );
    assert.equal(explicitNewest.status, 200);
    assert.deepEqual(
      explicitNewest.body.data.map((r) => r.slug),
      ["almond-cardamom-rice", "masala-egg-scramble", "vegan-chana-pulao"]
    );
  });

  it("rejects invalid query parameters with HTTP 400 VALIDATION_ERROR", async () => {
    const invalidPaths = [
      "/api/v1/recipes?page=0",
      "/api/v1/recipes?page=1001",
      "/api/v1/recipes?limit=51",
      "/api/v1/recipes?limit=abc",
      "/api/v1/recipes?diet=keto",
      "/api/v1/recipes?category=brunch",
      "/api/v1/recipes?difficulty=expert",
      "/api/v1/recipes?sort=oldest",
      "/api/v1/recipes?excludeAllergens=dairy,",
      "/api/v1/recipes?unknown=1",
      "/api/v1/recipes/search",
      "/api/v1/recipes/search?q=",
      `/api/v1/recipes/search?q=${"a".repeat(101)}`,
    ];

    for (const pathname of invalidPaths) {
      const res = await getJson(baseUrl, pathname);
      assert.equal(res.status, 400, `Expected 400 for ${pathname}`);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "VALIDATION_ERROR");
      assert.ok(Array.isArray(res.body.errors) && res.body.errors.length > 0);
    }
  });

  it("returns sanitized full details for a published recipe ID", async () => {
    const target = insertedBySlug.get("vegan-chana-pulao");
    const res = await getJson(baseUrl, `/api/v1/recipes/${target._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assertSanitizedPublicFields(res.body.data);
    assert.equal(res.body.data.slug, "vegan-chana-pulao");
    assert.equal(res.body.data.ingredients.length, 2);
    assert.equal(res.body.data.ingredients[0].ingredientId, null);
    assert.equal(res.body.data.ingredients[0].name, "basmati rice");
    assert.deepEqual(res.body.data.instructions, [
      "Simmer rice and chickpeas with whole spices until tender.",
    ]);
    assert.deepEqual(res.body.data.nutrition, {
      perServing: true,
      calories: 320,
      protein: 10,
      carbohydrates: 56,
      fat: 6,
      source: "PantryAI estimate",
    });
    assert.deepEqual(res.body.data.source, {
      name: "PantryAI Curated",
      url: null,
      license: "original",
      attribution: "Authored for integration tests.",
    });
    assert.ok(res.body.data.updatedAt);
  });

  it("returns 400 INVALID_RESOURCE_ID for malformed IDs and 404 RECIPE_NOT_FOUND for missing or unpublished IDs", async () => {
    for (const badId of ["not-an-id", "123456789012", `${"a".repeat(25)}`]) {
      const res = await getJson(baseUrl, `/api/v1/recipes/${badId}`);
      assert.equal(res.status, 400, `Expected 400 for ID "${badId}"`);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "INVALID_RESOURCE_ID");
    }

    const missingId = new mongoose.Types.ObjectId().toHexString();
    const missing = await getJson(baseUrl, `/api/v1/recipes/${missingId}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.success, false);
    assert.equal(missing.body.code, "RECIPE_NOT_FOUND");

    const unpublished = insertedBySlug.get("secret-unpublished-rice");
    const hidden = await getJson(baseUrl, `/api/v1/recipes/${unpublished._id}`);
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body.success, false);
    assert.equal(hidden.body.code, "RECIPE_NOT_FOUND");
  });

  it("forwards unexpected database errors to the centralized error handler", async () => {
    const originalFind = Recipe.find;
    const originalError = console.error;
    Recipe.find = () => {
      throw new Error("Simulated database read failure");
    };
    console.error = () => {};

    try {
      const res = await getJson(baseUrl, "/api/v1/recipes");
      assert.equal(res.status, 500);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, "INTERNAL_SERVER_ERROR");
      assert.equal(res.body.stack, undefined);
      assert.equal(
        res.body.message.includes("Simulated database read failure"),
        false
      );
    } finally {
      Recipe.find = originalFind;
      console.error = originalError;
    }
  });
});
