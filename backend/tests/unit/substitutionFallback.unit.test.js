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
  MAX_SUBSTITUTION_CANDIDATES_FOR_LLM,
  isSubstitutionRequest,
  extractSubstitutionIngredient,
  buildDeterministicSubstitutionReply,
  buildCompactSubstitutionContext,
  composeFinalSubstitutionReply,
  hasContradictoryLlmClaim,
  filterTextForContext,
} = require("../../src/services/ai/substitutionFallback");
const {
  CONTEXT_BEGIN_MARKER,
  CONTEXT_END_MARKER,
  buildCookingSystemPrompt,
  buildSubstitutionSystemPrompt,
} = require("../../src/services/ai/prompts");
const { createAiService } = require("../../src/services/ai/aiService");

const CATALOG = [
  { _id: "i1", name: "Unsalted Butter", normalizedName: "unsalted butter", aliases: ["butter"] },
  { _id: "i2", name: "Egg", normalizedName: "egg", aliases: ["eggs"] },
  { _id: "i3", name: "Whole Milk", normalizedName: "whole milk", aliases: ["milk"] },
  { _id: "i4", name: "Greek Yogurt", normalizedName: "greek yogurt", aliases: [] },
  { _id: "i5", name: "Olive Oil", normalizedName: "olive oil", aliases: ["extra virgin olive oil"] },
  { _id: "i6", name: "Mystery A", normalizedName: "mystery a", aliases: ["mystery"] },
  { _id: "i7", name: "Mystery B", normalizedName: "mystery b", aliases: ["mystery"] },
];

describe("isSubstitutionRequest intent detection", () => {
  it("recognizes natural substitution requests and ignores unrelated cooking questions", () => {
    const positives = [
      "What can I substitute for butter?",
      "What can replace eggs?",
      "Can I use something instead of milk?",
      "Suggest an alternative to soy sauce.",
      "What can I use in place of Greek yogurt?",
      "I don't have olive oil; what can I use?",
      "I'm out of butter, what can I use for sautéing?",
    ];
    for (const msg of positives) {
      assert.equal(isSubstitutionRequest(msg), true, `Expected match for: "${msg}"`);
    }

    const negatives = [
      "How do I boil potatoes?",
      "What is sautéing?",
      "Explain the difference between roasting and baking.",
      "Suggest a meal using my pantry.",
      "What can I cook with my ingredients?",
      "Don't forget to stir the soup.",
      "Can I use a cast iron skillet?",
      "",
      null,
    ];
    for (const msg of negatives) {
      assert.equal(isSubstitutionRequest(msg), false, `Expected non-match for: ${JSON.stringify(msg)}`);
    }
  });
});

describe("extractSubstitutionIngredient", () => {
  it("resolves exact names and aliases, rejects unknown/ambiguous, and handles multiple ingredients conservatively", () => {
    const butter = extractSubstitutionIngredient("What can I substitute for butter?", CATALOG);
    assert.equal(butter.status, "resolved");
    assert.equal(butter.ingredient.normalizedName, "unsalted butter");
    assert.equal(butter.matchMethod, "alias");

    const yogurt = extractSubstitutionIngredient("What can I use in place of Greek yogurt?", CATALOG);
    assert.equal(yogurt.status, "resolved");
    assert.equal(yogurt.ingredient.normalizedName, "greek yogurt");
    assert.equal(yogurt.matchMethod, "name");

    const bakingCtx = extractSubstitutionIngredient("What can I substitute for eggs for baking?", CATALOG);
    assert.equal(bakingCtx.status, "resolved");
    assert.equal(bakingCtx.ingredient.normalizedName, "egg");
    assert.equal(bakingCtx.context, "baking");

    const unknown = extractSubstitutionIngredient("Suggest an alternative to dragonfruit.", CATALOG);
    assert.equal(unknown.status, "unknown");

    const ambig = extractSubstitutionIngredient("What can I substitute for mystery?", CATALOG);
    assert.equal(ambig.status, "ambiguous");

    const multi = extractSubstitutionIngredient("What can I substitute for butter and eggs?", CATALOG);
    assert.equal(multi.status, "multiple");
    assert.deepEqual(multi.candidates, ["butter", "eggs"]);

    // Context suffixes across ASCII, NFC, and NFD Unicode diacritics
    const sauteAscii = extractSubstitutionIngredient("What can I substitute for butter for sauteing?", CATALOG);
    assert.equal(sauteAscii.status, "resolved");
    assert.equal(sauteAscii.ingredient.normalizedName, "unsalted butter");
    assert.equal(sauteAscii.context, "sauteing");

    const sauteNfc = extractSubstitutionIngredient("What can I substitute for butter for saut\u00e9ing?", CATALOG);
    assert.equal(sauteNfc.status, "resolved");
    assert.equal(sauteNfc.ingredient.normalizedName, "unsalted butter");
    assert.equal(sauteNfc.context, "sauteing");

    const sauteNfd = extractSubstitutionIngredient("What can I substitute for butter for saute\u0301ing?", CATALOG);
    assert.equal(sauteNfd.status, "resolved");
    assert.equal(sauteNfd.ingredient.normalizedName, "unsalted butter");
    assert.equal(sauteNfd.context, "sauteing");

    const eggsWhenBaking = extractSubstitutionIngredient("Can I replace eggs when baking?", CATALOG);
    assert.equal(eggsWhenBaking.status, "resolved");
    assert.equal(eggsWhenBaking.ingredient.normalizedName, "egg");
    assert.equal(eggsWhenBaking.context, "baking");

    const oliveWhileRoasting = extractSubstitutionIngredient("What can I use instead of olive oil while roasting?", CATALOG);
    assert.equal(oliveWhileRoasting.status, "resolved");
    assert.equal(oliveWhileRoasting.ingredient.normalizedName, "olive oil");
    assert.equal(oliveWhileRoasting.context, "roasting");

    const multiWordAlias = extractSubstitutionIngredient("What can I use instead of extra virgin olive oil while roasting?", CATALOG);
    assert.equal(multiWordAlias.status, "resolved");
    assert.equal(multiWordAlias.ingredient.normalizedName, "olive oil");
    assert.equal(multiWordAlias.matchMethod, "alias");
    assert.equal(multiWordAlias.context, "roasting");

    const multiWithCtx = extractSubstitutionIngredient("What can I substitute for butter and eggs for baking?", CATALOG);
    assert.equal(multiWithCtx.status, "multiple");
    assert.deepEqual(multiWithCtx.candidates, ["butter", "eggs"]);
    assert.equal(multiWithCtx.context, "baking");
  });
});

describe("buildDeterministicSubstitutionReply & prompt boundaries", () => {
  it("distinguishes missing rule, allergen exclusion, unverified metadata, and preserves supported ratios", () => {
    const noRule = buildDeterministicSubstitutionReply({
      resolution: { status: "resolved", ingredient: CATALOG[4] },
      result: {
        source: { name: "Fresh Ginger", hasCuratedRule: false },
        substitutes: [],
        excludedCountByReason: {},
      },
    });
    assert.match(noRule, /does not currently have a verified curated substitution rule/i);
    assert.match(noRule, /does not mean alternatives do not exist/i);

    const allergyBlocked = buildDeterministicSubstitutionReply({
      resolution: { status: "resolved", ingredient: CATALOG[0] },
      result: {
        source: { name: "Natural Peanut Butter", hasCuratedRule: true },
        recipeContext: { primaryContext: "sauce" },
        substitutes: [],
        excludedCountByReason: { allergy: 1, unverifiedAllergens: 1, diet: 0, excludedIngredient: 0, context: 0 },
      },
    });
    assert.match(allergyBlocked, /declared allergy rules/i);
    assert.match(allergyBlocked, /allergen metadata is unverified/i);

    const withApproved = buildDeterministicSubstitutionReply({
      resolution: { status: "resolved", ingredient: CATALOG[0] },
      result: {
        source: { name: "Unsalted Butter", hasCuratedRule: true },
        substitutes: [
          {
            name: "Olive Oil",
            ratio: {
              sourceAmount: 1,
              sourceUnit: "tbsp",
              targetAmount: 0.75,
              targetUnit: "tbsp",
              confidence: "approximate",
              notes: "Use 3/4 volume.",
            },
            pantry: { status: "quantity_unknown", availableQuantity: 200, availableUnit: "ml" },
            compatibility: {
              tasteDifference: "Fruity.",
              textureDifference: "Liquid.",
              cookingAdjustment: "Medium heat.",
            },
          },
        ],
      },
      includePantry: true,
      llmUnavailableReason: "the local AI service is currently unavailable",
    });
    assert.match(
      withApproved,
      /Ratio \(approximate — results may vary\): For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./
    );
    assert.match(withApproved, /exact sufficiency unknown/i);

    // Compact context caps at 3 candidates, omits ratios and pantry quantities from LLM prompt
    const fourResult = {
      source: { name: "Test", category: "other" },
      recipeContext: { primaryContext: "general", contextSource: "explicit" },
      substitutes: [1, 2, 3, 4].map((n) => ({
        name: `Sub ${n}`,
        category: "other",
        ratio: { sourceAmount: 1, sourceUnit: "tbsp", targetAmount: 0.75, targetUnit: "tbsp", confidence: "approximate", notes: "n" },
        pantry: { status: "available_sufficient", availableQuantity: 100, availableUnit: "ml" },
        compatibility: { tasteDifference: "t", textureDifference: "x", cookingAdjustment: "a" },
      })),
      excludedCountByReason: {},
    };
    const compactNoPantry = buildCompactSubstitutionContext(fourResult, { includePantry: false });
    assert.equal(compactNoPantry.approvedSubstitutes.length, MAX_SUBSTITUTION_CANDIDATES_FOR_LLM);
    assert.equal(compactNoPantry.pantryIncluded, false);
    assert.equal("availableQuantity" in compactNoPantry.approvedSubstitutes[0], false);
    assert.equal("ratio" in compactNoPantry.approvedSubstitutes[0], false);
    assert.equal("pantryStatus" in compactNoPantry.approvedSubstitutes[0], false);

    // Prompt keeps boundaries & rules intact and leaves buildCookingSystemPrompt unchanged
    const sysPrompt = buildSubstitutionSystemPrompt(compactNoPantry);
    assert.ok(sysPrompt.includes(CONTEXT_BEGIN_MARKER));
    assert.ok(sysPrompt.includes(CONTEXT_END_MARKER));
    assert.match(sysPrompt, /Do NOT produce any digits \(0-9\) or numeric words/i);
    assert.match(sysPrompt, /Do NOT discuss cooking methods unrelated to source\.context/i);
    assert.equal(buildCookingSystemPrompt().includes("approvedSubstitutes"), false);
  });

  it("rejects percentages, fractions, decimals, number words, units, stock claims, and irrelevant context advice", () => {
    const sauteCtx = { primaryContext: "sauteing", detectedContexts: ["sauteing"] };
    const bakingCtx = { primaryContext: "baking", detectedContexts: ["baking"] };

    const rejectedExamples = [
      ["reversed ratio", "Use 1 tbsp of olive oil for 0.75 tbsp of butter.", sauteCtx],
      ["percentage range", "Butter contains about 15–20% water.", sauteCtx],
      ["percentage word", "It has twenty percent water.", sauteCtx],
      ["fraction", "Use roughly 3/4 the volume of olive oil.", sauteCtx],
      ["decimal", "Use 0.75 of the volume.", sauteCtx],
      ["ratio colon", "A 1:2 blend works nicely.", sauteCtx],
      ["number word", "Use three-quarters of the amount or half as much.", sauteCtx],
      ["number word one/two", "Swap one spoonful for two.", sauteCtx],
      ["unit word", "Measure a tablespoon or a few grams.", sauteCtx],
      ["stock claim", "You have enough in stock to finish this dish.", sauteCtx],
      ["allergen safety", "This option is allergen-free and completely safe.", sauteCtx],
      ["baking advice in sauteing", "Vegetable oil creates softer, moister baked crumbs instead of creaming butter.", sauteCtx],
    ];

    for (const [label, sample, ctx] of rejectedExamples) {
      assert.equal(
        hasContradictoryLlmClaim(sample, ctx),
        true,
        `Expected rejection for ${label}: "${sample}"`
      );
    }

    // Valid qualitative explanation without unsupported claims passes helper check
    assert.equal(
      hasContradictoryLlmClaim(
        "Olive oil brings mild fruity notes for savory cooking.",
        sauteCtx
      ),
      false
    );
    // Baking mention is permitted when the active context IS baking
    assert.equal(
      hasContradictoryLlmClaim(
        "Vegetable oil produces softer, moister baked crumbs than solid butter.",
        bakingCtx
      ),
      false
    );

    // Entire contaminated LLM explanation is discarded in favor of curated qualitative fields;
    // authoritative ratio line appears exactly once.
    const result = {
      source: { name: "Unsalted Butter", category: "dairy", hasCuratedRule: true },
      recipeContext: sauteCtx,
      safetyNotice: "Verify labels for cross-contamination.",
      substitutes: [
        {
          name: "Olive Oil",
          ratio: {
            sourceAmount: 1,
            sourceUnit: "tbsp",
            targetAmount: 0.75,
            targetUnit: "tbsp",
            confidence: "approximate",
            notes: "Use roughly 3/4 the volume.",
          },
          suggestedQuantity: null,
          pantry: { status: "unavailable", hasExpiredOnly: false },
          compatibility: {
            tasteDifference: "Mild fruity notes.",
            textureDifference: "Liquid at room temperature.",
            cookingAdjustment: "Heat gently over medium heat.",
          },
        },
      ],
      excludedCountByReason: {},
    };

    const composed = composeFinalSubstitutionReply({
      result,
      includePantry: true,
      llmExplanation:
        "Butter contains about 15–20% water. Olive oil brings mild fruity notes and softer baked crumbs.",
    });
    assert.equal(composed.llmExplanationUsed, false);
    assert.equal(composed.reply.includes("15–20%"), false);
    assert.equal(composed.reply.includes("baked crumbs"), false);
    assert.equal(composed.reply.includes("Cooking notes (AI explanation):"), false);
    const ratioMatches = composed.reply.match(
      /For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./g
    );
    assert.equal(ratioMatches?.length, 1);
    assert.match(composed.reply, /Cooking notes:\n- Olive Oil: Taste: Mild fruity notes\./);
  });

  it("filters baking, batter, whipping, and frying clauses by cooking context and discards unsupported smoke-point claims", () => {
    const sauteCtx = { primaryContext: "sauteing", detectedContexts: ["sauteing"] };
    const bakingCtx = { primaryContext: "baking", detectedContexts: ["baking"] };
    const roastingCtx = { primaryContext: "roasting", detectedContexts: ["roasting"] };
    const rawCtx = { primaryContext: "raw", detectedContexts: ["raw"] };

    // Semicolon splitting keeps relevant sautéing clause and drops baking clause
    assert.equal(
      filterTextForContext(
        "Suitable for sautéing; in simple baked goods avoid recipes requiring creamed solid butter.",
        sauteCtx
      ),
      "Suitable for sautéing."
    );
    // Baking context preserves baking advice
    assert.equal(
      filterTextForContext(
        "Produces softer, moister baked crumbs rather than flaky or crisp edges.",
        bakingCtx
      ),
      "Produces softer, moister baked crumbs rather than flaky or crisp edges."
    );
    // Sautéing excludes baking-only texture & batter phrases
    assert.equal(
      filterTextForContext(
        "Produces softer, moister baked crumbs rather than flaky or crisp edges.",
        sauteCtx
      ),
      ""
    );
    assert.equal(
      filterTextForContext("Works well in simple batters.", sauteCtx),
      ""
    );
    // Whipping excluded from roasting; deep-frying excluded from raw
    assert.equal(
      filterTextForContext("Whips to stiff peaks; roasts evenly.", roastingCtx),
      "roasts evenly."
    );
    assert.equal(
      filterTextForContext("Suitable for deep-frying; bright fresh finish.", rawCtx),
      "bright fresh finish."
    );
    // General taste differences remain intact
    assert.equal(
      filterTextForContext("Neutral flavor.", sauteCtx),
      "Neutral flavor."
    );

    // LLM smoke-point, higher-heat, water/moisture compensation, softer-moister, and Phase 8.4.7 claims rejected during sautéing
    assert.equal(
      hasContradictoryLlmClaim("Olive oil remains liquid at room temperature.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Olive oil lacks butter's milk solids for browning.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Heating gently over medium heat preserves olive oil aroma.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Vegetable oil has no butter's nutty, creamy notes.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Olive oil avoids smoking at high heat.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Vegetable oil is a neutral alternative that works well for higher-heat sautéing.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Butter contains water; adjust to taste for savory cooking.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Compensates for butter's water content.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Requires moisture compensation when sautéing.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Vegetable oil produces softer, moister results.", sauteCtx),
      true
    );
    assert.equal(
      hasContradictoryLlmClaim("Compensates for butter's water content in simple batters.", sauteCtx),
      true
    );
    // Same texture note IS permitted for baking
    assert.equal(
      hasContradictoryLlmClaim("Vegetable oil produces softer, moister results.", bakingCtx),
      false
    );
  });

  it("formats exact, approximate, null, and depends_on_recipe ratios accurately and discards contradictory reversed-ratio LLM output", () => {
    const baseResult = {
      source: { name: "Unsalted Butter", category: "dairy", hasCuratedRule: true },
      recipeContext: { primaryContext: "sauteing", contextSource: "explicit" },
      safetyNotice: "Allergen metadata cannot guarantee zero cross-contamination.",
      substitutes: [
        {
          name: "Olive Oil",
          ratio: {
            sourceAmount: 1,
            sourceUnit: "tbsp",
            targetAmount: 0.75,
            targetUnit: "tbsp",
            confidence: "approximate",
            notes: "Use roughly 3/4 the volume.",
          },
          suggestedQuantity: { quantity: 1.5, unit: "tbsp", isPrecise: false, dependsOnRecipe: false },
          pantry: { status: "available_sufficient", availableQuantity: 250, availableUnit: "ml", expiryStatus: "fresh" },
          compatibility: {
            tasteDifference: "Mild fruity notes.",
            textureDifference: "Liquid at room temperature.",
            cookingAdjustment: "Heat gently over medium heat.",
          },
        },
        {
          name: "Vegetable Oil",
          ratio: {
            sourceAmount: 1,
            sourceUnit: "tbsp",
            targetAmount: 1,
            targetUnit: "tbsp",
            confidence: "exact",
            notes: "Direct swap.",
          },
          suggestedQuantity: null,
          pantry: { status: "unavailable", hasExpiredOnly: false },
          compatibility: {
            tasteDifference: "Neutral flavor.",
            textureDifference: "Liquid oil.",
            cookingAdjustment: "Good for medium-high heat.",
          },
        },
        {
          name: "Experimental Swap",
          ratio: {
            sourceAmount: 1,
            sourceUnit: "cup",
            targetAmount: 1,
            targetUnit: "cup",
            confidence: "depends_on_recipe",
            notes: "Adjust to batter thickness.",
          },
          suggestedQuantity: { quantity: 2, unit: "cup", isPrecise: false, dependsOnRecipe: true },
          pantry: { status: "quantity_unknown", availableQuantity: 200, availableUnit: "ml" },
          compatibility: {
            tasteDifference: "Varies.",
            textureDifference: "Varies.",
            cookingAdjustment: "Adjust gradually.",
          },
        },
      ],
      excludedCountByReason: {},
    };

    // Poisoned reversed-ratio LLM response must be rejected cleanly
    const reversedLlm =
      "Use 1 tbsp of olive oil for 0.75 tbsp of butter. No fixed guaranteed ratio applies. You have enough stock and it is allergen-free.";
    assert.equal(hasContradictoryLlmClaim(reversedLlm), true);
    const composedBad = composeFinalSubstitutionReply({
      result: baseResult,
      includePantry: true,
      llmExplanation: reversedLlm,
    });
    assert.equal(composedBad.llmExplanationUsed, false);
    assert.equal(composedBad.reply.includes("1 tbsp of olive oil for 0.75 tbsp of butter"), false);
    assert.equal(composedBad.reply.includes("allergen-free"), false);
    assert.equal(composedBad.reply.includes("you have enough"), false);
    assert.match(
      composedBad.reply,
      /Ratio \(approximate — results may vary\): For every 1 tbsp of Unsalted Butter, use 0\.75 tbsp of Olive Oil\./
    );
    assert.match(
      composedBad.reply,
      /Ratio \(exact\): For every 1 tbsp of Unsalted Butter, use 1 tbsp of Vegetable Oil\./
    );
    assert.match(
      composedBad.reply,
      /Ratio \(depends on recipe — not a fixed guaranteed ratio\): As a rough starting point, for every 1 cup of Unsalted Butter, try 1 cup of Experimental Swap/
    );
    assert.match(composedBad.reply, /Suggested quantity \(approximate\): 1\.5 tbsp of Olive Oil\./);
    assert.match(composedBad.reply, /Suggested amount \(depends on recipe — not guaranteed\): ~2 cup of Experimental Swap\./);
    assert.match(composedBad.reply, /Mild fruity notes\./);

    // Free-form LLM prose is never rendered — even prose without flagged patterns.
    // Curated context-filtered catalog notes are always rendered deterministically.
    const freeformLlm =
      "Olive oil brings mild fruity notes and pairs nicely with herbs.";
    assert.equal(hasContradictoryLlmClaim(freeformLlm), false);
    const composedStrict = composeFinalSubstitutionReply({
      result: baseResult,
      includePantry: true,
      llmExplanation: freeformLlm,
    });
    assert.equal(composedStrict.llmExplanationUsed, false);
    assert.equal(composedStrict.reply.includes("Cooking notes (AI explanation):"), false);
    assert.equal(composedStrict.reply.includes("pairs nicely with herbs"), false);
    assert.match(composedStrict.reply, /Cooking notes:\n- Olive Oil:/);
    assert.match(composedStrict.reply, /Mild fruity notes\./);

    // Null ratio handling
    const nullRatioComposed = composeFinalSubstitutionReply({
      result: {
        ...baseResult,
        substitutes: [
          {
            ...baseResult.substitutes[0],
            ratio: null,
            suggestedQuantity: null,
          },
        ],
      },
      includePantry: false,
      llmExplanation: null,
    });
    assert.match(nullRatioComposed.reply, /No reliable fixed ratio applies/i);
    assert.match(nullRatioComposed.reply, /Pantry availability: omitted/i);
  });

  it("caps LLM candidates to 3, enforces substitution flow cleanly, and keeps general cooking unaffected", async () => {
    const captured = [];
    const baseCfg = {
      enabled: true,
      provider: "ollama",
      baseUrl: "http://127.0.0.1:11434",
      model: "qwen3:1.7b",
      numCtx: 4096,
      timeoutMs: 5000,
      healthTimeoutMs: 1000,
      limits: { MAX_HISTORY_MESSAGES_WITH_CONTEXT: 8, MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT: 3000 },
      contextLimits: { MAX_CONTEXT_CHARS: 5000 },
      safetyNotice: "Safety notice.",
    };

    const svc = createAiService({
      config: baseCfg,
      ingredientCatalogLoader: async () => CATALOG,
      substitutionLoader: async () => ({
        source: { name: "Unsalted Butter", category: "dairy", hasCuratedRule: true },
        recipeContext: { primaryContext: "sauteing", contextSource: "explicit" },
        safetyNotice: "Safety notice.",
        substitutes: [1, 2, 3, 4].map((n) => ({
          name: `Sub ${n}`,
          normalizedName: `sub ${n}`,
          category: "oil",
          ratio: null,
          pantry: { status: "unavailable" },
          compatibility: { tasteDifference: "t", textureDifference: "x", cookingAdjustment: "a" },
        })),
        excludedCountByReason: { allergy: 1, diet: 0, excludedIngredient: 0, context: 0, unverifiedAllergens: 0 },
      }),
      fetchImpl: async (_url, init) => {
        captured.push(JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({ model: "qwen3:1.7b", done_reason: "stop", message: { content: "Explained." } }),
        };
      },
    });

    const res = await svc.chat({
      userId: "u1",
      message: "What can I substitute for butter?",
      context: { useKitchenContext: true, includePantry: false },
    });
    assert.equal(captured.length, 0);
    assert.equal(res.model, null);
    assert.equal(res.provider, "pantryai");
    assert.equal(res.metadata.generationMode, "deterministic_fallback");
    assert.equal(res.metadata.substitution.approvedCandidatesCount, 4);
    assert.equal(res.metadata.substitution.excludedByAllergyCount, 1);
    assert.equal(res.metadata.substitution.substitutionAvailabilityIncluded, false);
    assert.equal(res.reply.includes("Sub 3"), true);
    assert.equal(res.reply.includes("Sub 4"), false);
    assert.equal(res.reply.includes("Cooking notes (AI explanation):"), false);
  });
});
