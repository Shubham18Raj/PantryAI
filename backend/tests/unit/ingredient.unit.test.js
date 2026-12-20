const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const Ingredient = require("../../src/models/Ingredient");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

const buildValidIngredient = (overrides = {}) => ({
  name: "Potato",
  category: "vegetable",
  aliases: ["aloo", "spud"],
  unitType: "mass",
  canonicalUnit: "g",
  defaultUnit: "piece",
  unitConversions: { piece: 150, medium: 150, large: 210 },
  allergens: [],
  ...overrides,
});

describe("Ingredient model schema & validation", () => {
  it("accepts a valid Ingredient document and auto-derives normalizedName", async () => {
    const doc = new Ingredient(
      buildValidIngredient({ name: "  Cherry   Tomato  " })
    );
    const error = await validateDoc(doc);
    assert.equal(error, null);
    assert.equal(doc.collection.name, "ingredients");
    assert.equal(doc.name, "Cherry   Tomato");
    assert.equal(doc.normalizedName, "cherry tomato");
    assert.equal(doc.unitConversions.get("piece"), 150);
    assert.equal(doc.unitConversions.get("large"), 210);
  });

  it("normalizes explicitly provided normalizedName and strips __v / flattens Map in toJSON", async () => {
    const doc = new Ingredient(
      buildValidIngredient({ normalizedName: "  RUSSET   POTATO  " })
    );
    assert.equal(await validateDoc(doc), null);
    assert.equal(doc.normalizedName, "russet potato");
    assert.equal(Ingredient.schema.options.timestamps, true);

    const json = doc.toJSON();
    assert.equal("__v" in json, false);
    assert.equal(json.unitConversions instanceof Map, false);
    assert.deepEqual(json.unitConversions, {
      piece: 150,
      medium: 150,
      large: 210,
    });
  });

  it("applies defaults for optional aliases, allergens, and unitConversions", async () => {
    const doc = new Ingredient({
      name: "Olive Oil",
      category: "oil",
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
    });

    assert.equal(await validateDoc(doc), null);
    assert.equal(doc.normalizedName, "olive oil");
    assert.deepEqual(doc.aliases, []);
    assert.deepEqual(doc.allergens, []);
    assert.equal(doc.unitConversions instanceof Map, true);
    assert.equal(doc.unitConversions.size, 0);
  });

  it("requires core fields on empty documents", async () => {
    const doc = new Ingredient({});
    const error = await validateDoc(doc);
    assert.ok(error);
    for (const field of [
      "name",
      "normalizedName",
      "category",
      "unitType",
      "canonicalUnit",
      "defaultUnit",
    ]) {
      assert.ok(error.errors[field], `Expected required error for ${field}`);
    }
  });

  it("rejects explicitly blank normalizedName even when name is valid", async () => {
    const doc = new Ingredient(buildValidIngredient({ normalizedName: "   " }));
    const error = await validateDoc(doc);
    assert.ok(error?.errors.normalizedName);
  });

  it("enforces category and unitType enums", async () => {
    const badCategory = new Ingredient(buildValidIngredient({ category: "bakery" }));
    assert.ok((await validateDoc(badCategory))?.errors.category);

    const badUnitType = new Ingredient(buildValidIngredient({ unitType: "length" }));
    assert.ok((await validateDoc(badUnitType))?.errors.unitType);
  });

  it("validates canonicalUnit strictly against unitType", async () => {
    const mismatches = [
      { unitType: "mass", canonicalUnit: "ml", defaultUnit: "ml" },
      { unitType: "mass", canonicalUnit: "piece", defaultUnit: "piece" },
      { unitType: "volume", canonicalUnit: "g", defaultUnit: "g" },
      { unitType: "volume", canonicalUnit: "piece", defaultUnit: "piece" },
      { unitType: "count", canonicalUnit: "g", defaultUnit: "g" },
      { unitType: "count", canonicalUnit: "ml", defaultUnit: "ml" },
    ];

    for (const mismatch of mismatches) {
      const doc = new Ingredient(
        buildValidIngredient({ ...mismatch, unitConversions: {} })
      );
      const error = await validateDoc(doc);
      assert.ok(
        error?.errors.canonicalUnit,
        `Expected canonicalUnit error for ${JSON.stringify(mismatch)}`
      );
    }
  });

  it("validates defaultUnit compatibility against unitType and overrides", async () => {
    // Incompatible cross-dimension defaultUnit without override
    const badCross = new Ingredient(
      buildValidIngredient({
        unitType: "volume",
        canonicalUnit: "ml",
        defaultUnit: "kg",
        unitConversions: {},
      })
    );
    assert.ok((await validateDoc(badCross))?.errors.defaultUnit);

    // Unknown defaultUnit without override
    const unknownUnit = new Ingredient(
      buildValidIngredient({
        unitType: "mass",
        canonicalUnit: "g",
        defaultUnit: "pinch",
        unitConversions: {},
      })
    );
    assert.ok((await validateDoc(unknownUnit))?.errors.defaultUnit);

    // Valid defaultUnit enabled by explicit override
    const withOverride = new Ingredient(
      buildValidIngredient({
        unitType: "mass",
        canonicalUnit: "g",
        defaultUnit: "cup",
        unitConversions: { cup: 185 },
      })
    );
    assert.equal(await validateDoc(withOverride), null);
  });

  it("normalizes and deduplicates aliases and allergens and enforces limits", async () => {
    const doc = new Ingredient(
      buildValidIngredient({
        aliases: ["  Aloo ", "ALOO", "  Russet   Potato ", "russet potato"],
        allergens: [" Peanuts ", "PEANUTS", "Tree   Nuts", "tree nuts"],
      })
    );
    assert.equal(await validateDoc(doc), null);
    assert.deepEqual(doc.aliases, ["aloo", "russet potato"]);
    assert.deepEqual(doc.allergens, ["peanuts", "tree nuts"]);

    const tooManyAliases = new Ingredient(
      buildValidIngredient({
        aliases: Array.from({ length: 31 }, (_, i) => `alias ${i}`),
      })
    );
    assert.ok((await validateDoc(tooManyAliases))?.errors.aliases);

    const tooManyAllergens = new Ingredient(
      buildValidIngredient({
        allergens: Array.from({ length: 21 }, (_, i) => `allergen ${i}`),
      })
    );
    assert.ok((await validateDoc(tooManyAllergens))?.errors.allergens);

    const shortAllergen = new Ingredient(
      buildValidIngredient({ allergens: ["x"] })
    );
    assert.ok((await validateDoc(shortAllergen))?.errors["allergens.0"]);
  });

  it("rejects invalid conversion factors, empty keys, canonical overrides != 1, and oversized maps", async () => {
    for (const badMap of [
      { kg: 0 },
      { kg: -100 },
      { kg: Number.POSITIVE_INFINITY },
      { "   ": 100 },
      { g: 2 },
      Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`u${i}`, 1])),
    ]) {
      const doc = new Ingredient(
        buildValidIngredient({
          defaultUnit: "g",
          unitConversions: badMap,
        })
      );
      const error = await validateDoc(doc);
      assert.ok(
        error?.errors.unitConversions,
        `Expected unitConversions error for ${JSON.stringify(badMap)}`
      );
    }

    for (const castBad of [{ kg: Number.NaN }, { kg: "invalid" }]) {
      const doc = new Ingredient(
        buildValidIngredient({
          defaultUnit: "g",
          unitConversions: castBad,
        })
      );
      const error = await validateDoc(doc);
      assert.ok(error, `Expected validation error for ${String(castBad.kg)}`);
      assert.ok(
        error.errors?.["unitConversions.kg"] || error.errors?.unitConversions,
        `Expected unitConversions error path for ${String(castBad.kg)}`
      );
    }
  });

  it("defines only the focused catalog indexes including unique normalizedName", () => {
    const indexes = Ingredient.schema.indexes();
    assert.equal(indexes.length, 4);
    const byName = new Map(indexes.map(([spec, opts]) => [opts.name, { spec, opts }]));

    assert.deepEqual(byName.get("ingredient_normalized_name_unique")?.spec, {
      normalizedName: 1,
    });
    assert.equal(
      byName.get("ingredient_normalized_name_unique")?.opts.unique,
      true
    );

    assert.deepEqual(byName.get("ingredient_text_search_idx")?.spec, {
      name: "text",
      aliases: "text",
    });
    assert.deepEqual(byName.get("ingredient_text_search_idx")?.opts.weights, {
      name: 5,
      aliases: 2,
    });

    assert.deepEqual(byName.get("ingredient_category_idx")?.spec, {
      category: 1,
      normalizedName: 1,
    });

    assert.deepEqual(byName.get("ingredient_aliases_idx")?.spec, {
      aliases: 1,
    });
  });
});
