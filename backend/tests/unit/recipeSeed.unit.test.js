const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const User = require("../../src/models/User");
const Recipe = require("../../src/models/Recipe");
const {
  DEFAULT_SEED_FILE,
  parseCliArgs,
  loadSeedFile,
  validateSeedDataset,
  assertSafeSeedTarget,
  classifySeedPlan,
  buildSeedBulkOps,
  seedRecipes,
} = require("../../src/scripts/seedRecipes");

const USER_DIET_ENUM =
  User.schema.path("preferences").schema.path("diet").embeddedSchemaType
    .enumValues;

const RECIPE_CATEGORIES = Recipe.schema
  .path("category")
  .enumValues.filter((v) => typeof v === "string");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

describe("Curated recipes.seed.json dataset", () => {
  it("contains 20-30 unique valid recipes covering all categories, difficulties, and diets", async () => {
    const raw = loadSeedFile(DEFAULT_SEED_FILE);
    assert.ok(Array.isArray(raw));
    assert.ok(raw.length >= 20 && raw.length <= 30, `Expected 20-30 recipes, got ${raw.length}`);

    const validated = validateSeedDataset(raw);
    assert.equal(validated.length, raw.length);

    const categories = new Set();
    const cuisines = new Set();
    const difficulties = new Set();
    const diets = new Set();
    let hasNullNutrition = false;

    for (const record of validated) {
      const doc = new Recipe(record);
      const error = await validateDoc(doc);
      assert.equal(error, null, `Mongoose validation failed for ${record.slug}: ${error?.message}`);

      assert.equal(record.isCurated, true);
      assert.equal(record.imageUrl, null);
      assert.equal(record.createdBy, null);
      assert.equal(record.source?.license, "original");
      assert.equal(record.source?.url, null);

      if (record.nutrition === null) {
        hasNullNutrition = true;
      } else {
        assert.equal(record.nutrition.source, "PantryAI estimate");
      }

      categories.add(record.category);
      cuisines.add(record.cuisine);
      difficulties.add(record.difficulty);
      record.dietaryTags.forEach((tag) => diets.add(tag));
    }

    for (const category of RECIPE_CATEGORIES) {
      assert.ok(categories.has(category), `Missing category: ${category}`);
    }
    assert.ok(cuisines.size >= 6, `Expected varied cuisines, got ${cuisines.size}`);
    assert.deepEqual([...difficulties].sort(), ["easy", "hard", "medium"]);
    for (const diet of USER_DIET_ENUM) {
      assert.ok(diets.has(diet), `Missing diet tag: ${diet}`);
    }
    assert.equal(hasNullNutrition, true, "Expected at least one recipe with null nutrition");
  });

  it("maintains factually consistent dietary tags and allergens against ingredients", () => {
    const validated = validateSeedDataset(loadSeedFile(DEFAULT_SEED_FILE));

    const animalMeatOrFish = /\b(chicken|beef|pork|lamb|salmon|tuna|fish|shrimp|prawn)\b/;
    const eggPattern = /\beggs?\b/;
    const dairyPattern = /\b(milk|butter|ghee|cream|cheese|feta|parmesan|yogurt)\b/;
    const nonVeganPattern = /\b(honey|milk|butter|ghee|cream|cheese|feta|parmesan|yogurt|eggs?|chicken|salmon)\b/;
    const glutenPattern = /\b(flour|bread|pasta|penne|tortillas?|rolled oats)\b/;
    const peanutPattern = /\bpeanuts?\b/;
    const treeNutPattern = /\b(almonds?|cashews?|walnuts?|pecans?|pistachios?)\b/;

    for (const recipe of validated) {
      const ingredientNames = recipe.ingredients.map((i) => i.name).join(" | ");
      const plantBasedMasked = ingredientNames.replace(
        /\b(coconut milk|soy milk|peanut butter)\b/g,
        ""
      );
      const tags = new Set(recipe.dietaryTags);
      const allergens = new Set(recipe.allergens);

      if (tags.has("vegan")) {
        assert.ok(tags.has("vegetarian"), `${recipe.slug}: vegan should also include vegetarian`);
        assert.ok(tags.has("dairy-free"), `${recipe.slug}: vegan should include dairy-free`);
        assert.equal(
          nonVeganPattern.test(plantBasedMasked),
          false,
          `${recipe.slug}: vegan contradicts ingredients (${ingredientNames})`
        );
        assert.equal(allergens.has("dairy"), false, `${recipe.slug}: vegan has dairy allergen`);
        assert.equal(allergens.has("eggs"), false, `${recipe.slug}: vegan has eggs allergen`);
      }

      if (tags.has("vegetarian")) {
        assert.equal(
          animalMeatOrFish.test(ingredientNames),
          false,
          `${recipe.slug}: vegetarian contains meat/fish`
        );
        assert.equal(
          eggPattern.test(ingredientNames),
          false,
          `${recipe.slug}: vegetarian contains eggs (should be eggetarian)`
        );
      }

      if (tags.has("eggetarian")) {
        assert.equal(tags.has("vegetarian"), false, `${recipe.slug}: eggetarian must not be tagged vegetarian`);
        assert.equal(tags.has("vegan"), false, `${recipe.slug}: eggetarian must not be tagged vegan`);
        assert.equal(animalMeatOrFish.test(ingredientNames), false, `${recipe.slug}: eggetarian contains meat/fish`);
        assert.ok(allergens.has("eggs"), `${recipe.slug}: eggetarian must list eggs allergen`);
      }

      if (tags.has("dairy-free")) {
        assert.equal(allergens.has("dairy"), false, `${recipe.slug}: dairy-free lists dairy allergen`);
        assert.equal(
          dairyPattern.test(plantBasedMasked),
          false,
          `${recipe.slug}: dairy-free contains dairy ingredient (${ingredientNames})`
        );
      }

      if (tags.has("gluten-free")) {
        assert.equal(allergens.has("gluten"), false, `${recipe.slug}: gluten-free lists gluten allergen`);
        assert.equal(
          glutenPattern.test(ingredientNames),
          false,
          `${recipe.slug}: gluten-free contains gluten ingredient (${ingredientNames})`
        );
      }

      if (tags.has("nut-free")) {
        assert.equal(allergens.has("peanuts"), false, `${recipe.slug}: nut-free lists peanuts allergen`);
        assert.equal(allergens.has("tree-nuts"), false, `${recipe.slug}: nut-free lists tree-nuts allergen`);
        assert.equal(peanutPattern.test(ingredientNames), false, `${recipe.slug}: nut-free contains peanuts`);
        assert.equal(treeNutPattern.test(ingredientNames), false, `${recipe.slug}: nut-free contains tree nuts`);
      }
    }
  });
});

describe("seedRecipes safety logic", () => {
  const sampleRecords = () => [
    {
      slug: "sample-soup",
      name: "Sample Soup",
      description: "Simple warm vegetable soup made from pantry staples.",
      category: "soup",
      cuisine: "international",
      difficulty: "easy",
      prepTime: 5,
      cookingTime: 15,
      servings: 2,
      dietaryTags: ["vegan", "vegetarian"],
      allergens: [],
      ingredients: [{ name: "carrot", quantity: 2, unit: "medium" }],
      instructions: ["Chop carrots and simmer in salted water until tender."],
      nutrition: null,
      imageUrl: null,
      source: { name: "PantryAI Curated", license: "original" },
      isCurated: true,
      isPublished: true,
    },
  ];

  it("parses only --dry-run and rejects unknown CLI flags", () => {
    assert.deepEqual(parseCliArgs([]), { dryRun: false });
    assert.deepEqual(parseCliArgs(["--dry-run"]), { dryRun: true });
    assert.throws(() => parseCliArgs(["--dryrun"]), /Unsupported argument/);
    assert.throws(() => parseCliArgs(["--force"]), /Unsupported argument/);
    assert.throws(() => parseCliArgs(["--production"]), /Unsupported argument/);
  });

  it("rejects empty, invalid, and duplicate-slug datasets before any DB access", () => {
    assert.throws(() => validateSeedDataset([]), /non-empty JSON array/);
    assert.throws(() => validateSeedDataset("not-array"), /non-empty JSON array/);
    assert.throws(
      () => validateSeedDataset([{ slug: "bad_slug" }]),
      /Seed dataset validation failed/
    );

    const dup = sampleRecords()[0];
    assert.throws(
      () => validateSeedDataset([dup, { ...dup, slug: "  SAMPLE-SOUP  " }]),
      /duplicate slug "sample-soup"/
    );
  });

  it("enforces production, environment, host, and database-name guardrails without leaking secrets", () => {
    const devTarget = assertSafeSeedTarget({
      nodeEnv: "development",
      mongodbUri: "mongodb://127.0.0.1:27017/pantryai",
      mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
    });
    assert.equal(devTarget.expectedDbName, "pantryai");

    const testTarget = assertSafeSeedTarget({
      nodeEnv: "test",
      mongodbUri: "mongodb://127.0.0.1:27017/pantryai",
      mongodbTestUri: "mongodb://localhost:27017/pantryai_test",
    });
    assert.equal(testTarget.expectedDbName, "pantryai_test");

    const ipv6Target = assertSafeSeedTarget({
      nodeEnv: "development",
      mongodbUri: "mongodb://[::1]:27017/pantryai",
      mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
    });
    assert.equal(ipv6Target.expectedDbName, "pantryai");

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
          nodeEnv: "staging",
          mongodbUri: "mongodb://127.0.0.1:27017/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /unsupported NODE_ENV/
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb://secretuser:supersecret@remote.example.com:27017/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      (err) => {
        assert.match(err.message, /non-local database host/);
        assert.equal(err.message.includes("supersecret"), false);
        assert.equal(err.message.includes("secretuser"), false);
        return true;
      }
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb+srv://secretuser:supersecret@cluster.example.net/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      (err) => {
        assert.match(err.message, /mongodb\+srv/);
        assert.equal(err.message.includes("supersecret"), false);
        return true;
      }
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb://127.0.0.1:27017/pantryai_other",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /expected database "pantryai"/
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "test",
          mongodbUri: "mongodb://127.0.0.1:27017/pantryai",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai",
        }),
      /expected database "pantryai_test"/
    );

    assert.throws(
      () =>
        assertSafeSeedTarget({
          nodeEnv: "development",
          mongodbUri: "mongodb://127.0.0.1:27017",
          mongodbTestUri: "mongodb://127.0.0.1:27017/pantryai_test",
        }),
      /database name is missing/
    );
  });

  it("classifies inserts, updates, unchanged records, and non-curated conflicts", () => {
    const [base] = validateSeedDataset(sampleRecords());
    const unchangedExisting = {
      _id: new mongoose.Types.ObjectId(),
      ...base,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      __v: 0,
    };
    const changedExisting = { ...unchangedExisting, name: "Older Name" };
    const conflictExisting = { ...unchangedExisting, isCurated: false };

    assert.deepEqual(
      classifySeedPlan([base], []).toInsert.map((r) => r.slug),
      ["sample-soup"]
    );
    assert.deepEqual(classifySeedPlan([base], [unchangedExisting]).unchanged, [
      "sample-soup",
    ]);
    assert.deepEqual(
      classifySeedPlan([base], [changedExisting]).toUpdate.map((r) => r.slug),
      ["sample-soup"]
    );
    assert.deepEqual(classifySeedPlan([base], [conflictExisting]).conflicts, [
      "sample-soup",
    ]);
  });

  it("builds non-destructive curated-only bulk operations preserving createdAt", () => {
    const [base] = validateSeedDataset(sampleRecords());
    const now = new Date("2026-12-20T10:00:00.000Z");

    const ops = buildSeedBulkOps(
      { toInsert: [base], toUpdate: [{ ...base, slug: "existing-soup" }] },
      now
    );
    assert.equal(ops.length, 2);

    assert.deepEqual(ops[0].updateOne.filter, {
      slug: "sample-soup",
      isCurated: true,
    });
    assert.equal(ops[0].updateOne.upsert, true);
    assert.deepEqual(ops[0].updateOne.update.$setOnInsert, { createdAt: now });
    assert.equal(ops[0].updateOne.update.$set.updatedAt, now);

    assert.deepEqual(ops[1].updateOne.filter, {
      slug: "existing-soup",
      isCurated: true,
    });
    assert.equal(ops[1].updateOne.upsert, false);
    assert.equal("slug" in ops[1].updateOne.update.$set, false);
    assert.equal("createdAt" in ops[1].updateOne.update.$set, false);
    assert.equal(ops[1].updateOne.update.$set.updatedAt, now);
  });

  it("dry-run validates and reports counts without calling bulkWrite", async () => {
    let bulkCalled = false;
    const mockModel = {
      find: () => ({ lean: async () => [] }),
      bulkWrite: async () => {
        bulkCalled = true;
        return {};
      },
    };

    const result = await seedRecipes({
      model: mockModel,
      records: sampleRecords(),
      dryRun: true,
    });

    assert.equal(bulkCalled, false);
    assert.equal(result.dryRun, true);
    assert.equal(result.validated, 1);
    assert.equal(result.wouldInsert, 1);
    assert.equal(result.wouldUpdate, 0);
    assert.equal(result.unchanged, 0);
    assert.equal(result.inserted, 0);
    assert.equal(result.updated, 0);
  });

  it("aborts before writing if any existing slug belongs to a non-curated recipe", async () => {
    const [base] = validateSeedDataset(sampleRecords());
    const second = { ...base, slug: "non-curated-conflict" };
    let bulkCalled = false;

    const mockModel = {
      find: () => ({
        lean: async () => [{ slug: "non-curated-conflict", isCurated: false }],
      }),
      bulkWrite: async () => {
        bulkCalled = true;
        return {};
      },
    };

    await assert.rejects(
      () =>
        seedRecipes({
          model: mockModel,
          records: [base, second],
          dryRun: false,
        }),
      /non-curated recipe conflict.*non-curated-conflict/
    );
    assert.equal(bulkCalled, false);
  });

  it("skips bulkWrite entirely when all existing curated records are unchanged", async () => {
    const [base] = validateSeedDataset(sampleRecords());
    let bulkCalled = false;

    const mockModel = {
      find: () => ({ lean: async () => [{ ...base }] }),
      bulkWrite: async () => {
        bulkCalled = true;
        return {};
      },
    };

    const result = await seedRecipes({
      model: mockModel,
      records: sampleRecords(),
      dryRun: false,
    });

    assert.equal(bulkCalled, false);
    assert.equal(result.inserted, 0);
    assert.equal(result.updated, 0);
    assert.equal(result.unchanged, 1);
  });

  it("writes only planned inserts/updates with timestamps disabled on bulkWrite", async () => {
    let capturedOps;
    let capturedOptions;
    const mockModel = {
      find: () => ({ lean: async () => [] }),
      bulkWrite: async (ops, options) => {
        capturedOps = ops;
        capturedOptions = options;
        return { upsertedCount: 1, modifiedCount: 0 };
      },
    };

    const now = new Date("2026-12-20T12:00:00.000Z");
    const result = await seedRecipes({
      model: mockModel,
      records: sampleRecords(),
      dryRun: false,
      now,
    });

    assert.equal(capturedOps.length, 1);
    assert.deepEqual(capturedOptions, { ordered: true, timestamps: false });
    assert.equal(result.inserted, 1);
    assert.equal(result.updated, 0);
    assert.equal(result.unchanged, 0);
  });
});
