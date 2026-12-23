const { describe, it, before, after } = require("node:test");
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
const { toUtcStartOfDay } = require("../../src/utils/pantryStatus");
const app = require("../../src/app");

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysFromToday(delta) {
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

describe("Ingredient Substitution API Integration Tests (pantryai_test)", () => {
  let server;
  let baseUrl;
  let userA;
  let userB;
  let butter;
  let oliveOil;
  let vegetableOil;
  let mapleSyrup;
  let honey;
  let brownSugar;
  let peanutButter;
  let tahini;

  async function apiCall(pathname, { method = "GET", token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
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
    ]);

    server = await startServer(app);
    baseUrl = server.baseUrl;

    await Promise.all([
      PantryItem.deleteMany({}),
      Ingredient.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);

    const regA = await apiCall("/api/v1/auth/register", {
      method: "POST",
      body: {
        name: "Alice Pantry",
        email: "alice.ingsub@example.com",
        password: "StrongPassword123!",
      },
    });
    userA = { id: regA.body.data.user.id, token: regA.body.data.accessToken };

    const regB = await apiCall("/api/v1/auth/register", {
      method: "POST",
      body: {
        name: "Bob Pantry",
        email: "bob.ingsub@example.com",
        password: "StrongPassword123!",
      },
    });
    userB = { id: regB.body.data.user.id, token: regB.body.data.accessToken };

    butter = await Ingredient.create({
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
    vegetableOil = await Ingredient.create({
      name: "Vegetable Oil",
      category: "oil",
      aliases: ["neutral oil"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    mapleSyrup = await Ingredient.create({
      name: "Maple Syrup",
      category: "condiment",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    honey = await Ingredient.create({
      name: "Honey",
      category: "condiment",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    brownSugar = await Ingredient.create({
      name: "Brown Sugar",
      category: "other",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: [],
    });
    peanutButter = await Ingredient.create({
      name: "Natural Peanut Butter",
      category: "condiment",
      aliases: ["peanut butter"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["peanuts"],
    });
    tahini = await Ingredient.create({
      name: "Tahini",
      category: "condiment",
      aliases: ["sesame paste"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      allergens: ["sesame"],
    });

    // User A: expired olive oil ONLY (must report unavailable/hasExpiredOnly), fresh brown sugar
    await PantryItem.create({
      userId: userA.id,
      ingredientId: oliveOil._id,
      quantity: 250,
      unit: "ml",
      expiryDate: daysFromToday(-2),
      notes: "ALICE_EXPIRED_NOTE",
    });
    await PantryItem.create({
      userId: userA.id,
      ingredientId: brownSugar._id,
      quantity: 200,
      unit: "ml",
      expiryDate: daysFromToday(40),
      notes: "ALICE_SUGAR_NOTE",
    });
    // User B: fresh olive oil & vegetable oil — must NEVER leak to User A
    await PantryItem.create({
      userId: userB.id,
      ingredientId: oliveOil._id,
      quantity: 1000,
      unit: "ml",
      expiryDate: daysFromToday(60),
      notes: "BOB_OIL_NOTE",
    });
    await PantryItem.create({
      userId: userB.id,
      ingredientId: vegetableOil._id,
      quantity: 1000,
      unit: "ml",
      expiryDate: daysFromToday(60),
      notes: "BOB_VEG_NOTE",
    });
  });

  after(async () => {
    await Promise.all([
      PantryItem.deleteMany({}),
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

  it("returns deterministic standalone substitutions with expired-only exclusion, strict user isolation, zero writes, and zero PII/note leakage", async () => {
    const countsBefore = await Promise.all([
      PantryItem.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);

    const res = await apiCall(
      `/api/v1/ingredients/${butter._id}/substitutions?context=sauteing&quantity=2&unit=tbsp`,
      { token: userA.token }
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const olive = res.body.data.substitutes.find((s) => s.normalizedName === "olive oil");
    const veg = res.body.data.substitutes.find((s) => s.normalizedName === "vegetable oil");
    assert.ok(olive && veg);
    assert.equal(olive.pantry.status, "unavailable");
    assert.equal(olive.pantry.hasExpiredOnly, true);
    assert.equal(veg.pantry.status, "unavailable");
    assert.equal(veg.pantry.hasExpiredOnly, false);
    assert.equal(olive.suggestedQuantity.quantity, 1.5);
    assert.equal(olive.suggestedQuantity.unit, "tbsp");

    const serialized = JSON.stringify(res.body);
    for (const secret of [
      "ALICE_EXPIRED_NOTE",
      "BOB_OIL_NOTE",
      "BOB_VEG_NOTE",
      userA.id,
      userB.id,
      "alice.ingsub@example.com",
      "bob.ingsub@example.com",
    ]) {
      assert.equal(serialized.includes(secret), false);
    }

    const countsAfter = await Promise.all([
      PantryItem.countDocuments({}),
      Ingredient.countDocuments({}),
      User.countDocuments({}),
    ]);
    assert.deepEqual(countsAfter, countsBefore);
  });

  it("enforces authentication, invalid IDs, missing ingredients, strict query validation, and paired quantity/unit", async () => {
    assert.equal(
      (await apiCall(`/api/v1/ingredients/${butter._id}/substitutions`)).status,
      401
    );

    const badId = await apiCall(`/api/v1/ingredients/bad-id/substitutions`, {
      token: userA.token,
    });
    assert.equal(badId.status, 400);
    assert.equal(badId.body.code, "INVALID_RESOURCE_ID");

    const missingId = new mongoose.Types.ObjectId();
    const notFound = await apiCall(
      `/api/v1/ingredients/${missingId}/substitutions`,
      { token: userA.token }
    );
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.code, "INGREDIENT_NOT_FOUND");

    for (const qs of [
      "?context=invalid_ctx",
      "?quantity=2",
      "?unit=tbsp",
      "?quantity=-1&unit=tbsp",
      `?userId=${userB.id}`,
      "?unknown=1",
    ]) {
      const badQ = await apiCall(
        `/api/v1/ingredients/${butter._id}/substitutions${qs}`,
        { token: userA.token }
      );
      assert.equal(badQ.status, 400, `Expected 400 for "${qs}"`);
    }
  });

  it("enforces allergy aliases, custom allergies, dietary restrictions, excludedIngredients, and fails closed on missing allergen metadata", async () => {
    // 1. Dietary preference (vegan excludes honey for maple syrup)
    await User.updateOne(
      { _id: userA.id },
      {
        $set: {
          preferences: {
            diet: ["vegan"],
            allergies: ["sesame seed"],
            excludedIngredients: ["neutral oil"],
          },
        },
      }
    );

    const mapleRes = await apiCall(
      `/api/v1/ingredients/${mapleSyrup._id}/substitutions?context=baking`,
      { token: userA.token }
    );
    assert.equal(mapleRes.status, 200);
    assert.deepEqual(
      mapleRes.body.data.substitutes.map((s) => s.normalizedName),
      ["brown sugar"]
    );
    assert.equal(mapleRes.body.data.excludedCountByReason.diet, 1);
    assert.ok(honey._id);

    // 2. Allergy alias ("sesame seed" -> "sesame") excludes tahini for peanut butter
    const pbRes = await apiCall(
      `/api/v1/ingredients/${peanutButter._id}/substitutions?context=sauce`,
      { token: userA.token }
    );
    assert.equal(pbRes.status, 200);
    assert.equal(pbRes.body.data.substitutes.length, 0);
    assert.equal(pbRes.body.data.excludedCountByReason.allergy, 1);

    // 3. excludedIngredients alias ("neutral oil" -> "vegetable oil") excludes vegetable oil
    const butterRes = await apiCall(
      `/api/v1/ingredients/${butter._id}/substitutions?context=sauteing`,
      { token: userA.token }
    );
    assert.equal(butterRes.status, 200);
    assert.deepEqual(
      butterRes.body.data.substitutes.map((s) => s.normalizedName),
      ["olive oil"]
    );
    assert.equal(butterRes.body.data.excludedCountByReason.excludedIngredient, 1);

    // 4. Custom allergy ("coconut") + missing allergen array on live Ingredient doc -> fails closed
    await User.updateOne(
      { _id: userA.id },
      { $set: { preferences: { allergies: ["coconut"], diet: [], excludedIngredients: [] } } }
    );
    await Ingredient.collection.updateOne(
      { _id: tahini._id },
      { $unset: { allergens: "" } }
    );
    const missingMetaRes = await apiCall(
      `/api/v1/ingredients/${peanutButter._id}/substitutions?context=sauce`,
      { token: userA.token }
    );
    assert.equal(missingMetaRes.status, 200);
    assert.equal(missingMetaRes.body.data.substitutes.length, 0);
    assert.equal(missingMetaRes.body.data.excludedCountByReason.unverifiedAllergens, 1);
  });

  it("preserves backward compatibility for public ingredient list, search, and detail endpoints", async () => {
    const listRes = await apiCall("/api/v1/ingredients");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.success, true);

    const searchRes = await apiCall("/api/v1/ingredients/search?q=olive");
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.body.data.some((i) => i.normalizedName === "olive oil"));

    const detailRes = await apiCall(`/api/v1/ingredients/${oliveOil._id}`);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.normalizedName, "olive oil");
    assert.ok(Array.isArray(detailRes.body.data.supportedUnits));
  });
});
