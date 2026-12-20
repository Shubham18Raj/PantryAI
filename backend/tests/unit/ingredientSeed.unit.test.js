const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const mongoose = require("mongoose");

const Ingredient = require("../../src/models/Ingredient");
const {
  DEFAULT_INGREDIENT_SEED_FILE,
  parseCliArgs,
  assertSafeSeedTarget,
  loadIngredientSeedFile,
  validateIngredientSeedDataset,
  classifyIngredientSeedPlan,
  buildIngredientBulkOps,
  seedIngredients,
} = require("../../src/scripts/seedIngredients");

const RECIPES_SEED_FILE = path.resolve(
  __dirname,
  "../../src/data/recipes.seed.json"
);

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

describe("Curated ingredients.seed.json dataset", () => {
  it("passes seed validation and Mongoose Ingredient validation with unique names and no alias conflicts", async () => {
    const raw = loadIngredientSeedFile(DEFAULT_INGREDIENT_SEED_FILE);
    assert.ok(Array.isArray(raw) && raw.length > 0);

    const validated = validateIngredientSeedDataset(raw);
    assert.equal(validated.length, raw.length);

    for (const item of validated) {
      const doc = new Ingredient(item);
      const error = await validateDoc(doc);
      assert.equal(
        error,
        null,
        `Mongoose validation failed for ${item.normalizedName}: ${error?.message}`
      );
    }
  });

  it("covers every unique ingredient name used across all 27 curated recipes", () => {
    const ingredients = validateIngredientSeedDataset(
      loadIngredientSeedFile(DEFAULT_INGREDIENT_SEED_FILE)
    );
    const recipes = JSON.parse(fs.readFileSync(RECIPES_SEED_FILE, "utf8"));

    const lookup = new Set();
    for (const ing of ingredients) {
      lookup.add(ing.normalizedName);
      for (const alias of ing.aliases) {
        lookup.add(alias);
      }
    }

    const unmatched = new Set();
    let totalRefs = 0;

    for (const recipe of recipes) {
      for (const entry of recipe.ingredients) {
        totalRefs += 1;
        const normalized = entry.name.trim().toLowerCase().replace(/\s+/g, " ");
        if (!lookup.has(normalized)) {
          unmatched.add(normalized);
        }
      }
    }

    assert.ok(totalRefs > 0);
    assert.deepEqual(
      [...unmatched],
      [],
      `Unmatched recipe ingredients: ${[...unmatched].join(", ")}`
    );
  });
});

describe("seedIngredients safety logic", () => {
  const sampleRecords = () => [
    {
      name: "Potato",
      normalizedName: "potato",
      category: "vegetable",
      aliases: ["aloo", "potatoes"],
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      unitConversions: { small: 1, medium: 1, large: 1 },
      allergens: [],
    },
  ];

  it("rejects duplicate normalizedNames and alias collisions within the dataset", () => {
    const [base] = sampleRecords();

    assert.throws(
      () => validateIngredientSeedDataset([base, { ...base }]),
      /duplicate normalizedName "potato"/
    );

    const aliasMatchesOtherName = {
      ...base,
      name: "Yam",
      normalizedName: "yam",
      aliases: ["potato"],
    };
    assert.throws(
      () => validateIngredientSeedDataset([base, aliasMatchesOtherName]),
      /conflicts with existing normalizedName "potato"/
    );

    const sharedAlias = {
      ...base,
      name: "Sweet Potato",
      normalizedName: "sweet potato",
      aliases: ["aloo"],
    };
    assert.throws(
      () => validateIngredientSeedDataset([base, sharedAlias]),
      /duplicates alias already used by "potato"/
    );
  });

  it("rejects invalid unitType/canonicalUnit/defaultUnit/conversion combinations", () => {
    const [base] = sampleRecords();
    assert.throws(
      () =>
        validateIngredientSeedDataset([
          { ...base, unitType: "volume", canonicalUnit: "g" },
        ]),
      /requires canonicalUnit "ml"/
    );
    assert.throws(
      () =>
        validateIngredientSeedDataset([
          { ...base, unitType: "mass", canonicalUnit: "g", defaultUnit: "cup" },
        ]),
      /defaultUnit must be compatible/
    );
    assert.throws(
      () =>
        validateIngredientSeedDataset([
          { ...base, unitConversions: { piece: 2 } },
        ]),
      /must have conversion factor 1/
    );
  });

  it("reuses safe CLI flag and database target guardrails", () => {
    assert.deepEqual(parseCliArgs(["--dry-run"]), { dryRun: true });
    assert.throws(() => parseCliArgs(["--force"]), /Unsupported argument/);

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "production",
          mongodbUri: "mongodb://127.0.0.1:27017/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /production/
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb+srv://user:pass@cluster.example.net/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /mongodb\+srv/
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb://127.0.0.1:27017/wrong_db",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /expected database "pantryai"/
    );
  });

  it("classifies inserts, updates, unchanged records, fail-closed conflicts, and DB alias conflicts", () => {
    const [base] = validateIngredientSeedDataset(sampleRecords());
    const identicalWithoutFlag = {
      _id: new mongoose.Types.ObjectId(),
      ...base,
      unitConversions: new Map(Object.entries(base.unitConversions)),
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      __v: 0,
    };
    const changedWithoutFlag = { ...identicalWithoutFlag, name: "Manual Potato" };
    const changedNonCurated = {
      ...identicalWithoutFlag,
      name: "Non-Curated Potato",
      isCurated: false,
    };
    const changedCurated = {
      ...identicalWithoutFlag,
      name: "Old Curated Potato",
      isCurated: true,
    };
    const aliasConflictDoc = {
      _id: new mongoose.Types.ObjectId(),
      name: "Other Tuber",
      normalizedName: "other tuber",
      aliases: ["aloo"],
    };

    assert.deepEqual(
      classifyIngredientSeedPlan([base], []).toInsert.map((r) => r.normalizedName),
      ["potato"]
    );
    // 1. Identical document without isCurated -> unchanged
    assert.deepEqual(
      classifyIngredientSeedPlan([base], [identicalWithoutFlag]).unchanged,
      ["potato"]
    );
    // 2. Different document without isCurated -> conflict (fail closed)
    assert.equal(
      classifyIngredientSeedPlan([base], [changedWithoutFlag]).conflicts[0].reason,
      "unverified_existing_record_conflict"
    );
    // 3. Different document with isCurated: false -> conflict
    assert.equal(
      classifyIngredientSeedPlan([base], [changedNonCurated]).conflicts[0].reason,
      "non_curated_conflict"
    );
    // 4. Different document with isCurated: true -> update
    assert.deepEqual(
      classifyIngredientSeedPlan([base], [changedCurated]).toUpdate.map(
        (r) => r.normalizedName
      ),
      ["potato"]
    );
    assert.match(
      classifyIngredientSeedPlan([base], [aliasConflictDoc]).conflicts[0].reason,
      /already assigned to "other tuber"/
    );
  });

  it("uses $setOnInsert-only for inserts, exact isCurated: true for updates, aborts on conflicts, and stays idempotent", async () => {
    const [base] = validateIngredientSeedDataset(sampleRecords());
    const now = new Date("2026-12-20T12:00:00.000Z");

    const ops = buildIngredientBulkOps(
      { toInsert: [base], toUpdate: [{ ...base, normalizedName: "carrot" }] },
      now
    );
    assert.equal(ops.length, 2);

    // 5 & 6. Insert uses $setOnInsert only, never $set, with exact normalizedName filter
    assert.deepEqual(ops[0].updateOne.filter, { normalizedName: "potato" });
    assert.equal(ops[0].updateOne.upsert, true);
    assert.equal("$set" in ops[0].updateOne.update, false);
    assert.ok(ops[0].updateOne.update.$setOnInsert);
    assert.equal(ops[0].updateOne.update.$setOnInsert.normalizedName, "potato");
    assert.equal(ops[0].updateOne.update.$setOnInsert.createdAt, now);
    assert.equal(ops[0].updateOne.update.$setOnInsert.updatedAt, now);

    // 7. Update filter requires exact isCurated: true (never $ne: false)
    assert.deepEqual(ops[1].updateOne.filter, {
      normalizedName: "carrot",
      isCurated: true,
    });
    assert.equal(ops[1].updateOne.upsert, false);
    assert.equal("createdAt" in ops[1].updateOne.update.$set, false);
    assert.equal("normalizedName" in ops[1].updateOne.update.$set, false);
    assert.equal(ops[1].updateOne.update.$set.updatedAt, now);

    let bulkCalled = false;
    const dryRunModel = {
      find: () => ({ lean: async () => [] }),
      bulkWrite: async () => {
        bulkCalled = true;
        return {};
      },
    };
    const dryResult = await seedIngredients({
      model: dryRunModel,
      records: sampleRecords(),
      dryRun: true,
    });
    assert.equal(bulkCalled, false);
    assert.equal(dryResult.wouldInsert, 1);
    assert.equal(dryResult.inserted, 0);

    // 8. Preflight conflicts (both missing isCurated and isCurated: false) abort before bulkWrite
    for (const conflictDoc of [
      { ...base, name: "Manual Potato" },
      { ...base, name: "Non-Curated Potato", isCurated: false },
    ]) {
      const conflictModel = {
        find: () => ({ lean: async () => [conflictDoc] }),
        bulkWrite: async () => {
          bulkCalled = true;
          return {};
        },
      };
      await assert.rejects(
        () =>
          seedIngredients({
            model: conflictModel,
            records: sampleRecords(),
            dryRun: false,
          }),
        /conflict\(s\) detected/
      );
      assert.equal(bulkCalled, false);
    }

    // 9. Repeated dry-run & seed planning remain idempotent for identical records without isCurated
    const identicalModel = {
      find: () => ({ lean: async () => [{ ...base }] }),
      bulkWrite: async () => {
        bulkCalled = true;
        return {};
      },
    };
    const repeatDry = await seedIngredients({
      model: identicalModel,
      records: sampleRecords(),
      dryRun: true,
    });
    const repeatApply = await seedIngredients({
      model: identicalModel,
      records: sampleRecords(),
      dryRun: false,
    });
    assert.equal(bulkCalled, false);
    assert.equal(repeatDry.unchanged, 1);
    assert.equal(repeatDry.wouldInsert, 0);
    assert.equal(repeatDry.wouldUpdate, 0);
    assert.equal(repeatApply.unchanged, 1);
    assert.equal(repeatApply.inserted, 0);
    assert.equal(repeatApply.updated, 0);
  });
});
