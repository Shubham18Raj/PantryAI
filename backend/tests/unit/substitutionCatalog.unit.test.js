const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ingredientsSeed = require("../../src/data/ingredients.seed.json");
const substitutionsSeed = require("../../src/data/substitutions.seed.json");
const {
  CANONICAL_ALLERGENS,
  normalizeAllergenTag,
  normalizeAllergenList,
  getAllergenAliases,
} = require("../../src/utils/allergenNormalization");
const {
  DIET_OPTIONS,
  substitutionRuleSchema,
  substitutionCatalogSchema,
  recipeSubstitutionQuerySchema,
  ingredientSubstitutionQuerySchema,
} = require("../../src/validators/substitutionValidators");

function buildCatalogLookup(ingredients) {
  const byNormalizedName = new Map();
  const byAlias = new Map();

  for (const ing of ingredients) {
    const key = ing.normalizedName.trim().toLowerCase().replace(/\s+/g, " ");
    byNormalizedName.set(key, [...(byNormalizedName.get(key) || []), ing]);
    for (const alias of ing.aliases || []) {
      const aliasKey = alias.trim().toLowerCase().replace(/\s+/g, " ");
      byAlias.set(aliasKey, [...(byAlias.get(aliasKey) || []), ing]);
    }
  }

  return (name) => {
    const key = name.trim().toLowerCase().replace(/\s+/g, " ");
    const exact = byNormalizedName.get(key) || [];
    if (exact.length > 0) {
      return { matches: exact, via: "normalizedName" };
    }
    const viaAlias = byAlias.get(key) || [];
    return { matches: viaAlias, via: "alias" };
  };
}

describe("allergenNormalization utility", () => {
  it("normalizes common allergen aliases to canonical seed tokens", () => {
    assert.equal(normalizeAllergenTag("milk"), "dairy");
    assert.equal(normalizeAllergenTag("Lactose"), "dairy");
    assert.equal(normalizeAllergenTag("egg"), "eggs");
    assert.equal(normalizeAllergenTag("wheat"), "gluten");
    assert.equal(normalizeAllergenTag("peanut"), "peanuts");
    assert.equal(normalizeAllergenTag("soya"), "soy");
    assert.equal(normalizeAllergenTag("tree nut"), "tree-nuts");
    assert.equal(normalizeAllergenTag("Tree  Nuts"), "tree-nuts");
    assert.equal(normalizeAllergenTag("tree_nuts"), "tree-nuts");
    assert.equal(normalizeAllergenTag("almond"), "tree-nuts");
    assert.equal(normalizeAllergenTag("walnut"), "tree-nuts");
    assert.equal(normalizeAllergenTag("cashew"), "tree-nuts");

    const aliases = getAllergenAliases();
    assert.deepEqual(Object.keys(aliases).sort(), [...CANONICAL_ALLERGENS].sort());
  });

  it("preserves unknown custom allergen strings through normalized raw-string matching", () => {
    assert.equal(normalizeAllergenTag("  Shellfish  "), "shellfish");
    assert.equal(normalizeAllergenTag("Mustard_Seed"), "mustard seed");
    assert.equal(normalizeAllergenTag("celery"), "celery");
    assert.equal(normalizeAllergenTag("red-dye-40"), "red-dye-40");

    assert.deepEqual(
      normalizeAllergenList(["Tree Nuts", "tree-nuts", "Shellfish", "milk", ""]),
      ["tree-nuts", "shellfish", "dairy"]
    );
  });

  it("never treats missing or malformed allergen metadata as a verified empty list", () => {
    assert.equal(normalizeAllergenTag(null), null);
    assert.equal(normalizeAllergenTag(undefined), null);
    assert.equal(normalizeAllergenTag("   "), null);
    assert.equal(normalizeAllergenTag(42), null);
    assert.equal(normalizeAllergenTag({}), null);

    // Crucially returns null (NOT []) when metadata is absent or not an array.
    assert.equal(normalizeAllergenList(null), null);
    assert.equal(normalizeAllergenList(undefined), null);
    assert.equal(normalizeAllergenList("dairy"), null);
    assert.equal(normalizeAllergenList({}), null);

    // Explicit empty array stays empty array (distinct from missing metadata).
    assert.deepEqual(normalizeAllergenList([]), []);
  });
});

describe("substitutions.seed.json catalog consistency & safety", () => {
  const resolveIngredient = buildCatalogLookup(ingredientsSeed);

  it("exists on disk and passes substitutionCatalogSchema strictly", () => {
    const seedPath = path.resolve(
      __dirname,
      "../../src/data/substitutions.seed.json"
    );
    assert.equal(fs.existsSync(seedPath), true);

    const parsed = substitutionCatalogSchema.safeParse(substitutionsSeed);
    assert.equal(
      parsed.success,
      true,
      parsed.success ? "" : JSON.stringify(parsed.error.issues, null, 2)
    );
    assert.ok(substitutionsSeed.length >= 25 && substitutionsSeed.length <= 35);

    // Regression: light coconut milk must NOT appear in approved catalog while coconut allergen status is unverified.
    for (const rule of substitutionsSeed) {
      for (const sub of rule.substitutes) {
        assert.equal(
          sub.targetNormalizedName.includes("coconut"),
          false,
          `Unverified coconut candidate "${sub.targetNormalizedName}" found in rule "${rule.sourceNormalizedName}"`
        );
      }
    }
  });

  it("resolves every source and target uniquely to an existing catalog ingredient with matching allergens", () => {
    const canonicalSet = new Set(CANONICAL_ALLERGENS);
    const dietSet = new Set(DIET_OPTIONS);

    for (const rule of substitutionsSeed) {
      const sourceRes = resolveIngredient(rule.sourceNormalizedName);
      assert.equal(
        sourceRes.matches.length,
        1,
        `Source "${rule.sourceNormalizedName}" must resolve uniquely in ingredients.seed.json (got ${sourceRes.matches.length})`
      );

      for (const candidate of rule.substitutes) {
        const targetRes = resolveIngredient(candidate.targetNormalizedName);
        assert.equal(
          targetRes.matches.length,
          1,
          `Target "${candidate.targetNormalizedName}" in rule "${rule.sourceNormalizedName}" must resolve uniquely (got ${targetRes.matches.length})`
        );

        const targetDoc = targetRes.matches[0];

        // Explicit verification marker and canonical allergen tokens
        assert.equal(candidate.allergenMetadataVerified, true);
        for (const allergen of candidate.verifiedAllergens) {
          assert.equal(
            canonicalSet.has(allergen),
            true,
            `Non-canonical allergen "${allergen}" on target "${candidate.targetNormalizedName}"`
          );
        }

        // Cross-check verifiedAllergens against ingredients.seed.json to prevent drift
        assert.deepEqual(
          [...candidate.verifiedAllergens].sort(),
          [...(targetDoc.allergens || [])].sort(),
          `Allergen mismatch for target "${candidate.targetNormalizedName}" in rule "${rule.sourceNormalizedName}"`
        );

        // Compatible diets must match User preferences enum
        for (const diet of candidate.compatibleDiets) {
          assert.equal(
            dietSet.has(diet),
            true,
            `Invalid diet "${diet}" on target "${candidate.targetNormalizedName}"`
          );
        }

        // Safety sanity checks: dairy never dairy-free/vegan; eggs never vegetarian/vegan;
        // gluten never gluten-free; peanuts/tree-nuts never nut-free.
        const allergens = new Set(candidate.verifiedAllergens);
        const diets = new Set(candidate.compatibleDiets);
        if (allergens.has("dairy")) {
          assert.equal(diets.has("dairy-free"), false);
          assert.equal(diets.has("vegan"), false);
        }
        if (allergens.has("eggs")) {
          assert.equal(diets.has("vegetarian"), false);
          assert.equal(diets.has("vegan"), false);
        }
        if (allergens.has("gluten")) {
          assert.equal(diets.has("gluten-free"), false);
        }
        if (allergens.has("peanuts") || allergens.has("tree-nuts")) {
          assert.equal(diets.has("nut-free"), false);
        }

        // Ratios, when non-null, must carry positive finite amounts and valid confidence
        if (candidate.ratio !== null) {
          assert.ok(Number.isFinite(candidate.ratio.sourceAmount) && candidate.ratio.sourceAmount > 0);
          assert.ok(Number.isFinite(candidate.ratio.targetAmount) && candidate.ratio.targetAmount > 0);
          assert.ok(
            ["exact", "approximate", "depends_on_recipe"].includes(
              candidate.ratio.confidence
            )
          );
          // Unverified percentage composition claims and duplicate "3/4 the volume" text must stay out of notes
          assert.equal(/15-20%|3\/4 the volume/i.test(candidate.ratio.notes), false);
        }

        // Curated qualitative fields must contain no unsupported numbers, percentages, or numeric ratios
        for (const field of ["tasteDifference", "textureDifference", "cookingAdjustment"]) {
          assert.equal(
            /(\d|%|(?:\d+\s*\/\s*\d+)|\b(?:half|quarter|three-quarters?)\b)/i.test(candidate[field]),
            false,
            `Unsupported numerical claim in ${rule.sourceNormalizedName} -> ${candidate.targetNormalizedName} (${field}): "${candidate[field]}"`
          );
        }
      }
    }
  });

  it("rejects duplicate rules, self-substitution, unverified allergens, overlapping contexts, and unknown keys", () => {
    const validCandidate = {
      targetNormalizedName: "olive oil",
      contexts: ["sauteing"],
      excludedContexts: ["whipping"],
      ratio: null,
      verifiedAllergens: [],
      allergenMetadataVerified: true,
      compatibleDiets: ["vegan"],
      tasteDifference: "Light fruity olive flavor.",
      textureDifference: "Liquid oil.",
      cookingAdjustment: "Heat gently.",
      baseCompatibilityScore: 80,
    };

    const validRule = {
      sourceNormalizedName: "unsalted butter",
      culinaryFunctions: ["fat"],
      substitutes: [validCandidate],
    };

    assert.equal(substitutionRuleSchema.safeParse(validRule).success, true);

    // Duplicate source rule across catalog
    assert.equal(
      substitutionCatalogSchema.safeParse([validRule, validRule]).success,
      false
    );

    // Self-substitution
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [{ ...validCandidate, targetNormalizedName: "unsalted butter" }],
      }).success,
      false
    );

    // Unverified or missing allergenMetadataVerified / verifiedAllergens
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [{ ...validCandidate, allergenMetadataVerified: false }],
      }).success,
      false
    );
    const missingVerified = { ...validCandidate };
    delete missingVerified.allergenMetadataVerified;
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [missingVerified],
      }).success,
      false
    );
    const missingAllergens = { ...validCandidate };
    delete missingAllergens.verifiedAllergens;
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [missingAllergens],
      }).success,
      false
    );

    // Non-canonical allergen token rejected in catalog
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [{ ...validCandidate, verifiedAllergens: ["milk"] }],
      }).success,
      false
    );

    // Overlapping contexts & excludedContexts
    assert.equal(
      substitutionRuleSchema.safeParse({
        ...validRule,
        substitutes: [{ ...validCandidate, excludedContexts: ["sauteing"] }],
      }).success,
      false
    );

    // Unknown key rejected strictly
    assert.equal(
      substitutionRuleSchema.safeParse({ ...validRule, extra: true }).success,
      false
    );
  });

  it("validates future substitution query parameter schemas strictly", () => {
    assert.equal(recipeSubstitutionQuerySchema.safeParse({}).success, false);
    assert.deepEqual(
      recipeSubstitutionQuerySchema.parse({ ingredient: " butter " }),
      {
        ingredient: "butter",
        expiringSoonDays: 7,
      }
    );
    assert.deepEqual(
      recipeSubstitutionQuerySchema.parse({
        ingredient: "butter",
        context: "sauteing",
        expiringSoonDays: "14",
      }),
      {
        ingredient: "butter",
        context: "sauteing",
        expiringSoonDays: 14,
      }
    );
    assert.equal(
      recipeSubstitutionQuerySchema.safeParse({
        ingredient: "butter",
        quantity: "5",
        unit: "tbsp",
      }).success,
      false
    );
    assert.equal(
      recipeSubstitutionQuerySchema.safeParse({
        ingredient: "butter",
        unknown: "x",
      }).success,
      false
    );
    assert.equal(
      ingredientSubstitutionQuerySchema.safeParse({ quantity: "2" }).success,
      false
    );
    assert.equal(
      ingredientSubstitutionQuerySchema.safeParse({ unit: "tbsp" }).success,
      false
    );
    assert.deepEqual(
      ingredientSubstitutionQuerySchema.parse({
        context: "sauteing",
        quantity: "2",
        unit: "TBSP",
      }),
      {
        context: "sauteing",
        quantity: 2,
        unit: "tbsp",
        expiringSoonDays: 7,
      }
    );
  });
});
