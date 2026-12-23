const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  SUBSTITUTION_SAFETY_NOTICE,
  loadSubstitutionCatalog,
  inferRecipeContext,
  createSubstitutionService,
} = require("../../src/services/ingredientSubstitutionService");

function makeQueryMock(result) {
  const chain = {
    select: () => chain,
    populate: () => chain,
    lean: async () => result,
  };
  return chain;
}

function makeDeps({
  user = { preferences: {} },
  pantryItems = [],
  ingredients = [],
  recipe = null,
} = {}) {
  const calls = { writes: 0, lastPantryFilter: null };
  return {
    calls,
    User: {
      findById: () => makeQueryMock(user),
    },
    PantryItem: {
      find: (filter) => {
        calls.lastPantryFilter = filter;
        return makeQueryMock(pantryItems);
      },
      create: async () => {
        calls.writes += 1;
        throw new Error("Unexpected write");
      },
    },
    Ingredient: {
      find: () => makeQueryMock(ingredients),
    },
    Recipe: {
      findOne: (filter) => {
        if (!recipe || filter.isPublished !== true || recipe.isPublished === false) {
          return makeQueryMock(null);
        }
        return makeQueryMock(recipe);
      },
    },
  };
}

const makeIng = (id, name, overrides = {}) => ({
  _id: id,
  name,
  normalizedName: name.toLowerCase(),
  category: "other",
  aliases: [],
  unitType: "volume",
  canonicalUnit: "ml",
  defaultUnit: "tbsp",
  unitConversions: {},
  allergens: [],
  ...overrides,
});

const BUTTER = makeIng("ing-butter", "Unsalted Butter", {
  category: "dairy",
  aliases: ["butter"],
  allergens: ["dairy"],
});
const OLIVE_OIL = makeIng("ing-olive", "Olive Oil", {
  category: "oil",
  aliases: ["extra virgin olive oil"],
});
const VEG_OIL = makeIng("ing-veg", "Vegetable Oil", {
  category: "oil",
  aliases: ["neutral oil"],
});
const HEAVY_CREAM = makeIng("ing-cream", "Heavy Cream", {
  category: "dairy",
  aliases: ["whipping cream"],
  allergens: ["dairy"],
});
const GREEK_YOGURT = makeIng("ing-yogurt", "Greek Yogurt", {
  category: "dairy",
  allergens: ["dairy"],
});
const WHOLE_MILK = makeIng("ing-milk", "Whole Milk", {
  category: "dairy",
  aliases: ["milk"],
  allergens: ["dairy"],
});
const SOY_MILK = makeIng("ing-soy-milk", "Unsweetened Soy Milk", {
  aliases: ["soy milk"],
  allergens: ["soy"],
});
const WATER = makeIng("ing-water", "Water", {});
const EGG = makeIng("ing-egg", "Egg", {
  category: "protein",
  aliases: ["eggs"],
  unitType: "count",
  canonicalUnit: "piece",
  defaultUnit: "piece",
  allergens: ["eggs"],
});
const CHIA = makeIng("ing-chia", "Chia Seeds", {});
const BANANA = makeIng("ing-banana", "Banana", {
  category: "fruit",
  unitType: "count",
  canonicalUnit: "piece",
  defaultUnit: "piece",
});
const COCONUT_MILK = makeIng("ing-coco", "Light Coconut Milk", {
  category: "condiment",
  aliases: ["coconut milk"],
  allergens: [],
});
const PEANUT_BUTTER = makeIng("ing-pb", "Natural Peanut Butter", {
  category: "condiment",
  aliases: ["peanut butter"],
  allergens: ["peanuts"],
});
const TAHINI = makeIng("ing-tahini", "Tahini", {
  category: "condiment",
  aliases: ["sesame paste"],
  allergens: ["sesame"],
});
const CORNSTARCH = makeIng("ing-corn", "Cornstarch", {});
const FLOUR = makeIng("ing-flour", "All-Purpose Flour", {
  category: "grain",
  unitType: "mass",
  canonicalUnit: "g",
  defaultUnit: "g",
  allergens: ["gluten"],
});
const LEMON = makeIng("ing-lemon", "Lemon Juice", { category: "fruit" });
const LIME = makeIng("ing-lime", "Lime Juice", { category: "fruit" });
const VINEGAR = makeIng("ing-vinegar", "Red Wine Vinegar", { category: "condiment" });
const SUMAC = makeIng("ing-sumac", "Sumac", { category: "spice" });
const HONEY = makeIng("ing-honey", "Honey", { category: "condiment" });
const MAPLE = makeIng("ing-maple", "Maple Syrup", { category: "condiment" });
const BROWN_SUGAR = makeIng("ing-bsugar", "Brown Sugar", {});
const VEG_BROTH = makeIng("ing-vbroth", "Vegetable Broth", { category: "condiment" });
const CHICKEN_BROTH = makeIng("ing-cbroth", "Chicken Broth", { category: "condiment" });

const BASE_INGREDIENTS = [
  BUTTER,
  OLIVE_OIL,
  VEG_OIL,
  HEAVY_CREAM,
  GREEK_YOGURT,
  WHOLE_MILK,
  SOY_MILK,
  WATER,
  EGG,
  CHIA,
  BANANA,
  COCONUT_MILK,
  PEANUT_BUTTER,
  TAHINI,
  CORNSTARCH,
  FLOUR,
  LEMON,
  LIME,
  VINEGAR,
  SUMAC,
  HONEY,
  MAPLE,
  BROWN_SUGAR,
  VEG_BROTH,
  CHICKEN_BROTH,
];

const NOW = new Date("2026-12-23T00:00:00.000Z");

describe("loadSubstitutionCatalog", () => {
  it("loads and freezes the default curated catalog and rejects invalid catalogs", () => {
    const catalog = loadSubstitutionCatalog();
    assert.ok(catalog.size >= 25);
    assert.equal(Object.isFrozen(catalog), true);
    const rule = catalog.getRule("unsalted butter");
    assert.equal(Object.isFrozen(rule), true);
    assert.throws(
      () => loadSubstitutionCatalog([{ sourceNormalizedName: "butter" }]),
      /Invalid substitution catalog/
    );
  });
});

describe("source & recipe ingredient resolution", () => {
  it("resolves exact ID, normalizedName, and alias, and fails closed on conflicts or ambiguity", async () => {
    const svc = createSubstitutionService({
      deps: makeDeps({ ingredients: BASE_INGREDIENTS }),
    });

    const byId = await svc.getIngredientSubstitutions({
      userId: "u1",
      ingredientId: BUTTER._id,
      now: NOW,
    });
    assert.equal(byId.source.normalizedName, "unsalted butter");
    assert.equal(byId.source.hasCuratedRule, true);

    const byAlias = await svc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "BUTTER",
      now: NOW,
    });
    assert.equal(byAlias.source.normalizedName, "unsalted butter");

    await assert.rejects(
      () =>
        svc.getIngredientSubstitutions({
          userId: "u1",
          ingredientId: BUTTER._id,
          ingredientName: "olive oil",
          now: NOW,
        }),
      (err) => err.code === "CONFLICTING_IDENTIFIER"
    );

    const dupIngA = makeIng("dup-1", "Mystery Spice A", { aliases: ["mystery"] });
    const dupIngB = makeIng("dup-2", "Mystery Spice B", { aliases: ["mystery"] });
    const ambigSvc = createSubstitutionService({
      deps: makeDeps({ ingredients: [dupIngA, dupIngB] }),
    });
    await assert.rejects(
      () => ambigSvc.getIngredientSubstitutions({ userId: "u1", ingredientName: "mystery", now: NOW }),
      (err) => err.code === "AMBIGUOUS_INGREDIENT"
    );

    await assert.rejects(
      () => svc.getIngredientSubstitutions({ userId: "u1", ingredientName: "unobtainium", now: NOW }),
      (err) => err.code === "INGREDIENT_NOT_FOUND"
    );
  });

  it("resolves seeded recipe lines where ingredientId is null and rejects missing/unpublished recipes", async () => {
    const recipe = {
      _id: "rec-1",
      slug: "garlic-butter-pasta",
      name: "Garlic Butter Pasta",
      category: "dinner",
      isPublished: true,
      ingredients: [
        { ingredientId: null, name: "butter", quantity: 2, unit: "tbsp", notes: "for sautéing", required: true },
      ],
      instructions: ["Sauté garlic in butter over medium heat."],
    };

    const svc = createSubstitutionService({
      deps: makeDeps({ ingredients: BASE_INGREDIENTS, recipe }),
    });

    const result = await svc.getIngredientSubstitutions({
      userId: "u1",
      recipeId: "rec-1",
      ingredientName: "butter",
      now: NOW,
    });
    assert.equal(result.source.quantity, 2);
    assert.equal(result.source.unit, "tbsp");
    assert.equal(result.recipeContext.primaryContext, "sauteing");

    const unpubSvc = createSubstitutionService({
      deps: makeDeps({
        ingredients: BASE_INGREDIENTS,
        recipe: { ...recipe, isPublished: false },
      }),
    });
    await assert.rejects(
      () =>
        unpubSvc.getIngredientSubstitutions({
          userId: "u1",
          recipeId: "rec-1",
          ingredientName: "butter",
          now: NOW,
        }),
      (err) => err.code === "RECIPE_NOT_FOUND"
    );
  });
});

describe("recipe context eligibility", () => {
  it("uses general-only candidates when context is uncertain and excludes conflicting excludedContexts", async () => {
    assert.equal(
      inferRecipeContext({ recipe: null, recipeLine: null, explicitContext: null }).contextSource,
      "uncertain"
    );

    const svc = createSubstitutionService({
      deps: makeDeps({ ingredients: BASE_INGREDIENTS }),
    });

    // Lemon juice -> sumac is NOT allowed in "general", lime juice & red wine vinegar?
    // Check: lemon juice -> lime juice allows "general"; red wine vinegar & sumac do NOT.
    const uncertain = await svc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "lemon juice",
      now: NOW,
    });
    assert.deepEqual(
      uncertain.substitutes.map((s) => s.normalizedName),
      ["lime juice"]
    );
    assert.equal(uncertain.excludedCountByReason.context, 2);

    // Egg -> scrambling excludes BOTH chia seeds and banana!
    const scrambled = await svc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "egg",
      context: "scrambling",
      now: NOW,
    });
    assert.equal(scrambled.substitutes.length, 0);
    assert.equal(scrambled.excludedCountByReason.context, 2);

    // Butter -> whipping excludes both oils!
    const whipped = await svc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "unsalted butter",
      context: "whipping",
      now: NOW,
    });
    assert.equal(whipped.substitutes.length, 0);
    assert.equal(whipped.excludedCountByReason.context, 2);
  });
});

describe("allergy, dietary, excluded-ingredient & fail-closed safety", () => {
  it("enforces allergy aliases and custom allergens unconditionally, and fails closed on unverified metadata (including coconut)", async () => {
    // 1. Live DB ingredient with missing allergens array -> fails closed!
    const unverifiedOil = makeIng("ing-unv-oil", "Olive Oil", {
      category: "oil",
      allergens: undefined,
    });
    const unverifiedSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { allergies: ["milk"] } },
        ingredients: BASE_INGREDIENTS.map((i) =>
          i.normalizedName === "olive oil" ? unverifiedOil : i
        ),
      }),
    });
    const unvResult = await unverifiedSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "unsalted butter",
      now: NOW,
    });
    assert.equal(
      unvResult.substitutes.some((s) => s.normalizedName === "olive oil"),
      false
    );
    assert.equal(unvResult.excludedCountByReason.unverifiedAllergens, 1);

    // 2. Coconut custom allergy regression:
    //    (a) Approved default catalog must NEVER recommend light coconut milk for heavy cream/whole milk.
    const defaultSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { allergies: ["coconut"] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const creamRes = await defaultSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "heavy cream",
      context: "curry",
      now: NOW,
    });
    assert.equal(
      creamRes.substitutes.some((s) => s.normalizedName.includes("coconut")),
      false
    );

    //    (b) Even with an injected rule targeting light coconut milk without verified coconut metadata,
    //        fail-closed logic blocks approval when allergenMetadataVerified !== true or live allergens missing.
    const fakeCatalog = {
      size: 1,
      getRule: () => ({
        sourceNormalizedName: "heavy cream",
        culinaryFunctions: ["creamy-base"],
        substitutes: [
          {
            targetNormalizedName: "light coconut milk",
            contexts: ["curry"],
            excludedContexts: [],
            ratio: null,
            verifiedAllergens: [],
            allergenMetadataVerified: false,
            compatibleDiets: ["vegan"],
            tasteDifference: "Coconut flavor.",
            textureDifference: "Lighter.",
            cookingAdjustment: "Simmer.",
            baseCompatibilityScore: 80,
          },
        ],
      }),
    };
    const cocoSvc = createSubstitutionService({
      catalog: fakeCatalog,
      deps: makeDeps({
        user: { preferences: { allergies: ["coconut"] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const cocoRes = await cocoSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "heavy cream",
      context: "curry",
      now: NOW,
    });
    assert.equal(cocoRes.substitutes.length, 0);
    assert.equal(cocoRes.excludedCountByReason.unverifiedAllergens, 1);

    // 3. Sesame alias conflict ("tahini" / "sesame seed" -> "sesame") blocks tahini for peanut butter swap.
    const sesameSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { allergies: ["sesame seed"] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const pbRes = await sesameSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "natural peanut butter",
      context: "sauce",
      now: NOW,
    });
    assert.equal(pbRes.substitutes.length, 0);
    assert.equal(pbRes.excludedCountByReason.allergy, 1);
  });

  it("enforces vegan/vegetarian/eggetarian hierarchy and excludedIngredients separately from allergies", async () => {
    // Vegetable broth -> water (vegan) & chicken broth (non-vegetarian)
    const vegSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { diet: ["vegetarian"], excludedIngredients: [] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const brothVeg = await vegSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "vegetable broth",
      context: "soup",
      now: NOW,
    });
    assert.deepEqual(
      brothVeg.substitutes.map((s) => s.normalizedName),
      ["water"]
    );
    assert.equal(brothVeg.excludedCountByReason.diet, 1);
    assert.equal(brothVeg.excludedCountByReason.allergy, 0);

    // Maple syrup -> honey is vegetarian-compatible but NOT vegan!
    const veganSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { diet: ["vegan"] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const mapleVegan = await veganSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "maple syrup",
      context: "baking",
      now: NOW,
    });
    assert.deepEqual(
      mapleVegan.substitutes.map((s) => s.normalizedName),
      ["brown sugar"]
    );
    assert.equal(mapleVegan.excludedCountByReason.diet, 1);

    // excludedIngredients filters independently by normalizedName or alias
    const exclSvc = createSubstitutionService({
      deps: makeDeps({
        user: { preferences: { excludedIngredients: ["extra virgin olive oil"] } },
        ingredients: BASE_INGREDIENTS,
      }),
    });
    const butterExcl = await exclSvc.getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "unsalted butter",
      context: "sauteing",
      now: NOW,
    });
    assert.deepEqual(
      butterExcl.substitutes.map((s) => s.normalizedName),
      ["vegetable oil"]
    );
    assert.equal(butterExcl.excludedCountByReason.excludedIngredient, 1);
    assert.equal(butterExcl.excludedCountByReason.allergy, 0);
  });
});

describe("pantry availability, ratios, deterministic ranking & privacy", () => {
  it("classifies sufficient, expiring-soon, low-stock, partial-shortfall, expired-only, and unknown-quantity accurately and ranks deterministically", async () => {
    // Source: whole milk, 2 cups, baking -> soy milk (exact), water (depends_on_recipe)
    const pantryItems = [
      {
        _id: "p-soy",
        ingredientId: SOY_MILK,
        quantity: 600,
        unit: "ml", // 2 cups = 480ml -> sufficient, fresh!
        expiryDate: new Date("2027-01-15T00:00:00.000Z"),
        lowStockThreshold: 100,
        notes: "SECRET_SOY_NOTE",
      },
      {
        _id: "p-water",
        ingredientId: WATER,
        quantity: 1000,
        unit: "ml", // ratio is depends_on_recipe -> quantity_unknown!
        expiryDate: null,
        notes: "SECRET_WATER_NOTE",
      },
    ];

    const deps = makeDeps({
      user: { _id: "user-secret-id", email: "user@example.com", preferences: {} },
      pantryItems,
      ingredients: BASE_INGREDIENTS,
    });
    const svc = createSubstitutionService({ deps });

    const res = await svc.getIngredientSubstitutions({
      userId: "user-secret-id",
      ingredientName: "whole milk",
      context: "baking",
      quantity: 2,
      unit: "cup",
      now: NOW,
    });

    assert.deepEqual(deps.calls.lastPantryFilter, { userId: "user-secret-id" });
    assert.equal(deps.calls.writes, 0);
    assert.equal(res.safetyNotice, SUBSTITUTION_SAFETY_NOTICE);

    assert.equal(res.substitutes[0].normalizedName, "unsweetened soy milk");
    assert.equal(res.substitutes[0].pantry.status, "available_sufficient");
    assert.equal(res.substitutes[0].suggestedQuantity.quantity, 2);
    assert.equal(res.substitutes[0].suggestedQuantity.isPrecise, true);

    assert.equal(res.substitutes[1].normalizedName, "water");
    assert.equal(res.substitutes[1].pantry.status, "quantity_unknown");
    assert.equal(res.substitutes[1].suggestedQuantity.dependsOnRecipe, true);
    assert.equal(res.substitutes[1].suggestedQuantity.isPrecise, false);
    assert.equal(res.substitutes[1].pantry.reason, "depends_on_recipe");

    // Zero PII, user IDs, emails, or pantry notes leaked
    const serialized = JSON.stringify(res);
    for (const secret of [
      "user-secret-id",
      "user@example.com",
      "SECRET_SOY_NOTE",
      "SECRET_WATER_NOTE",
      "p-soy",
      "p-water",
    ]) {
      assert.equal(serialized.includes(secret), false, `Leaked secret: ${secret}`);
    }
  });

  it("ranks fresh sufficient ahead of expiring-soon and low-stock, treats expired-only as unavailable, and handles null/unconvertible ratios", async () => {
    // Source: unsalted butter, 2 tbsp, roasting -> olive oil (0.75x = 1.5tbsp = 22.5ml), vegetable oil (0.75x = 22.5ml)
    const butterRes = await createSubstitutionService({
      deps: makeDeps({
        ingredients: BASE_INGREDIENTS,
        pantryItems: [
          {
            _id: "p-olive",
            ingredientId: OLIVE_OIL,
            quantity: 100,
            unit: "ml",
            expiryDate: new Date("2026-12-25T00:00:00.000Z"), // expiring_soon -> tier 1!
          },
          {
            _id: "p-veg",
            ingredientId: VEG_OIL,
            quantity: 100,
            unit: "ml",
            expiryDate: new Date("2027-02-01T00:00:00.000Z"), // fresh sufficient -> tier 0!
          },
        ],
      }),
    }).getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "unsalted butter",
      context: "roasting",
      quantity: 2,
      unit: "tbsp",
      expiringSoonDays: 7,
      now: NOW,
    });

    assert.deepEqual(
      butterRes.substitutes.map((s) => s.normalizedName),
      ["vegetable oil", "olive oil"]
    );
    assert.equal(butterRes.substitutes[0].pantry.status, "available_sufficient");
    assert.equal(butterRes.substitutes[1].pantry.expiryStatus, "expiring_soon");

    // Expired-only stock -> unavailable with hasExpiredOnly: true
    // Partial shortfall -> available_low_stock with exact shortfallCanonical
    const shortfallRes = await createSubstitutionService({
      deps: makeDeps({
        ingredients: BASE_INGREDIENTS,
        pantryItems: [
          {
            _id: "p-olive-exp",
            ingredientId: OLIVE_OIL,
            quantity: 500,
            unit: "ml",
            expiryDate: new Date("2026-12-20T00:00:00.000Z"),
          },
          {
            _id: "p-veg-low",
            ingredientId: VEG_OIL,
            quantity: 10,
            unit: "ml", // need 22.5ml -> shortfall 12.5ml
            expiryDate: null,
          },
        ],
      }),
    }).getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "unsalted butter",
      context: "roasting",
      quantity: 2,
      unit: "tbsp",
      now: NOW,
    });

    assert.equal(shortfallRes.substitutes[0].normalizedName, "vegetable oil");
    assert.equal(shortfallRes.substitutes[0].pantry.status, "available_low_stock");
    assert.equal(shortfallRes.substitutes[0].pantry.shortfallCanonical, 12.5);
    assert.equal(shortfallRes.substitutes[1].normalizedName, "olive oil");
    assert.equal(shortfallRes.substitutes[1].pantry.status, "unavailable");
    assert.equal(shortfallRes.substitutes[1].pantry.hasExpiredOnly, true);

    // Null ratio (lemon juice -> sumac) and incompatible target conversion (cornstarch -> flour mass vs tbsp!)
    const sumacRes = await createSubstitutionService({
      deps: makeDeps({
        ingredients: BASE_INGREDIENTS,
        pantryItems: [{ _id: "p-sumac", ingredientId: SUMAC, quantity: 30, unit: "ml", expiryDate: null }],
      }),
    }).getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "lemon juice",
      context: "salad",
      quantity: 2,
      unit: "tbsp",
      now: NOW,
    });
    const sumac = sumacRes.substitutes.find((s) => s.normalizedName === "sumac");
    assert.equal(sumac.suggestedQuantity, null);
    assert.equal(sumac.pantry.status, "quantity_unknown");
    assert.equal(sumac.pantry.reason, "no_reliable_ratio");

    const flourRes = await createSubstitutionService({
      deps: makeDeps({
        ingredients: BASE_INGREDIENTS,
        pantryItems: [{ _id: "p-flour", ingredientId: FLOUR, quantity: 500, unit: "g", expiryDate: null }],
      }),
    }).getIngredientSubstitutions({
      userId: "u1",
      ingredientName: "cornstarch",
      context: "thickening",
      quantity: 1,
      unit: "tbsp",
      now: NOW,
    });
    // Ratio is 1 tbsp cornstarch -> 2 tbsp flour, while flour canonical unit is mass (g) with no override
    assert.equal(flourRes.substitutes[0].suggestedQuantity.quantity, 2);
    assert.equal(flourRes.substitutes[0].pantry.status, "quantity_unknown");
    assert.equal(flourRes.substitutes[0].pantry.reason, "incompatible_dimension");
  });
});
