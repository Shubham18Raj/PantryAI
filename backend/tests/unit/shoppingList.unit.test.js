const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
  calculateShoppingList,
} = require("../../src/services/shoppingListService");

describe("shoppingListService pure calculation", () => {
  const now = new Date("2026-12-20T12:00:00.000Z");

  const ids = {
    plan: new mongoose.Types.ObjectId().toHexString(),
    flour: new mongoose.Types.ObjectId().toHexString(),
    potato: new mongoose.Types.ObjectId().toHexString(),
    oil: new mongoose.Types.ObjectId().toHexString(),
    milk: new mongoose.Types.ObjectId().toHexString(),
    salt: new mongoose.Types.ObjectId().toHexString(),
    r1: new mongoose.Types.ObjectId().toHexString(),
    r2: new mongoose.Types.ObjectId().toHexString(),
    r3: new mongoose.Types.ObjectId().toHexString(),
    missingRecipe: new mongoose.Types.ObjectId().toHexString(),
  };

  const baseIngredients = [
    {
      _id: ids.flour,
      name: "All-Purpose Flour",
      normalizedName: "all-purpose flour",
      aliases: ["flour"],
      unitType: "mass",
      canonicalUnit: "g",
      defaultUnit: "g",
      unitConversions: {},
    },
    {
      _id: ids.potato,
      name: "Potato",
      normalizedName: "potato",
      aliases: ["aloo", "potatoes"],
      unitType: "count",
      canonicalUnit: "piece",
      defaultUnit: "piece",
      unitConversions: { small: 1, medium: 1, large: 1 },
    },
    {
      _id: ids.oil,
      name: "Olive Oil",
      normalizedName: "olive oil",
      aliases: [],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tbsp",
      unitConversions: {},
    },
    {
      _id: ids.milk,
      name: "Whole Milk",
      normalizedName: "whole milk",
      aliases: ["milk"],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "cup",
      unitConversions: {},
    },
    {
      _id: ids.salt,
      name: "Salt",
      normalizedName: "salt",
      aliases: [],
      unitType: "volume",
      canonicalUnit: "ml",
      defaultUnit: "tsp",
      unitConversions: {},
    },
  ];

  it("scales servings up, down, and fractionally and aggregates compatible units across meals", () => {
    const mealPlan = {
      _id: ids.plan,
      meals: [
        { date: "2026-12-21", mealType: "lunch", recipeId: ids.r1, servings: 4, status: "planned" }, // 2x
        { date: "2026-12-22", mealType: "dinner", recipeId: ids.r1, servings: 1, status: "planned" }, // 0.5x
        { date: "2026-12-23", mealType: "dinner", recipeId: ids.r2, servings: 3, status: "planned" }, // 1.5x
      ],
    };
    const recipes = [
      {
        _id: ids.r1,
        name: "Flatbread",
        servings: 2,
        ingredients: [{ ingredientId: ids.flour, name: "flour", quantity: 200, unit: "g", required: true }],
      },
      {
        _id: ids.r2,
        name: "Thick Dough",
        servings: 2,
        ingredients: [{ ingredientId: null, name: "flour", quantity: 0.2, unit: "kg", required: true }],
      },
    ];
    // Total flour needed: 200*2 + 200*0.5 + 200*1.5 = 400 + 100 + 300 = 800 g
    const result = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems: [{ _id: "p1", ingredientId: ids.flour, quantity: 0.5, unit: "kg", expiryDate: null }],
      now,
    });

    assert.equal(result.summary.totalGroups, 1);
    assert.equal(result.summary.insufficientCount, 1);
    assert.equal(result.items[0].status, "insufficient");
    assert.equal(result.items[0].canonicalUnit, "g");
    assert.equal(result.items[0].requiredQuantity, 800);
    assert.equal(result.items[0].availableQuantity, 500);
    assert.equal(result.items[0].shortfallQuantity, 300);
  });

  it("merges different names ('aloo' and 'potato') resolving to one Ingredient ID even with empty pantry", () => {
    const mealPlan = {
      _id: ids.plan,
      meals: [
        { date: "2026-12-21", mealType: "breakfast", recipeId: ids.r1, servings: 2, status: "planned" },
        { date: "2026-12-22", mealType: "dinner", recipeId: ids.r2, servings: 2, status: "planned" },
      ],
    };
    const recipes = [
      {
        _id: ids.r1,
        name: "Aloo Poha",
        servings: 2,
        ingredients: [{ ingredientId: null, name: "aloo", quantity: 2, unit: "small", required: true }],
      },
      {
        _id: ids.r2,
        name: "Roast Potato",
        servings: 2,
        ingredients: [{ ingredientId: null, name: "potato", quantity: 3, unit: "medium", required: true }],
      },
    ];

    const result = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems: [],
      now,
    });

    assert.equal(result.summary.totalGroups, 1);
    assert.equal(result.summary.unavailableCount, 1);
    assert.equal(result.items[0].ingredientId, ids.potato);
    assert.equal(result.items[0].requiredQuantity, 5);
    assert.equal(result.items[0].availableQuantity, 0);
    assert.equal(result.items[0].shortfallQuantity, 5);
    assert.equal(result.items[0].sources.length, 2);
  });

  it("handles ambiguous catalog matches, unresolved explicit IDs without fallback, and unlinked names without pantry deduction", () => {
    const dupA = new mongoose.Types.ObjectId().toHexString();
    const dupB = new mongoose.Types.ObjectId().toHexString();
    const missingIngId = new mongoose.Types.ObjectId().toHexString();

    const mealPlan = {
      _id: ids.plan,
      meals: [
        { date: "2026-12-21", mealType: "lunch", recipeId: ids.r1, servings: 2, status: "planned" },
      ],
    };
    const recipes = [
      {
        _id: ids.r1,
        name: "Edge Case Meal",
        servings: 2,
        ingredients: [
          { ingredientId: null, name: "shared-alias", quantity: 1, unit: "piece", required: true },
          { ingredientId: missingIngId, name: "potato", quantity: 2, unit: "piece", required: true },
          { ingredientId: null, name: "mystery spice", quantity: 1, unit: "tsp", required: true },
        ],
      },
    ];
    const catalog = [
      ...baseIngredients,
      {
        _id: dupA,
        name: "Item A",
        normalizedName: "item a",
        aliases: ["shared-alias"],
        unitType: "count",
        canonicalUnit: "piece",
        defaultUnit: "piece",
        unitConversions: {},
      },
      {
        _id: dupB,
        name: "Item B",
        normalizedName: "item b",
        aliases: ["shared-alias"],
        unitType: "count",
        canonicalUnit: "piece",
        defaultUnit: "piece",
        unitConversions: {},
      },
    ];
    const pantryItems = [
      { _id: "p1", ingredientId: ids.potato, quantity: 10, unit: "piece", expiryDate: null },
      { _id: "p2", ingredientId: dupA, quantity: 5, unit: "piece", expiryDate: null },
    ];

    const result = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: catalog,
      pantryItems,
      now,
    });

    const byKey = new Map(result.items.map((i) => [i.matchMethod, i]));
    assert.equal(byKey.get("alias_ambiguous").status, "ambiguous");
    assert.equal(byKey.get("alias_ambiguous").availableQuantity, null);
    assert.equal(byKey.get("alias_ambiguous").needsManualReview, true);

    // Explicit missing ingredientId MUST NOT fall back to "potato"
    assert.equal(byKey.get("id_unresolved").status, "unconvertible");
    assert.equal(byKey.get("id_unresolved").availableQuantity, null);
    assert.equal(byKey.get("id_unresolved").needsManualReview, true);

    // Unlinked name MUST NOT deduct pantry stock
    assert.equal(byKey.get("unlinked_name").status, "unconvertible");
    assert.equal(byKey.get("unlinked_name").availableQuantity, null);
  });

  it("preserves mixed convertible, unconvertible, and unspecified quantities and never marks them sufficient", () => {
    const mealPlan = {
      _id: ids.plan,
      meals: [
        { date: "2026-12-21", mealType: "dinner", recipeId: ids.r1, servings: 2, status: "planned" },
        { date: "2026-12-22", mealType: "dinner", recipeId: ids.r2, servings: 2, status: "planned" },
      ],
    };
    const recipes = [
      {
        _id: ids.r1,
        name: "Measure In Grams",
        servings: 2,
        ingredients: [
          { ingredientId: ids.flour, name: "flour", quantity: 300, unit: "g", required: true },
        ],
      },
      {
        _id: ids.r2,
        name: "Measure In Cups And Dust",
        servings: 2,
        ingredients: [
          { ingredientId: ids.flour, name: "flour", quantity: 0.5, unit: "cup", required: true }, // incompatible
          { ingredientId: ids.flour, name: "flour", quantity: null, unit: null, notes: "for dusting", required: true },
        ],
      },
    ];

    const result = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems: [{ _id: "p1", ingredientId: ids.flour, quantity: 500, unit: "g", expiryDate: null }],
      now,
    });

    assert.equal(result.summary.unconvertibleCount, 1);
    assert.equal(result.summary.coveredCount, 0);
    const item = result.items[0];
    assert.equal(item.status, "unconvertible");
    assert.equal(item.needsManualReview, true);
    assert.equal(item.requiredQuantity, 300);
    assert.equal(item.availableQuantity, 500);
    assert.equal(item.shortfallQuantity, 0);
    assert.equal(item.unconvertibleEntries.length, 1);
    assert.equal(item.unconvertibleEntries[0].reason, "incompatible_dimension");
    assert.equal(item.hasUnspecifiedQuantity, true);
    assert.equal(item.unspecifiedEntries.length, 1);
  });

  it("handles invalid recipe.servings without division by zero", () => {
    const mealPlan = {
      _id: ids.plan,
      meals: [
        { date: "2026-12-21", mealType: "lunch", recipeId: ids.r1, servings: 2, status: "planned" },
      ],
    };
    const recipes = [
      {
        _id: ids.r1,
        name: "Corrupt Recipe",
        servings: 0,
        ingredients: [
          { ingredientId: ids.potato, name: "potato", quantity: 2, unit: "piece", required: true },
        ],
      },
    ];

    const result = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems: [],
      now,
    });

    assert.equal(result.meta.unavailableRecipes.length, 1);
    assert.equal(result.meta.unavailableRecipes[0].reason, "invalid_recipe_servings");
    assert.equal(result.items[0].status, "unconvertible");
    assert.equal(
      result.items[0].unconvertibleEntries[0].reason,
      "invalid_recipe_servings"
    );
  });

  it("excludes expired stock, hides sufficient items, skips cooked/skipped meals, toggles optional, reports missing recipes, and does not mutate inputs", () => {
    const mealPlan = Object.freeze({
      _id: ids.plan,
      meals: [
        Object.freeze({ date: "2026-12-21", mealType: "breakfast", recipeId: ids.r1, servings: 2, status: "planned" }),
        Object.freeze({ date: "2026-12-22", mealType: "lunch", recipeId: ids.r2, servings: 2, status: "cooked" }),
        Object.freeze({ date: "2026-12-23", mealType: "dinner", recipeId: ids.r2, servings: 2, status: "skipped" }),
        Object.freeze({ date: "2026-12-24", mealType: "snack", recipeId: ids.missingRecipe, servings: 1, status: "planned" }),
      ],
    });
    const recipes = [
      Object.freeze({
        _id: ids.r1,
        name: "Breakfast Bowl",
        servings: 2,
        ingredients: [
          Object.freeze({ ingredientId: ids.oil, name: "olive oil", quantity: 1, unit: "tbsp", required: true }), // covered!
          Object.freeze({ ingredientId: ids.milk, name: "whole milk", quantity: 1, unit: "cup", required: true }), // expired!
          Object.freeze({ ingredientId: ids.salt, name: "salt", quantity: 1, unit: "tsp", required: false }), // optional
        ],
      }),
      Object.freeze({
        _id: ids.r2,
        name: "Ignored Cooked Meal",
        servings: 2,
        ingredients: [
          Object.freeze({ ingredientId: ids.potato, name: "potato", quantity: 5, unit: "piece", required: true }),
        ],
      }),
    ];
    const pantryItems = [
      Object.freeze({ _id: "p1", ingredientId: ids.oil, quantity: 2, unit: "tbsp", expiryDate: null }),
      Object.freeze({ _id: "p2", ingredientId: ids.milk, quantity: 2, unit: "cup", expiryDate: "2026-12-19" }),
    ];

    const defaultRes = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems,
      includeOptional: false,
      now,
    });
    assert.equal(defaultRes.meta.mealsEvaluated, 2); // planned breakfast + planned missingRecipe
    assert.equal(defaultRes.meta.unavailableRecipes.length, 1);
    assert.equal(defaultRes.meta.unavailableRecipes[0].recipeId, ids.missingRecipe);
    assert.equal(defaultRes.summary.coveredCount, 1); // olive oil excluded from items
    assert.equal(defaultRes.summary.toBuyCount, 1); // milk only
    assert.equal(defaultRes.items[0].ingredientId, ids.milk);
    assert.equal(defaultRes.items[0].status, "unavailable");
    assert.equal(defaultRes.items[0].expiredStock, true);
    assert.equal(defaultRes.items[0].availableQuantity, 0);
    assert.equal(defaultRes.items[0].shortfallQuantity, 240);

    const withOptional = calculateShoppingList({
      mealPlan,
      recipes,
      ingredients: baseIngredients,
      pantryItems,
      includeOptional: true,
      now,
    });
    assert.equal(withOptional.summary.toBuyCount, 2); // milk + salt
    assert.deepEqual(
      withOptional.items.map((i) => i.normalizedName),
      ["salt", "whole milk"] // deterministic alphabetical within status "unavailable"
    );
  });
});
