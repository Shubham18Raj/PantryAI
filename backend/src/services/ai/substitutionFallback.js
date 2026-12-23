const {
  normalizeLookupName,
  buildCatalogIndex,
} = require("../shoppingListService");
const { SUBSTITUTION_SAFETY_NOTICE } = require("../ingredientSubstitutionService");

const MAX_SUBSTITUTION_CANDIDATES_FOR_LLM = 3;

// Order matters: more specific phrasings first so ingredient capture stays tight.
const SUBSTITUTION_PATTERNS = Object.freeze([
  /\b(?:what|which|anything)\s+(?:can|could|should)\s+i\s+(?:use\s+)?substitute\s+for\s+([^?.!;\n]+)/i,
  /\bsubstitute(?:s)?\s+(?:for|to\s+replace)\s+([^?.!;\n]+)/i,
  /\b(?:what|which|anything)\s+(?:can|could|should)\s+(?:i\s+)?replace\s+([^?.!;\n]+)/i,
  /\breplace\s+([^?.!;\n]+?)(?:\s+with\s+what|\s+in\s+this|\s+when|\s+for\s+|$)/i,
  /\b(?:use|try|swap)\s+(?:something|anything|what)\s+(?:instead\s+of|in\s+place\s+of)\s+([^?.!;\n]+)/i,
  /\b(?:instead\s+of|in\s+place\s+of)\s+([^?.!;\n]+)/i,
  /\balternative(?:s)?\s+(?:to|for)\s+([^?.!;\n]+)/i,
  /\bswap\s+(?:out\s+)?([^?.!;\n]+)/i,
  /\b(?:don't|do\s+not|didn't)\s+have(?:\s+any)?\s+([^?.!;\n]+?)(?:\s*[,;]|\s+what\s+can\s+i|\s+any\s+sub|\s+what\s+else|$)/i,
  /\bout\s+of\s+([^?.!;\n]+?)(?:\s*[,;]|\s+what\s+can\s+i|\s+any\s+sub|\s+what\s+else|$)/i,
]);

// Conservative trigger guard for phrases like "instead of" / "out of" that only mean
// substitution when paired with a clear substitution/question cue.
const SUBSTITUTION_CUE_PATTERN =
  /\b(?:substitute|substitutes|substitution|replace|replacement|alternative|alternatives|instead\s+of|in\s+place\s+of|swap|don't\s+have|do\s+not\s+have|didn't\s+have|out\s+of)\b/i;

const QUESTION_OR_REQUEST_CUE =
  /\b(?:what|which|can\s+i|could\s+i|should\s+i|suggest|recommend|need|any|help|use|sub|alternative|substitute|replace|swap|instead\s+of|in\s+place\s+of)\b/i;

const CONTEXT_PHRASE_RULES = Object.freeze([
  { context: "whipping", pattern: /\b(?:for|when|while|in)\s+whipping\b/i },
  { context: "scrambling", pattern: /\b(?:for|when|while|in)\s+scrambling\b|\bscrambled\s+eggs?\b/i },
  { context: "omelet", pattern: /\b(?:for|in|when\s+making)\s+(?:an?\s+)?(?:omelet|omelette)\b/i },
  { context: "baking", pattern: /\b(?:for|when|while|in)\s+baking\b/i },
  { context: "sauteing", pattern: /\b(?:for|when|while|in)\s+sauteing\b/i },
  { context: "roasting", pattern: /\b(?:for|when|while|in)\s+roasting\b/i },
  { context: "frying", pattern: /\b(?:for|when|while|in)\s+(?:deep[- ]|pan[- ]|shallow[- ])?frying\b/i },
  { context: "stir-fry", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?stir[- ]fry\b/i },
  { context: "thickening", pattern: /\b(?:for|when|while|in)\s+thickening\b/i },
  { context: "dressing", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?dressing\b/i },
  { context: "marinade", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?marinade\b/i },
  { context: "curry", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?curry\b/i },
  { context: "soup", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?soup\b/i },
  { context: "salad", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?salad\b/i },
  { context: "sauce", pattern: /\b(?:for|in|when\s+making)\s+(?:a\s+)?sauce\b/i },
  { context: "boiling", pattern: /\b(?:for|when|while|in)\s+boiling\b/i },
  { context: "simmering", pattern: /\b(?:for|when|while|in)\s+simmering\b/i },
]);

const TRAILING_NOISE_PATTERNS = Object.freeze([
  /\s+(?:in|for|when|while|during)\s+(?:making\s+)?(?:this\s+recipe|my\s+recipe|the\s+recipe|cooking|baking|sauteing|roasting|(?:deep[- ]|pan[- ]|shallow[- ])?frying|stir[- ]fry|boiling|simmering|scrambling|whipping|thickening|a\s+sauce|sauce|a\s+soup|soup|a\s+salad|salad|a\s+curry|curry|a\s+dressing|dressing|a\s+marinade|marinade|an?\s+omelet(?:te)?|breakfast|dinner|lunch|dessert)(?:\s+.*)?$/i,
  /\s+(?:what\s+can\s+i\s+use|please|today|tonight|right\s+now|at\s+home|in\s+my\s+pantry|in\s+my\s+kitchen|with\s+something\s+else|with\s+what\s+i\s+have).*$/i,
  /\s+(?:to\s+use|i\s+can\s+use)\s*$/i,
]);

// Fold Unicode combining diacritics (handles both NFC "é" and NFD "e\u0301")
// purely for consistent matching without altering display names.
function foldDiacritics(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeForMatching(value) {
  return normalizeLookupName(foldDiacritics(value));
}

function normalizeMessage(message) {
  if (typeof message !== "string") {
    return "";
  }
  return message
    .normalize("NFC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isSubstitutionRequest(message) {
  const normalized = normalizeMessage(message);
  if (!normalized) {
    return false;
  }
  const matchText = foldDiacritics(normalized);

  if (!SUBSTITUTION_CUE_PATTERN.test(matchText)) {
    return false;
  }

  // Require an actionable question/request cue alongside weaker cues like "out of" / "don't have".
  if (!QUESTION_OR_REQUEST_CUE.test(matchText)) {
    return false;
  }

  return SUBSTITUTION_PATTERNS.some((pattern) => pattern.test(matchText));
}

function detectContextFromMessage(normalizedMessage) {
  const matchText = foldDiacritics(normalizedMessage);
  for (const rule of CONTEXT_PHRASE_RULES) {
    if (rule.pattern.test(matchText)) {
      return rule.context;
    }
  }
  return undefined;
}

function cleanCandidatePhrase(rawPhrase) {
  let cleaned = foldDiacritics(normalizeMessage(rawPhrase)).replace(
    /^[`"'“”]+|[`"'“”.,;:!?]+$/g,
    ""
  );
  for (const noisePattern of TRAILING_NOISE_PATTERNS) {
    cleaned = cleaned.replace(noisePattern, "");
  }
  cleaned = cleaned
    .replace(/^(?:any|some|the|my|a|an)\s+/i, "")
    .replace(/^[`"'“”]+|[`"'“”.,;:!?]+$/g, "")
    .trim();
  return cleaned;
}

function buildFoldedCatalogIndex(ingredients) {
  const byFoldedName = new Map();
  const byFoldedAlias = new Map();

  const sorted = [...(Array.isArray(ingredients) ? ingredients : [])].sort(
    (a, b) => String(a._id).localeCompare(String(b._id))
  );

  for (const ing of sorted) {
    const foldedName = normalizeForMatching(ing.normalizedName || ing.name);
    if (foldedName) {
      if (!byFoldedName.has(foldedName)) byFoldedName.set(foldedName, []);
      byFoldedName.get(foldedName).push(ing);
    }

    if (Array.isArray(ing.aliases)) {
      const seen = new Set();
      for (const alias of ing.aliases) {
        const foldedAlias = normalizeForMatching(alias);
        if (foldedAlias && !seen.has(foldedAlias)) {
          seen.add(foldedAlias);
          if (!byFoldedAlias.has(foldedAlias)) byFoldedAlias.set(foldedAlias, []);
          byFoldedAlias.get(foldedAlias).push(ing);
        }
      }
    }
  }

  return { byFoldedName, byFoldedAlias };
}

function splitPotentialMultipleIngredients(cleanedPhrase) {
  if (!cleanedPhrase) {
    return [];
  }
  const parts = cleanedPhrase
    .split(/\s*(?:,|&|\/|\band\b|\bor\b)\s*/i)
    .map((part) => cleanCandidatePhrase(part))
    .filter(Boolean);

  return [...new Set(parts.map((part) => normalizeForMatching(part)))];
}

function extractRawIngredientPhrase(normalizedMessage) {
  const matchText = foldDiacritics(normalizedMessage);
  for (const pattern of SUBSTITUTION_PATTERNS) {
    const match = matchText.match(pattern);
    if (match && typeof match[1] === "string" && match[1].trim().length > 0) {
      return match[1];
    }
  }
  return "";
}

function extractSubstitutionIngredient(message, ingredients = []) {
  const normalizedMessage = normalizeMessage(message);
  if (!normalizedMessage) {
    return { status: "unknown", rawQuery: "", context: undefined };
  }

  const context = detectContextFromMessage(normalizedMessage);
  const rawPhrase = extractRawIngredientPhrase(normalizedMessage);
  const cleanedPhrase = cleanCandidatePhrase(rawPhrase);

  if (!cleanedPhrase) {
    return { status: "unknown", rawQuery: "", context };
  }

  const catalogIndex = buildCatalogIndex(ingredients);

  // 1. Exact canonical normalizedName / alias lookup first.
  const fullKey = normalizeLookupName(cleanedPhrase);
  const fullNameMatches = catalogIndex.byNormalizedName.get(fullKey) || [];
  if (fullNameMatches.length === 1) {
    return {
      status: "resolved",
      ingredient: fullNameMatches[0],
      matchMethod: "name",
      rawQuery: cleanedPhrase,
      context,
    };
  }
  if (fullNameMatches.length > 1) {
    return {
      status: "ambiguous",
      rawQuery: cleanedPhrase,
      context,
    };
  }

  const fullAliasMatches = catalogIndex.byAlias.get(fullKey) || [];
  if (fullAliasMatches.length === 1) {
    return {
      status: "resolved",
      ingredient: fullAliasMatches[0],
      matchMethod: "alias",
      rawQuery: cleanedPhrase,
      context,
    };
  }
  if (fullAliasMatches.length > 1) {
    return {
      status: "ambiguous",
      rawQuery: cleanedPhrase,
      context,
    };
  }

  // 2. Diacritic-folded exact catalog lookup (fails closed on ambiguity).
  const foldedIndex = buildFoldedCatalogIndex(ingredients);
  const foldedKey = normalizeForMatching(cleanedPhrase);
  const foldedNameMatches = foldedIndex.byFoldedName.get(foldedKey) || [];
  if (foldedNameMatches.length === 1) {
    return {
      status: "resolved",
      ingredient: foldedNameMatches[0],
      matchMethod: "name",
      rawQuery: cleanedPhrase,
      context,
    };
  }
  if (foldedNameMatches.length > 1) {
    return {
      status: "ambiguous",
      rawQuery: cleanedPhrase,
      context,
    };
  }

  const foldedAliasMatches = foldedIndex.byFoldedAlias.get(foldedKey) || [];
  if (foldedAliasMatches.length === 1) {
    return {
      status: "resolved",
      ingredient: foldedAliasMatches[0],
      matchMethod: "alias",
      rawQuery: cleanedPhrase,
      context,
    };
  }
  if (foldedAliasMatches.length > 1) {
    return {
      status: "ambiguous",
      rawQuery: cleanedPhrase,
      context,
    };
  }

  // 3. Otherwise check for multiple requested source ingredients (e.g., "butter and eggs").
  const parts = splitPotentialMultipleIngredients(cleanedPhrase);
  if (parts.length > 1) {
    return {
      status: "multiple",
      rawQuery: cleanedPhrase,
      candidates: parts,
      context,
    };
  }

  return {
    status: "unknown",
    rawQuery: cleanedPhrase,
    context,
  };
}

function buildSubstitutionMetadata(result, { includePantry, sourceRecognized }) {
  const excluded = result?.excludedCountByReason || {};
  return {
    substitutionUsed: true,
    substitutionSourceRecognized: Boolean(sourceRecognized),
    approvedCandidatesCount: Array.isArray(result?.substitutes)
      ? result.substitutes.length
      : 0,
    excludedByAllergyCount: excluded.allergy ?? 0,
    excludedByDietCount: excluded.diet ?? 0,
    excludedByPreferenceCount: excluded.excludedIngredient ?? 0,
    substitutionAvailabilityIncluded: Boolean(includePantry),
  };
}

function formatRatioLine(ratio, sourceName, targetName, recipeContext = null) {
  if (!ratio) {
    return "Ratio: No reliable fixed ratio applies — adjust to taste or recipe.";
  }

  const safeSource = sourceName || "the original ingredient";
  const safeTarget = targetName || "this substitute";
  let headline;

  if (ratio.confidence === "exact") {
    headline = `Ratio (exact): For every ${ratio.sourceAmount} ${ratio.sourceUnit} of ${safeSource}, use ${ratio.targetAmount} ${ratio.targetUnit} of ${safeTarget}.`;
  } else if (ratio.confidence === "depends_on_recipe") {
    headline = `Ratio (depends on recipe — not a fixed guaranteed ratio): As a rough starting point, for every ${ratio.sourceAmount} ${ratio.sourceUnit} of ${safeSource}, try ${ratio.targetAmount} ${ratio.targetUnit} of ${safeTarget}, then adjust to the recipe.`;
  } else {
    headline = `Ratio (approximate — results may vary): For every ${ratio.sourceAmount} ${ratio.sourceUnit} of ${safeSource}, use ${ratio.targetAmount} ${ratio.targetUnit} of ${safeTarget}.`;
  }

  const filteredNotes = ratio.notes
    ? filterTextForContext(ratio.notes, recipeContext)
    : "";
  return filteredNotes ? `${headline} ${filteredNotes}` : headline;
}

function formatSuggestedQuantityLine(suggestedQuantity, targetName) {
  if (
    !suggestedQuantity ||
    typeof suggestedQuantity.quantity !== "number" ||
    !Number.isFinite(suggestedQuantity.quantity) ||
    !suggestedQuantity.unit
  ) {
    return null;
  }

  const safeTarget = targetName || "this substitute";
  if (suggestedQuantity.dependsOnRecipe) {
    return `Suggested amount (depends on recipe — not guaranteed): ~${suggestedQuantity.quantity} ${suggestedQuantity.unit} of ${safeTarget}.`;
  }
  if (suggestedQuantity.isPrecise) {
    return `Suggested quantity: ${suggestedQuantity.quantity} ${suggestedQuantity.unit} of ${safeTarget}.`;
  }
  return `Suggested quantity (approximate): ${suggestedQuantity.quantity} ${suggestedQuantity.unit} of ${safeTarget}.`;
}

// Reject LLM qualitative prose containing any unsupported numerical claims
// (digits, decimals, fractions, percentages, ratios, number words, units),
// stock/sufficiency assertions, or safety guarantees.
const CONTRADICTORY_LLM_PATTERNS = Object.freeze([
  /\d/,
  /\b(?:percent|percentage)\b|%/i,
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|half|halves|quarter|quarters|third|thirds|eighth|eighths|three[- ]quarters|two[- ]thirds|one[- ]third|one[- ]half|one[- ]quarter|double|twice|triple|dozen)\b/i,
  /\b(?:tbsp|tablespoons?|tsp|teaspoons?|cups?|ml|milliliters?|millilitres?|liters?|litres?|grams?|kilograms?|kg|oz|ounces?|lbs?|pounds?|pinch(?:es)?|dash(?:es)?)\b/i,
  /\b(?:no\s+fixed(?:\s+guaranteed)?\s+ratio|no\s+reliable\s+fixed\s+ratio|equal\s+parts|same\s+amount|ratio\s+of|volume\s+ratio)\b/i,
  /\b(?:smoke\s+point|smoking\s+point|avoid(?:s|ing)?\s+smoking|prevent(?:s|ing)?\s+smoking|burns?\s+at|flash\s+point|degrees?|fahrenheit|celsius|higher[- ]heat|high[- ]heat\s+(?:suitability|saut[eé]ing|cooking|frying))\b/i,
  /\b(?:contains?\s+water|water\s+content|fat\s+content|protein\s+content|moisture\s+content|moisture\s+compensation|compensat(?:e|es|ing)\s+for\s+[^.]*water)\b/i,
  /\b(?:liquid\s+at\s+room\s+temperature|milk\s+solids(?:\s+for\s+browning)?|preserv(?:e|es|ing)\s+[^.]*aroma|nutty,?\s+creamy\s+notes)\b/i,
  /\b(?:you\s+have\s+(?:enough|sufficient|plenty)|sufficient\s+stock|low\s+stock|in\s+stock|out\s+of\s+stock|available\s+in\s+your\s+pantry|allergen[- ]free|nut[- ]free|dairy[- ]free|gluten[- ]free|safe\s+to\s+eat|completely\s+safe|guaranteed\s+(?:safe|results?|outcome|swap)|cross[- ]contamination[- ]free)\b/i,
]);

// Guard against prose discussing cooking methods irrelevant to the active context.
const CONTEXT_MISMATCH_PATTERNS = Object.freeze([
  {
    allowedContexts: new Set(["baking", "dessert", "breakfast"]),
    pattern:
      /\b(?:bak(?:e|ed|ing)|baked\s+crumbs?|baked\s+goods?|simple\s+batters?|batters?|crumb(?:s|ly)?|softer,?\s*moister\s+(?:results?|baked|crumbs?|texture)|creamed?\s+(?:solid\s+)?butter|creaming\s+method|flaky\s+(?:pastry|crust)|dough|frosting|muffins?|cakes?|cookies?)\b/i,
  },
  {
    allowedContexts: new Set(["whipping", "dessert"]),
    pattern: /\b(?:stiff\s+peaks?|whipped\s+cream|whipping\s+cream)\b/i,
  },
  {
    allowedContexts: new Set(["scrambling", "omelet", "breakfast"]),
    pattern: /\b(?:scrambled\s+eggs?|soft\s+curds?|omelette|omelet)\b/i,
  },
  {
    allowedContexts: new Set(["frying", "stir-fry", "sauteing", "roasting"]),
    pattern: /\b(?:deep[- ]fry(?:ing)?|pan[- ]fry(?:ing)?|shallow[- ]fry(?:ing)?)\b/i,
  },
]);

function filterTextForContext(text, recipeContext) {
  if (typeof text !== "string") {
    return "";
  }
  const trimmed = text.trim();
  if (!trimmed || !recipeContext) {
    return trimmed;
  }

  const active = new Set([
    ...(recipeContext.primaryContext ? [recipeContext.primaryContext] : []),
    ...(Array.isArray(recipeContext.detectedContexts)
      ? recipeContext.detectedContexts
      : []),
  ]);
  if (active.size === 0 || active.has("general")) {
    return trimmed;
  }

  // Filter semicolon-separated clauses so relevant portions survive while
  // unrelated cooking-method clauses are omitted.
  const clauses = trimmed
    .split(/\s*;\s*/)
    .map((part) => part.replace(/\.+$/, "").trim())
    .filter(Boolean)
    .filter((clause) => !hasIrrelevantContextClaim(clause, recipeContext));

  if (clauses.length === 0) {
    return "";
  }
  const joined = clauses.join("; ");
  return /[.!?]$/.test(joined) ? joined : `${joined}.`;
}

function hasIrrelevantContextClaim(text, recipeContext) {
  if (typeof text !== "string" || text.trim().length === 0 || !recipeContext) {
    return false;
  }
  const active = new Set([
    ...(recipeContext.primaryContext ? [recipeContext.primaryContext] : []),
    ...(Array.isArray(recipeContext.detectedContexts)
      ? recipeContext.detectedContexts
      : []),
  ]);
  if (active.size === 0 || active.has("general")) {
    return false;
  }

  for (const rule of CONTEXT_MISMATCH_PATTERNS) {
    const allowed = [...active].some((ctx) => rule.allowedContexts.has(ctx));
    if (!allowed && rule.pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function hasContradictoryLlmClaim(text, recipeContext = null) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return false;
  }
  if (CONTRADICTORY_LLM_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  return hasIrrelevantContextClaim(text, recipeContext);
}

function buildAuthoritativeFactsLines(result, { includePantry = true } = {}) {
  const sourceName = result?.source?.name || "this ingredient";
  const recipeContext = result?.recipeContext || null;
  const approved = (Array.isArray(result?.substitutes) ? result.substitutes : []).slice(
    0,
    MAX_SUBSTITUTION_CANDIDATES_FOR_LLM
  );

  const lines = [];
  for (const item of approved) {
    lines.push(`- ${item.name}`);
    lines.push(
      `  ${formatRatioLine(item.ratio, sourceName, item.name, recipeContext)}`
    );
    const suggestedLine = formatSuggestedQuantityLine(
      item.suggestedQuantity,
      item.name
    );
    if (suggestedLine) {
      lines.push(`  ${suggestedLine}`);
    }
    lines.push(`  ${formatPantryLine(item.pantry, includePantry)}`);
  }

  return lines;
}

function buildCuratedQualitativeLines(result) {
  const recipeContext = result?.recipeContext || null;
  const approved = (Array.isArray(result?.substitutes) ? result.substitutes : []).slice(
    0,
    MAX_SUBSTITUTION_CANDIDATES_FOR_LLM
  );

  const lines = [];
  for (const item of approved) {
    const notes = [];
    const taste = filterTextForContext(
      item.compatibility?.tasteDifference,
      recipeContext
    );
    const texture = filterTextForContext(
      item.compatibility?.textureDifference,
      recipeContext
    );
    const adjustment = filterTextForContext(
      item.compatibility?.cookingAdjustment,
      recipeContext
    );
    if (taste) {
      notes.push(`Taste: ${taste}`);
    }
    if (texture) {
      notes.push(`Texture: ${texture}`);
    }
    if (adjustment) {
      notes.push(`Adjustment: ${adjustment}`);
    }
    if (notes.length > 0) {
      lines.push(`- ${item.name}: ${notes.join(" ")}`);
    }
  }
  return lines;
}

function composeFinalSubstitutionReply({
  result,
  includePantry = true,
} = {}) {
  const sourceName = result?.source?.name || "this ingredient";
  const safetyNotice = result?.safetyNotice || SUBSTITUTION_SAFETY_NOTICE;
  const factsLines = buildAuthoritativeFactsLines(result, { includePantry });
  const curatedNotes = buildCuratedQualitativeLines(result);

  const lines = [
    `Verified PantryAI substitutions for ${sourceName}:`,
    "",
    ...factsLines,
  ];

  // Always compose cooking explanations strictly from verified, context-filtered
  // catalog fields so free-form LLM text cannot introduce unsupported factual claims.
  if (curatedNotes.length > 0) {
    lines.push("", "Cooking notes:", ...curatedNotes);
  }

  lines.push("", safetyNotice);
  return {
    reply: lines.join("\n"),
    llmExplanationUsed: false,
  };
}

function formatPantryLine(pantry, includePantry) {
  if (!includePantry || pantry?.status === "omitted") {
    return "Pantry availability: omitted (pantry context is disabled).";
  }
  if (!pantry) {
    return "Pantry availability: unknown.";
  }
  if (pantry.status === "available_sufficient") {
    const expiryNote =
      pantry.expiryStatus === "expiring_soon" ? ", expiring soon" : "";
    return `Pantry availability: available (${pantry.availableQuantity} ${pantry.availableUnit}${expiryNote}).`;
  }
  if (pantry.status === "available_low_stock") {
    return `Pantry availability: low stock (${pantry.availableQuantity} ${pantry.availableUnit}).`;
  }
  if (pantry.status === "quantity_unknown") {
    return `Pantry availability: present (${pantry.availableQuantity} ${pantry.availableUnit}), exact sufficiency unknown.`;
  }
  if (pantry.hasExpiredOnly) {
    return "Pantry availability: unavailable (only expired stock recorded; do not use).";
  }
  return "Pantry availability: not in pantry.";
}

function buildDeterministicSubstitutionReply({
  resolution,
  result = null,
  includePantry = true,
  llmUnavailableReason = null,
} = {}) {
  const safetyNotice = result?.safetyNotice || SUBSTITUTION_SAFETY_NOTICE;

  if (!resolution || resolution.status === "multiple") {
    return [
      "I can check verified substitutions for one ingredient at a time to keep allergy and context checks accurate.",
      "Please ask about a single ingredient (for example: \"What can I substitute for butter?\").",
      "",
      safetyNotice,
    ].join("\n");
  }

  if (resolution.status === "ambiguous") {
    return [
      `More than one ingredient in the PantryAI catalog matched "${resolution.rawQuery}".`,
      "Please specify the exact ingredient name so I do not guess or apply the wrong safety check.",
      "",
      safetyNotice,
    ].join("\n");
  }

  if (resolution.status !== "resolved" || !result) {
    const label = resolution.rawQuery ? `"${resolution.rawQuery}"` : "that ingredient";
    return [
      `I could not recognize ${label} in the PantryAI verified ingredient catalog, so I have not invented a substitution or ratio.`,
      "Please check the ingredient name or try asking about a catalog ingredient.",
      "",
      safetyNotice,
    ].join("\n");
  }

  const sourceName = result.source?.name || resolution.ingredient?.name || "this ingredient";
  const excluded = result.excludedCountByReason || {};
  const approved = Array.isArray(result.substitutes) ? result.substitutes : [];

  if (!result.source?.hasCuratedRule) {
    return [
      `PantryAI does not currently have a verified curated substitution rule for ${sourceName}.`,
      "This does not mean alternatives do not exist in cooking generally, only that I will not invent an unverified personalized substitute or ratio.",
      "",
      safetyNotice,
    ].join("\n");
  }

  if (approved.length === 0) {
    const reasons = [];
    if (excluded.allergy > 0) {
      reasons.push(
        `${excluded.allergy} candidate(s) excluded by your declared allergy rules`
      );
    }
    if (excluded.unverifiedAllergens > 0) {
      reasons.push(
        `${excluded.unverifiedAllergens} candidate(s) could not be approved because allergen metadata is unverified`
      );
    }
    if (excluded.diet > 0) {
      reasons.push(
        `${excluded.diet} candidate(s) excluded by your dietary preferences`
      );
    }
    if (excluded.excludedIngredient > 0) {
      reasons.push(
        `${excluded.excludedIngredient} candidate(s) excluded by your excluded-ingredients list`
      );
    }
    if (excluded.context > 0) {
      reasons.push(
        `${excluded.context} candidate(s) incompatible with the "${result.recipeContext?.primaryContext || "general"}" cooking context`
      );
    }

    const lines = [
      `No verified, eligible PantryAI substitution is available for ${sourceName}.`,
    ];
    if (reasons.length > 0) {
      lines.push(`Why: ${reasons.join("; ")}.`);
    }
    lines.push(
      "I have not invented or approved an unverified substitute.",
      "",
      safetyNotice
    );
    return lines.join("\n");
  }

  // Verified approved candidates exist (e.g. Ollama unavailable / model missing fallback)
  const recipeContext = result?.recipeContext || null;
  const limited = approved.slice(0, MAX_SUBSTITUTION_CANDIDATES_FOR_LLM);
  const intro = llmUnavailableReason
    ? `Here are verified PantryAI substitutions for ${sourceName} (returned directly because ${llmUnavailableReason}):`
    : `Here are verified PantryAI substitutions for ${sourceName}:`;

  const lines = [intro, ""];
  for (const item of limited) {
    lines.push(`- ${item.name}`);
    lines.push(
      `  ${formatRatioLine(item.ratio, sourceName, item.name, recipeContext)}`
    );
    const suggestedLine = formatSuggestedQuantityLine(
      item.suggestedQuantity,
      item.name
    );
    if (suggestedLine) {
      lines.push(`  ${suggestedLine}`);
    }
    lines.push(`  ${formatPantryLine(item.pantry, includePantry)}`);
    const taste = filterTextForContext(
      item.compatibility?.tasteDifference,
      recipeContext
    );
    const texture = filterTextForContext(
      item.compatibility?.textureDifference,
      recipeContext
    );
    const adjustment = filterTextForContext(
      item.compatibility?.cookingAdjustment,
      recipeContext
    );
    if (taste) {
      lines.push(`  Taste: ${taste}`);
    }
    if (texture) {
      lines.push(`  Texture: ${texture}`);
    }
    if (adjustment) {
      lines.push(`  Adjustment: ${adjustment}`);
    }
  }

  lines.push("", safetyNotice);
  return lines.join("\n");
}

function buildCompactSubstitutionContext(result, { includePantry = true } = {}) {
  const recipeContext = result?.recipeContext || null;
  const limited = (Array.isArray(result?.substitutes) ? result.substitutes : []).slice(
    0,
    MAX_SUBSTITUTION_CANDIDATES_FOR_LLM
  );

  // Send qualitative cooking metadata only (filtered for active context) to the LLM;
  // all numerical ratios, quantities, and pantry availability are rendered deterministically.
  return {
    source: {
      name: result?.source?.name || "",
      category: result?.source?.category || "",
      context: recipeContext?.primaryContext || "general",
      contextSource: recipeContext?.contextSource || "uncertain",
    },
    pantryIncluded: Boolean(includePantry),
    approvedSubstitutes: limited.map((item) => ({
      name: item.name,
      category: item.category,
      tasteDifference: filterTextForContext(
        item.compatibility?.tasteDifference || "",
        recipeContext
      ),
      textureDifference: filterTextForContext(
        item.compatibility?.textureDifference || "",
        recipeContext
      ),
      cookingAdjustment: filterTextForContext(
        item.compatibility?.cookingAdjustment || "",
        recipeContext
      ),
    })),
    excludedSummary: {
      allergy: result?.excludedCountByReason?.allergy ?? 0,
      unverifiedAllergens: result?.excludedCountByReason?.unverifiedAllergens ?? 0,
      diet: result?.excludedCountByReason?.diet ?? 0,
      excludedIngredient: result?.excludedCountByReason?.excludedIngredient ?? 0,
      context: result?.excludedCountByReason?.context ?? 0,
    },
  };
}

module.exports = {
  MAX_SUBSTITUTION_CANDIDATES_FOR_LLM,
  isSubstitutionRequest,
  extractSubstitutionIngredient,
  buildSubstitutionMetadata,
  buildDeterministicSubstitutionReply,
  buildCompactSubstitutionContext,
  composeFinalSubstitutionReply,
  hasContradictoryLlmClaim,
  filterTextForContext,
};
