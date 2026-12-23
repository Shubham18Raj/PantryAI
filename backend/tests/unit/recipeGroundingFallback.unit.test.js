const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env"), quiet: true });
process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET && Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32
    ? process.env.JWT_SECRET
    : "test-secret-that-is-at-least-32-bytes-long";

const {
  GENERATION_MODE,
  isPersonalizedRecipeRequest,
  shouldUseZeroRecommendationFallback,
  buildZeroRecommendationFallbackReply,
} = require("../../src/services/ai/recipeGroundingFallback");
const { createAiService } = require("../../src/services/ai/aiService");
const { CONTEXT_BEGIN_MARKER } = require("../../src/services/ai/prompts");

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function makeBaseConfig() {
  return {
    enabled: true,
    provider: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen3:1.7b",
    numCtx: 4096,
    timeoutMs: 5000,
    healthTimeoutMs: 1000,
    limits: {
      MAX_HISTORY_MESSAGES_WITH_CONTEXT: 8,
      MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT: 3000,
    },
    contextLimits: { MAX_CONTEXT_CHARS: 5000 },
    safetyNotice:
      "Declared recipe allergen metadata cannot guarantee the absence of cross-contamination.",
  };
}

function makeZeroRecContext(overrides = {}) {
  return {
    preferences: {
      diet: [],
      cuisines: [],
      allergies: [],
      excludedIngredients: [],
    },
    pantry: {
      usableStock: [
        {
          name: "Potato",
          quantity: 500,
          unit: "small",
          expiryDate: "2026-12-25",
          expiryStatus: "expiring_soon",
          daysRemaining: 2,
          isLowStock: false,
        },
      ],
      expiredItems: [],
      lowStockAlerts: [],
    },
    recommendedRecipes: [],
    mealPlan: null,
    shopping: { toBuyCount: 0, coveredCount: 0, items: [] },
    contextUsed: {
      pantryItemsIncluded: 1,
      pantryItemsTruncated: 0,
      expiredItemsCount: 0,
      expiredItemsTruncated: 0,
      expiringSoonCount: 1,
      lowStockCount: 0,
      allergiesEnforcedCount: 0,
      recommendedRecipesIncluded: 0,
      plannedMealsIncluded: 0,
      shoppingListToBuyCount: 0,
    },
    ...overrides,
  };
}

describe("isPersonalizedRecipeRequest intent detection", () => {
  it("matches personalized pantry-based meal and recipe recommendation requests", () => {
    const positives = [
      "suggest a meal using my pantry",
      "What can I cook with my ingredients?",
      "recommend a recipe based on what I have",
      "What should I make tonight with what’s in my kitchen?",
      "Suggest a dinner using my potatoes",
      "Find a recipe from my fridge",
      "What can I prepare with available ingredients?",
      "Any lunch ideas using my expiring ingredients?",
      "What should I eat based on my pantry?",
      "I only have potatoes, what can I cook?",
    ];

    for (const msg of positives) {
      assert.equal(
        isPersonalizedRecipeRequest(msg),
        true,
        `Expected personalized recipe intent for: "${msg}"`
      );
    }
  });

  it("does not trigger for general cooking questions, generic recipes, or ambiguous/inventory messages", () => {
    const negatives = [
      "How do I boil potatoes?",
      "Explain how roasting works.",
      "What is sautéing?",
      "Explain the difference between roasting and baking.",
      "How do I mince garlic?",
      "How long should I simmer tomato sauce?",
      "How do I chop an onion?",
      "How do I boil my potatoes?",
      "Give me a classic recipe for spaghetti carbonara.",
      "Suggest a vegetarian pasta recipe with my family.",
      "Suggest a general recipe unrelated to my pantry.",
      "What is in my pantry?",
      "What are my expiring items?",
      "What temperature should I cook chicken to?",
      "What can I cook at what temperature?",
      "Tell me a joke about potatoes.",
      "",
      "   ",
      null,
      undefined,
    ];

    for (const msg of negatives) {
      assert.equal(
        isPersonalizedRecipeRequest(msg),
        false,
        `Expected non-fallback intent for: ${JSON.stringify(msg)}`
      );
    }
  });
});

describe("shouldUseZeroRecommendationFallback", () => {
  it("triggers only when all four conditions are satisfied", () => {
    const ctx = makeZeroRecContext();
    const message = "What can I cook with my ingredients?";

    assert.equal(
      shouldUseZeroRecommendationFallback({
        useKitchenContext: true,
        includeRecipes: true,
        kitchenContext: ctx,
        message,
      }),
      true
    );

    assert.equal(
      shouldUseZeroRecommendationFallback({
        useKitchenContext: false,
        includeRecipes: true,
        kitchenContext: ctx,
        message,
      }),
      false
    );

    assert.equal(
      shouldUseZeroRecommendationFallback({
        useKitchenContext: true,
        includeRecipes: false,
        kitchenContext: ctx,
        message,
      }),
      false
    );

    assert.equal(
      shouldUseZeroRecommendationFallback({
        useKitchenContext: true,
        includeRecipes: true,
        kitchenContext: makeZeroRecContext({
          recommendedRecipes: [{ name: "Safe Jeera Potato" }],
        }),
        message,
      }),
      false
    );

    assert.equal(
      shouldUseZeroRecommendationFallback({
        useKitchenContext: true,
        includeRecipes: true,
        kitchenContext: ctx,
        message: "How do I boil potatoes?",
      }),
      false
    );
  });
});

describe("buildZeroRecommendationFallbackReply", () => {
  it("reports exact pantry quantities/units, expiring-soon and expired items without inventing recipes or making unsupported claims", () => {
    const reply = buildZeroRecommendationFallbackReply(
      makeZeroRecContext({
        preferences: {
          diet: ["vegetarian"],
          cuisines: [],
          allergies: ["peanuts"],
          excludedIngredients: [],
        },
        pantry: {
          usableStock: [
            {
              name: "Potato",
              quantity: 500,
              unit: "small",
              expiryDate: "2026-12-25",
              expiryStatus: "expiring_soon",
              daysRemaining: 2,
              isLowStock: true,
            },
          ],
          expiredItems: [
            {
              name: "Milk",
              quantity: 500,
              unit: "ml",
              expiryDate: "2026-12-20",
              expiryStatus: "expired",
              daysRemaining: -3,
              isLowStock: false,
            },
          ],
          lowStockAlerts: [
            { name: "Potato", quantity: 500, unit: "small", expiryStatus: "expiring_soon" },
          ],
        },
        contextUsed: {
          pantryItemsIncluded: 2,
          pantryItemsTruncated: 0,
          expiredItemsCount: 1,
          expiredItemsTruncated: 0,
          expiringSoonCount: 1,
          lowStockCount: 1,
          allergiesEnforcedCount: 1,
          recommendedRecipesIncluded: 0,
          plannedMealsIncluded: 0,
          shoppingListToBuyCount: 0,
        },
      })
    );

    assert.match(reply, /couldn't find any validated matching PantryAI recipes/i);
    assert.match(reply, /Potato: 500 small \(expiring soon, 2 days remaining, 2026-12-25, low stock\)/);
    assert.match(reply, /Expired items \(do not use for cooking\):/);
    assert.match(reply, /Milk: 500 ml \(expired, 3 days ago, 2026-12-20\)/);
    assert.match(reply, /add more pantry ingredients/i);
    assert.match(reply, /cannot guarantee the absence of cross-contamination/i);
    assert.match(reply, /have not invented a recipe/i);

    // Must not fabricate recipes, ingredients, serving counts, or unsupported claims
    for (const forbidden of [
      "Boiled Potatoes",
      "Stuffed Potatoes",
      "rice",
      "broth",
      "cheese",
      "chicken",
      "large potato",
      "allergen-free",
      "safe to eat",
      "you have enough",
      "serves ",
    ]) {
      assert.equal(
        reply.toLowerCase().includes(forbidden.toLowerCase()),
        false,
        `Unexpected fabricated or unsafe text "${forbidden}" in reply: ${reply}`
      );
    }
  });

  it("handles empty pantry, omitted pantry context, and truncation accurately", () => {
    const emptyReply = buildZeroRecommendationFallbackReply(
      makeZeroRecContext({
        pantry: { usableStock: [], expiredItems: [], lowStockAlerts: [] },
        contextUsed: {
          pantryItemsIncluded: 0,
          pantryItemsTruncated: 0,
          expiredItemsCount: 0,
          expiredItemsTruncated: 0,
          expiringSoonCount: 0,
          allergiesEnforcedCount: 0,
          recommendedRecipesIncluded: 0,
          plannedMealsIncluded: 0,
          shoppingListToBuyCount: 0,
        },
      })
    );
    assert.match(emptyReply, /Verified usable pantry items: none currently listed\./);
    assert.match(emptyReply, /Expired items: none currently listed\./);

    const omittedReply = buildZeroRecommendationFallbackReply(
      makeZeroRecContext({
        pantry: { usableStock: [], expiredItems: [], lowStockAlerts: [] },
      }),
      { includePantry: false }
    );
    assert.match(omittedReply, /pantry context is disabled/i);
    assert.equal(omittedReply.includes("none currently listed"), false);

    const truncatedReply = buildZeroRecommendationFallbackReply(
      makeZeroRecContext({
        contextUsed: {
          pantryItemsIncluded: 1,
          pantryItemsTruncated: 4,
          expiredItemsCount: 2,
          expiredItemsTruncated: 2,
          expiringSoonCount: 1,
          allergiesEnforcedCount: 0,
          recommendedRecipesIncluded: 0,
          plannedMealsIncluded: 0,
          shoppingListToBuyCount: 0,
        },
      })
    );
    assert.match(truncatedReply, /4 additional usable pantry item\(s\) omitted/i);
    assert.match(truncatedReply, /2 expired item\(s\) recorded and excluded/i);
  });
});

describe("aiService deterministic fallback orchestration", () => {
  it("bypasses Ollama completely for personalized zero-recommendation requests and reports truthful metadata", async () => {
    let fetchCalls = 0;
    const service = createAiService({
      config: makeBaseConfig(),
      contextLoader: async () => makeZeroRecContext(),
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("Ollama must not be called for deterministic fallback");
      },
    });

    const result = await service.chat({
      userId: "user-1",
      message: "Suggest a meal using my pantry",
      conversationHistory: [{ role: "user", content: "hi" }],
      context: { useKitchenContext: true, includeRecipes: true },
    });

    assert.equal(fetchCalls, 0);
    assert.equal(result.model, null);
    assert.equal(result.provider, "pantryai");
    assert.equal(result.metadata.generationMode, GENERATION_MODE.DETERMINISTIC_FALLBACK);
    assert.equal(result.metadata.finishReason, GENERATION_MODE.DETERMINISTIC_FALLBACK);
    assert.equal(result.metadata.historyMessagesUsed, 0);
    assert.equal(result.metadata.contextUsed.pantryItemsIncluded, 1);
    assert.equal(result.metadata.contextUsed.recommendedRecipesIncluded, 0);
    assert.ok(result.metadata.durationMs >= 0);
    assert.match(result.metadata.safetyNotice, /cross-contamination/i);
    assert.match(result.reply, /Potato: 500 small \(expiring soon, 2 days remaining, 2026-12-25\)/);
  });

  it("still calls Ollama for general cooking questions, validated recommendations, disabled recipes, and stateless mode", async () => {
    const captured = [];
    const makeService = (ctx) =>
      createAiService({
        config: makeBaseConfig(),
        contextLoader: async () => ctx,
        fetchImpl: async (_url, init) => {
          captured.push(JSON.parse(init.body));
          return makeJsonResponse({
            model: "qwen3:1.7b",
            done_reason: "stop",
            message: { content: "LLM reply." },
          });
        },
      });

    // 1. General cooking question with zero recommended recipes
    const generalSvc = makeService(makeZeroRecContext());
    const general = await generalSvc.chat({
      userId: "user-1",
      message: "How do I boil potatoes?",
      context: { useKitchenContext: true, includeRecipes: true },
    });
    assert.equal(general.metadata.generationMode, GENERATION_MODE.LLM);
    assert.equal(general.model, "qwen3:1.7b");
    assert.equal(general.provider, "ollama");

    // 2. General cooking explanation
    const explain = await generalSvc.chat({
      userId: "user-1",
      message: "Explain the difference between roasting and baking.",
      context: { useKitchenContext: true, includeRecipes: true },
    });
    assert.equal(explain.metadata.generationMode, GENERATION_MODE.LLM);

    // 3. Validated recommendation available
    const withRecSvc = makeService(
      makeZeroRecContext({
        recommendedRecipes: [{ name: "Safe Jeera Potato", availabilityPercent: 100 }],
      })
    );
    const withRec = await withRecSvc.chat({
      userId: "user-1",
      message: "Suggest a meal using my pantry",
      context: { useKitchenContext: true, includeRecipes: true },
    });
    assert.equal(withRec.metadata.generationMode, GENERATION_MODE.LLM);
    assert.equal(captured[2].messages[0].content.includes("Safe Jeera Potato"), true);

    // 4. Disabled recipe context
    const noRecipes = await generalSvc.chat({
      userId: "user-1",
      message: "Suggest a meal using my pantry",
      context: { useKitchenContext: true, includeRecipes: false },
    });
    assert.equal(noRecipes.metadata.generationMode, GENERATION_MODE.LLM);

    // 5. Explicitly disabled kitchen context (stateless)
    const stateless = await generalSvc.chat({
      userId: "user-1",
      message: "Suggest a meal using my pantry",
      context: { useKitchenContext: false },
    });
    assert.equal(stateless.metadata.generationMode, GENERATION_MODE.LLM);
    assert.equal(captured[4].messages[0].content.includes(CONTEXT_BEGIN_MARKER), false);
    assert.equal(stateless.metadata.contextUsed, null);
    assert.equal(captured.length, 5);
  });
});
