const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const User = require("../../src/models/User");
const Recipe = require("../../src/models/Recipe");
const {
  RECIPE_SORT_OPTIONS,
  listRecipesQuerySchema,
  searchRecipesQuerySchema,
  recipeIdParamSchema,
  seedRecipeSchema,
} = require("../../src/validators/recipeValidators");

const validateDoc = async (doc) => {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    return error;
  }
};

const buildValidRecipe = (overrides = {}) => ({
  slug: "quick-vegetable-poha",
  name: "Quick Vegetable Poha",
  description:
    "Light flattened rice cooked with mustard seeds, turmeric, peas, and fresh herbs.",
  category: "breakfast",
  cuisine: "indian",
  difficulty: "easy",
  prepTime: 10,
  cookingTime: 15,
  servings: 2,
  dietaryTags: ["vegan", "vegetarian", "dairy-free", "gluten-free"],
  allergens: [],
  ingredients: [
    {
      ingredientId: null,
      name: "Flattened Rice",
      quantity: 1.5,
      unit: "cup",
      notes: "rinsed and drained",
      required: true,
    },
    {
      name: "Green Peas",
      quantity: 0.5,
      unit: "cup",
    },
  ],
  instructions: [
    "Rinse the flattened rice briefly and let it drain in a colander.",
    "Temper mustard seeds in warm oil, add peas, turmeric, and rice, then toss gently.",
  ],
  nutrition: {
    perServing: true,
    calories: 240,
    protein: 5.5,
    carbohydrates: 42,
    fat: 6,
    source: "PantryAI estimate",
  },
  imageUrl: "https://cdn.example.com/recipes/poha.jpg",
  source: {
    name: "PantryAI Curated",
    url: "https://pantryai.example.com/recipes/quick-vegetable-poha",
    license: "original",
    attribution: "Authored by PantryAI team",
  },
  ...overrides,
});

describe("Recipe model schema & validation", () => {
  it("accepts a complete valid Recipe document with zero validation errors", async () => {
    const recipe = new Recipe(buildValidRecipe());
    const error = await validateDoc(recipe);
    assert.equal(error, null);
    assert.equal(recipe.collection.name, "recipes");
    assert.equal(recipe.isCurated, true);
    assert.equal(recipe.isPublished, true);
    assert.equal(recipe.createdBy, null);
    assert.equal(recipe.ingredients[0].ingredientId, null);
    assert.equal(recipe.ingredients[1].required, true);
    assert.equal(recipe.ingredients[1].ingredientId, null);
  });

  it("applies secure optional/nullable defaults when only required fields are provided", async () => {
    const minimal = new Recipe({
      slug: "simple-toast",
      name: "Simple Toast",
      description: "Crisp toasted bread slices served warm for a quick meal.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 5,
      servings: 1,
      ingredients: [{ name: "bread slice" }],
      instructions: ["Toast bread until golden brown and serve warm."],
    });

    const error = await validateDoc(minimal);
    assert.equal(error, null);
    assert.equal(minimal.category, null);
    assert.equal(minimal.prepTime, null);
    assert.deepEqual(minimal.dietaryTags, []);
    assert.deepEqual(minimal.allergens, []);
    assert.equal(minimal.nutrition, null);
    assert.equal(minimal.imageUrl, null);
    assert.equal(minimal.source, null);
    assert.equal(minimal.createdBy, null);
    assert.equal(minimal.isCurated, true);
    assert.equal(minimal.isPublished, true);
    assert.equal(minimal.ingredients[0].ingredientId, null);
    assert.equal(minimal.ingredients[0].quantity, null);
    assert.equal(minimal.ingredients[0].unit, null);
    assert.equal(minimal.ingredients[0].notes, null);
    assert.equal(minimal.ingredients[0].required, true);
  });

  it("configures timestamps and strips internal fields in toJSON", () => {
    assert.equal(Recipe.schema.options.timestamps, true);
    const adminId = new mongoose.Types.ObjectId();
    const recipe = new Recipe(buildValidRecipe({ createdBy: adminId }));
    const json = recipe.toJSON();
    assert.equal("createdBy" in json, false);
    assert.equal("__v" in json, false);
    assert.equal(json.slug, "quick-vegetable-poha");
  });

  it("requires core fields and rejects empty documents", async () => {
    const empty = new Recipe({});
    const error = await validateDoc(empty);
    assert.ok(error);
    for (const field of [
      "slug",
      "name",
      "description",
      "cuisine",
      "difficulty",
      "cookingTime",
      "servings",
      "ingredients",
      "instructions",
    ]) {
      assert.ok(error.errors[field], `Expected validation error for ${field}`);
    }
  });

  it("validates slug format and rejects invalid slugs", async () => {
    for (const slug of [
      "a",
      "with space",
      "under_score",
      "-leading-hyphen",
      "trailing-hyphen-",
      "double--hyphen",
      "bad!char",
    ]) {
      const recipe = new Recipe(buildValidRecipe({ slug }));
      const error = await validateDoc(recipe);
      assert.ok(error?.errors.slug, `Expected slug error for "${slug}"`);
    }

    const valid = new Recipe(buildValidRecipe({ slug: "  Masala-Dosa-2  " }));
    assert.equal(await validateDoc(valid), null);
    assert.equal(valid.slug, "masala-dosa-2");
  });

  it("enforces enum restrictions on category, difficulty, and dietaryTags", async () => {
    const badCategory = new Recipe(buildValidRecipe({ category: "brunch" }));
    assert.ok((await validateDoc(badCategory))?.errors.category);

    const badDifficulty = new Recipe(buildValidRecipe({ difficulty: "expert" }));
    assert.ok((await validateDoc(badDifficulty))?.errors.difficulty);

    const badDiet = new Recipe(buildValidRecipe({ dietaryTags: ["keto"] }));
    assert.ok((await validateDoc(badDiet))?.errors["dietaryTags.0"]);

    const nullCategory = new Recipe(buildValidRecipe({ category: null }));
    assert.equal(await validateDoc(nullCategory), null);
  });

  it("reuses the exact User.preferences.diet enum without divergence", () => {
    const userDietEnum =
      User.schema.path("preferences").schema.path("diet").embeddedSchemaType
        .enumValues;
    const recipeDietEnum =
      Recipe.schema.path("dietaryTags").embeddedSchemaType.enumValues;

    assert.deepEqual([...recipeDietEnum], [...userDietEnum]);
    assert.ok(recipeDietEnum.includes("vegan"));
    assert.ok(recipeDietEnum.includes("vegetarian"));
    assert.ok(recipeDietEnum.includes("eggetarian"));
  });

  it("enforces numeric bounds and integer rules on prepTime, cookingTime, servings, and nutrition", async () => {
    for (const bad of [
      { prepTime: -1, field: "prepTime" },
      { prepTime: 10.5, field: "prepTime" },
      { prepTime: 1441, field: "prepTime" },
      { cookingTime: -5, field: "cookingTime" },
      { cookingTime: 12.2, field: "cookingTime" },
      { cookingTime: 1441, field: "cookingTime" },
      { servings: 0, field: "servings" },
      { servings: 2.5, field: "servings" },
      { servings: 51, field: "servings" },
      {
        nutrition: { calories: -10, protein: 5, carbohydrates: 10, fat: 2 },
        field: "nutrition.calories",
      },
      {
        nutrition: { calories: 100, protein: -1, carbohydrates: 10, fat: 2 },
        field: "nutrition.protein",
      },
      {
        nutrition: { calories: 100, protein: 5, carbohydrates: -3, fat: 2 },
        field: "nutrition.carbohydrates",
      },
      {
        nutrition: { calories: 100, protein: 5, carbohydrates: 10, fat: -0.5 },
        field: "nutrition.fat",
      },
    ]) {
      const { field, ...override } = bad;
      const recipe = new Recipe(buildValidRecipe(override));
      const error = await validateDoc(recipe);
      assert.ok(error?.errors[field], `Expected validation error for ${field}`);
    }

    const zeroCookTime = new Recipe(
      buildValidRecipe({ prepTime: 0, cookingTime: 0 })
    );
    assert.equal(await validateDoc(zeroCookTime), null);
  });

  it("rejects empty, oversized, or invalid ingredient and instruction arrays", async () => {
    const emptyIngredients = new Recipe(buildValidRecipe({ ingredients: [] }));
    assert.ok((await validateDoc(emptyIngredients))?.errors.ingredients);

    const tooManyIngredients = new Recipe(
      buildValidRecipe({
        ingredients: Array.from({ length: 101 }, (_, i) => ({
          name: `ingredient ${i}`,
        })),
      })
    );
    assert.ok((await validateDoc(tooManyIngredients))?.errors.ingredients);

    const badIngredient = new Recipe(
      buildValidRecipe({
        ingredients: [{ name: "   ", quantity: 0, unit: "   " }],
      })
    );
    const badIngErr = await validateDoc(badIngredient);
    assert.ok(badIngErr?.errors["ingredients.0.name"]);
    assert.ok(badIngErr?.errors["ingredients.0.quantity"]);
    assert.ok(badIngErr?.errors["ingredients.0.unit"]);

    const emptyInstructions = new Recipe(buildValidRecipe({ instructions: [] }));
    assert.ok((await validateDoc(emptyInstructions))?.errors.instructions);

    const tooManyInstructions = new Recipe(
      buildValidRecipe({
        instructions: Array.from({ length: 51 }, (_, i) => `Step ${i + 1} mix well.`),
      })
    );
    assert.ok((await validateDoc(tooManyInstructions))?.errors.instructions);

    const shortInstruction = new Recipe(buildValidRecipe({ instructions: ["  ab  "] }));
    assert.ok((await validateDoc(shortInstruction))?.errors["instructions.0"]);

    const validObjectId = new mongoose.Types.ObjectId();
    const withIngredientRef = new Recipe(
      buildValidRecipe({
        ingredients: [
          { ingredientId: validObjectId, name: "  Rice ", quantity: 1, unit: " Cup " },
        ],
      })
    );
    assert.equal(await validateDoc(withIngredientRef), null);
    assert.equal(
      String(withIngredientRef.ingredients[0].ingredientId),
      String(validObjectId)
    );
    assert.equal(withIngredientRef.ingredients[0].name, "rice");
    assert.equal(withIngredientRef.ingredients[0].unit, "cup");
  });

  it("normalizes case/whitespace and deduplicates dietaryTags and allergens", async () => {
    const recipe = new Recipe(
      buildValidRecipe({
        cuisine: "  Indian  ",
        category: "  BREAKFAST ",
        difficulty: "  EASY ",
        dietaryTags: ["  Vegan ", "VEGAN", "vegetarian", "  Vegetarian  "],
        allergens: [" Peanuts ", "peanuts", "MILK", "  milk  "],
      })
    );

    assert.equal(await validateDoc(recipe), null);
    assert.equal(recipe.cuisine, "indian");
    assert.equal(recipe.category, "breakfast");
    assert.equal(recipe.difficulty, "easy");
    assert.deepEqual(recipe.dietaryTags, ["vegan", "vegetarian"]);
    assert.deepEqual(recipe.allergens, ["peanuts", "milk"]);

    const shortAllergen = new Recipe(buildValidRecipe({ allergens: ["x"] }));
    assert.ok((await validateDoc(shortAllergen))?.errors["allergens.0"]);

    const nonStringTag = new Recipe(buildValidRecipe({ dietaryTags: [{}] }));
    assert.ok(await validateDoc(nonStringTag));
  });

  it("validates imageUrl and source.url as HTTP/HTTPS only", async () => {
    const invalidUrls = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://example.com/image.jpg",
      "file:///etc/passwd",
      "not-a-url",
      "   ",
    ];

    for (const url of invalidUrls) {
      const badImage = new Recipe(buildValidRecipe({ imageUrl: url }));
      assert.ok(
        (await validateDoc(badImage))?.errors.imageUrl,
        `Expected imageUrl rejection for "${url}"`
      );

      const badSource = new Recipe(
        buildValidRecipe({ source: { name: "Test", url } })
      );
      assert.ok(
        (await validateDoc(badSource))?.errors["source.url"],
        `Expected source.url rejection for "${url}"`
      );
    }

    const validHttp = new Recipe(
      buildValidRecipe({
        imageUrl: "http://example.com/photo.png",
        source: { name: "Test", url: "https://example.com/recipe" },
      })
    );
    assert.equal(await validateDoc(validHttp), null);

    const nullUrls = new Recipe(
      buildValidRecipe({
        imageUrl: null,
        source: { name: "PantryAI", url: null, license: "original" },
      })
    );
    assert.equal(await validateDoc(nullUrls), null);
  });

  it("defines the expected unique, text, filter, and multikey indexes", () => {
    const indexes = Recipe.schema.indexes();
    const byName = new Map(indexes.map(([spec, opts]) => [opts.name, { spec, opts }]));

    assert.deepEqual(byName.get("recipe_slug_unique")?.spec, { slug: 1 });
    assert.equal(byName.get("recipe_slug_unique")?.opts.unique, true);

    assert.deepEqual(byName.get("recipe_text_search_idx")?.spec, {
      name: "text",
      description: "text",
    });
    assert.deepEqual(byName.get("recipe_text_search_idx")?.opts.weights, {
      name: 5,
      description: 1,
    });

    assert.deepEqual(byName.get("recipe_published_created_idx")?.spec, {
      isPublished: 1,
      createdAt: -1,
      _id: -1,
    });

    assert.deepEqual(byName.get("recipe_filter_idx")?.spec, {
      isPublished: 1,
      cuisine: 1,
      difficulty: 1,
      cookingTime: 1,
    });

    assert.deepEqual(byName.get("recipe_category_idx")?.spec, {
      isPublished: 1,
      category: 1,
    });

    assert.deepEqual(byName.get("recipe_dietary_tags_idx")?.spec, {
      dietaryTags: 1,
    });
    assert.deepEqual(byName.get("recipe_allergens_idx")?.spec, {
      allergens: 1,
    });
  });
});

describe("Recipe Zod validators", () => {
  it("applies default page, limit, and sort for empty list queries", () => {
    const parsed = listRecipesQuerySchema.safeParse({});
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, {
      page: 1,
      limit: 12,
      sort: "newest",
    });
    assert.deepEqual([...RECIPE_SORT_OPTIONS], ["newest", "cookingTime", "name"]);
  });

  it("parses, normalizes, and deduplicates valid list query filters", () => {
    const parsed = listRecipesQuerySchema.safeParse({
      cuisine: "  Indian  ",
      category: "  BREAKFAST ",
      diet: "  Vegetarian ",
      difficulty: "  EASY ",
      maxCookingTime: "30",
      excludeAllergens: " Peanuts , MILK, peanuts ",
      page: "2",
      limit: "25",
      sort: "cookingTime",
    });

    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data, {
      cuisine: "indian",
      category: "breakfast",
      diet: "vegetarian",
      difficulty: "easy",
      maxCookingTime: 30,
      excludeAllergens: ["peanuts", "milk"],
      page: 2,
      limit: 25,
      sort: "cookingTime",
    });
  });

  it("accepts boundary pagination and maxCookingTime values", () => {
    const minBoundary = listRecipesQuerySchema.safeParse({
      page: "1",
      limit: "1",
      maxCookingTime: "0",
    });
    assert.equal(minBoundary.success, true);
    assert.equal(minBoundary.data.page, 1);
    assert.equal(minBoundary.data.limit, 1);
    assert.equal(minBoundary.data.maxCookingTime, 0);

    const maxBoundary = listRecipesQuerySchema.safeParse({
      page: "1000",
      limit: "50",
      maxCookingTime: "1440",
    });
    assert.equal(maxBoundary.success, true);
    assert.equal(maxBoundary.data.page, 1000);
    assert.equal(maxBoundary.data.limit, 50);
    assert.equal(maxBoundary.data.maxCookingTime, 1440);
  });

  it("rejects malformed or out-of-range integer query values without clamping", () => {
    const invalidCases = [
      { page: "0" },
      { page: "1001" },
      { page: "-1" },
      { page: "1.5" },
      { page: "1abc" },
      { page: "1e2" },
      { page: "" },
      { page: ["1", "2"] },
      { limit: "0" },
      { limit: "51" },
      { limit: "-5" },
      { limit: "12.0" },
      { limit: "abc" },
      { maxCookingTime: "-1" },
      { maxCookingTime: "1441" },
      { maxCookingTime: "20.5" },
      { maxCookingTime: "" },
    ];

    for (const input of invalidCases) {
      const result = listRecipesQuerySchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("rejects unsupported enum values, invalid sort, and unknown query keys", () => {
    for (const input of [
      { category: "brunch" },
      { diet: "keto" },
      { difficulty: "expert" },
      { sort: "oldest" },
      { sort: "cookingtime" },
      { sort: "" },
      { cuisine: "a" },
      { unknownKey: "value" },
    ]) {
      const result = listRecipesQuerySchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("rejects empty, malformed, oversized, or repeated excludeAllergens values", () => {
    for (const value of [
      "",
      "   ",
      "peanuts,",
      ",peanuts",
      "peanuts,,milk",
      "peanuts, ,milk",
      "x",
      "a".repeat(41),
      Array.from({ length: 21 }, (_, i) => `item${i}`).join(","),
      ["peanuts", "milk"],
    ]) {
      const result = listRecipesQuerySchema.safeParse({
        excludeAllergens: value,
      });
      assert.equal(
        result.success,
        false,
        `Expected excludeAllergens rejection for ${JSON.stringify(value)}`
      );
    }
  });

  it("validates search query q and rejects missing, blank, or oversized q", () => {
    const valid = searchRecipesQuerySchema.safeParse({
      q: "  masala dosa  ",
      diet: "vegan",
      page: "1",
      limit: "10",
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.q, "masala dosa");
    assert.equal(valid.data.diet, "vegan");
    assert.equal(valid.data.sort, "newest");

    for (const input of [
      {},
      { q: "" },
      { q: "   " },
      { q: "a".repeat(101) },
      { q: ["pasta", "rice"] },
      { q: "pasta", extra: "nope" },
    ]) {
      const result = searchRecipesQuerySchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected search query rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("validates recipe ID route parameters as strict 24-hex ObjectIds", () => {
    const validId = new mongoose.Types.ObjectId().toHexString();
    const ok = recipeIdParamSchema.safeParse({ id: `  ${validId}  ` });
    assert.equal(ok.success, true);
    assert.equal(ok.data.id, validId);

    for (const input of [
      {},
      { id: "" },
      { id: "not-an-object-id" },
      { id: "123456789012" }, // 12-char string accepted by ObjectId.isValid but not 24-hex
      { id: `${validId}0` },
      { id: validId, extra: "1" },
    ]) {
      const result = recipeIdParamSchema.safeParse(input);
      assert.equal(
        result.success,
        false,
        `Expected ID rejection for ${JSON.stringify(input)}`
      );
    }
  });

  it("validates valid seed recipe records, applies defaults, and normalizes fields", () => {
    const full = seedRecipeSchema.safeParse(
      buildValidRecipe({
        slug: "  Quick-Vegetable-Poha  ",
        cuisine: "  Indian ",
        category: " BREAKFAST ",
        difficulty: " EASY ",
        dietaryTags: [" Vegan ", "VEGAN", "vegetarian"],
        allergens: [" Peanuts ", "peanuts"],
      })
    );
    assert.equal(full.success, true);
    assert.equal(full.data.slug, "quick-vegetable-poha");
    assert.equal(full.data.cuisine, "indian");
    assert.equal(full.data.category, "breakfast");
    assert.equal(full.data.difficulty, "easy");
    assert.deepEqual(full.data.dietaryTags, ["vegan", "vegetarian"]);
    assert.deepEqual(full.data.allergens, ["peanuts"]);
    assert.equal(full.data.ingredients[0].name, "flattened rice");
    assert.equal(full.data.ingredients[1].ingredientId, null);
    assert.equal(full.data.ingredients[1].required, true);

    const minimal = seedRecipeSchema.safeParse({
      slug: "simple-toast",
      name: "Simple Toast",
      description: "Crisp toasted bread slices served warm for a quick meal.",
      cuisine: "international",
      difficulty: "easy",
      cookingTime: 5,
      servings: 1,
      ingredients: [{ name: "Bread Slice" }],
      instructions: ["Toast bread until golden brown and serve warm."],
    });
    assert.equal(minimal.success, true);
    assert.equal(minimal.data.category, null);
    assert.equal(minimal.data.prepTime, null);
    assert.deepEqual(minimal.data.dietaryTags, []);
    assert.deepEqual(minimal.data.allergens, []);
    assert.equal(minimal.data.nutrition, null);
    assert.equal(minimal.data.imageUrl, null);
    assert.equal(minimal.data.source, null);
    assert.equal(minimal.data.createdBy, null);
    assert.equal(minimal.data.isCurated, true);
    assert.equal(minimal.data.isPublished, true);
  });

  it("deduplicates repeated valid dietaryTags even when raw length exceeds enum count", () => {
    const userDietEnum =
      User.schema.path("preferences").schema.path("diet").embeddedSchemaType
        .enumValues;
    const rawTags = [
      ...userDietEnum,
      "  VEGAN ",
      "Vegetarian",
      "gluten-free",
    ];
    assert.ok(rawTags.length > userDietEnum.length);

    const parsed = seedRecipeSchema.safeParse(
      buildValidRecipe({ dietaryTags: rawTags })
    );
    assert.equal(parsed.success, true);
    assert.deepEqual(parsed.data.dietaryTags, [...userDietEnum]);
  });

  it("rejects invalid seed recipe records, bad URLs, and unknown keys", () => {
    for (const badOverride of [
      { slug: "bad_slug" },
      { category: "brunch" },
      { difficulty: "expert" },
      { dietaryTags: ["keto"] },
      { allergens: ["x"] },
      { prepTime: 1.5 },
      { cookingTime: 1441 },
      { servings: 0 },
      { ingredients: [] },
      { ingredients: [{ name: "salt", quantity: 0 }] },
      { ingredients: [{ name: "salt", unit: "   " }] },
      { ingredients: [{ name: "salt", ingredientId: "bad-id" }] },
      { ingredients: [{ name: "salt", extra: true }] },
      { instructions: [] },
      { instructions: ["ab"] },
      { imageUrl: "javascript:alert(1)" },
      { source: { name: "Test", url: "ftp://example.com/r" } },
      { nutrition: { calories: -5 } },
      { createdBy: "not-an-object-id" },
      { unexpectedField: true },
    ]) {
      const result = seedRecipeSchema.safeParse(buildValidRecipe(badOverride));
      assert.equal(
        result.success,
        false,
        `Expected seed recipe rejection for ${JSON.stringify(badOverride)}`
      );
    }
  });
});
