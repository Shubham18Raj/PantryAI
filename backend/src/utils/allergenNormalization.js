const CANONICAL_ALLERGENS = Object.freeze([
  "dairy",
  "eggs",
  "fish",
  "gluten",
  "peanuts",
  "sesame",
  "soy",
  "tree-nuts",
]);

const ALLERGEN_ALIASES = Object.freeze({
  dairy: Object.freeze([
    "dairy",
    "dairy product",
    "dairy products",
    "milk",
    "milk product",
    "milk products",
    "cow milk",
    "cows milk",
    "lactose",
    "casein",
    "whey",
    "butter",
    "cream",
    "cheese",
    "yogurt",
    "ghee",
  ]),
  eggs: Object.freeze([
    "egg",
    "eggs",
    "egg white",
    "egg whites",
    "egg yolk",
    "egg yolks",
    "albumen",
  ]),
  fish: Object.freeze([
    "fish",
    "salmon",
    "tuna",
    "cod",
    "anchovy",
    "anchovies",
    "sardine",
    "sardines",
    "fish sauce",
  ]),
  gluten: Object.freeze([
    "gluten",
    "wheat",
    "wheat flour",
    "barley",
    "rye",
    "spelt",
    "gluten containing grain",
    "gluten containing grains",
  ]),
  peanuts: Object.freeze([
    "peanut",
    "peanuts",
    "peanut butter",
    "groundnut",
    "groundnuts",
  ]),
  sesame: Object.freeze([
    "sesame",
    "sesame seed",
    "sesame seeds",
    "sesame oil",
    "tahini",
    "til",
  ]),
  soy: Object.freeze([
    "soy",
    "soya",
    "soybean",
    "soybeans",
    "soy sauce",
    "tofu",
    "edamame",
    "tempeh",
    "tamari",
    "miso",
  ]),
  "tree-nuts": Object.freeze([
    "tree nut",
    "tree nuts",
    "treenut",
    "treenuts",
    "almond",
    "almonds",
    "walnut",
    "walnuts",
    "cashew",
    "cashews",
    "pecan",
    "pecans",
    "hazelnut",
    "hazelnuts",
    "pistachio",
    "pistachios",
    "macadamia",
    "macadamia nut",
    "macadamia nuts",
    "brazil nut",
    "brazil nuts",
    "pine nut",
    "pine nuts",
  ]),
});

// Build lookup key normalized with spaces replacing hyphens/underscores so
// "tree-nuts", "tree_nuts", and "Tree  Nuts" map consistently without fuzzy matching.
function toAliasLookupKey(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ALIAS_TO_CANONICAL = (() => {
  const map = new Map();
  for (const canonical of CANONICAL_ALLERGENS) {
    map.set(toAliasLookupKey(canonical), canonical);
    for (const alias of ALLERGEN_ALIASES[canonical]) {
      map.set(toAliasLookupKey(alias), canonical);
    }
  }
  return map;
})();

function normalizeRawFallback(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_]+/g, " ")
    .replace(/\s*-\s*/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalizes a single allergen string into a canonical token when recognized,
 * or preserves unknown custom allergen values as safely normalized raw strings.
 * Returns null for missing, empty, or non-string inputs (never treats missing
 * metadata as a verified empty allergen list).
 */
function normalizeAllergenTag(value) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const lookupKey = toAliasLookupKey(trimmed);
  if (!lookupKey) {
    return null;
  }

  const canonical = ALIAS_TO_CANONICAL.get(lookupKey);
  if (canonical) {
    return canonical;
  }

  // Preserve unrecognized custom allergens verbatim (case/whitespace normalized only).
  return normalizeRawFallback(trimmed) || null;
}

/**
 * Normalizes and deduplicates an array of allergen strings.
 * Returns null when `values` is missing or not an array so callers never mistake
 * absent/invalid allergen metadata for a verified empty allergen list (`[]`).
 */
function normalizeAllergenList(values) {
  if (!Array.isArray(values)) {
    return null;
  }

  const seen = new Set();
  const result = [];

  for (const entry of values) {
    const normalized = normalizeAllergenTag(entry);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

function getAllergenAliases() {
  const copy = {};
  for (const canonical of CANONICAL_ALLERGENS) {
    copy[canonical] = [...ALLERGEN_ALIASES[canonical]];
  }
  return copy;
}

module.exports = {
  CANONICAL_ALLERGENS,
  normalizeAllergenTag,
  normalizeAllergenList,
  getAllergenAliases,
};
