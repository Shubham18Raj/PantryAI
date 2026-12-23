const GENERATION_MODE = Object.freeze({
  LLM: "llm",
  DETERMINISTIC_FALLBACK: "deterministic_fallback",
});

// Supported personalized pantry-based meal/recipe request patterns:
// 1. Direct "what can/could/should/shall I cook/make/prepare/bake/eat" requests
//    (excluding pure technique/temperature/timing questions such as "at what temperature").
// 2. Recommendation/meal-request phrasing paired with a personal pantry/inventory anchor
//    (e.g., "suggest a meal using my pantry", "recommend a recipe based on what I have",
//    "dinner ideas from my fridge", "find a recipe using my expiring ingredients").
// Conservative by design: general cooking knowledge questions, pure pantry inventory
// lookups, and generic recipes without a personal pantry anchor return false.
const DIRECT_WHAT_CAN_I_COOK_PATTERN =
  /\bwhat\s+(?:can|could|should|shall)\s+i\s+(?:cook|make|prepare|bake|eat)\b/;

const TECHNIQUE_DETAIL_PATTERN =
  /\b(?:what\s+temp(?:erature)?|degrees?|how\s+long|boiling\s+point|internal\s+temp(?:erature)?|safe\s+temp(?:erature)?)\b/;

const RECIPE_OR_MEAL_NOUN_PATTERN =
  /\b(?:recipe|recipes|meal|meals|dish|dishes|dinner|lunch|breakfast|snack|snacks|supper|brunch|ideas?|something\s+to\s+(?:eat|cook|make|prepare))\b/;

const REQUEST_CUE_PATTERN =
  /\b(?:suggest|recommend|find|give|show|share|propose|plan|need|want|looking\s+for|ideas?|any|help|make|cook|prepare|eat|use|using|create|pick|choose|decide|based\s+on)\b/;

const PERSONAL_PANTRY_ANCHOR_PATTERN =
  /\b(?:my\s+(?:pantry|kitchen|fridge|refrigerator|freezer|cupboard|stock|ingredients?|food|groceries|items?|leftovers?|expiring|available)|from\s+(?:my\s+)?(?:pantry|kitchen|fridge|refrigerator|freezer|cupboard|stock)|in\s+my\s+(?:pantry|kitchen|fridge|refrigerator|freezer|cupboard)|what\s+i\s+(?:have|already\s+have|got|have\s+stocked|have\s+available|have\s+in\s+my\s+\w+)|what's\s+in\s+my\s+(?:pantry|kitchen|fridge|refrigerator|freezer|cupboard)|available\s+ingredients?|current\s+ingredients?|stocked\s+ingredients?|ingredients?\s+i\s+have|expiring(?:\s+soon)?\s+(?:ingredients?|items?|food)|with\s+what\s+i\s+have|based\s+on\s+(?:my|what\s+i)|using\s+what\s+i|(?:using|from)\s+my\s+[a-z][a-z\s-]{0,30})\b/;

const GENERAL_RECIPE_OVERRIDE_PATTERN =
  /\b(?:general\s+recipe|classic\s+recipe|traditional\s+recipe|standard\s+recipe|unrelated\s+to\s+my\s+pantry|not\s+based\s+on\s+my\s+pantry|ignore\s+my\s+pantry)\b/;

function normalizeMessageForIntent(message) {
  if (typeof message !== "string") {
    return "";
  }
  return message
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isPersonalizedRecipeRequest(message) {
  const normalized = normalizeMessageForIntent(message);
  if (!normalized) {
    return false;
  }

  // Respect explicit requests for generic recipes unrelated to the user's pantry
  if (GENERAL_RECIPE_OVERRIDE_PATTERN.test(normalized)) {
    return false;
  }

  if (
    DIRECT_WHAT_CAN_I_COOK_PATTERN.test(normalized) &&
    !TECHNIQUE_DETAIL_PATTERN.test(normalized)
  ) {
    return true;
  }

  return (
    RECIPE_OR_MEAL_NOUN_PATTERN.test(normalized) &&
    REQUEST_CUE_PATTERN.test(normalized) &&
    PERSONAL_PANTRY_ANCHOR_PATTERN.test(normalized)
  );
}

function shouldUseZeroRecommendationFallback({
  useKitchenContext,
  includeRecipes,
  kitchenContext,
  message,
}) {
  if (!useKitchenContext || !includeRecipes) {
    return false;
  }

  const recommendedRecipes = kitchenContext?.recommendedRecipes;
  if (!Array.isArray(recommendedRecipes) || recommendedRecipes.length > 0) {
    return false;
  }

  return isPersonalizedRecipeRequest(message);
}

function sanitizeDisplayText(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/[\u0000-\u001F\u007F<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatQuantityUnit(item) {
  const hasValidQuantity =
    typeof item?.quantity === "number" && Number.isFinite(item.quantity);
  const unit = sanitizeDisplayText(item?.unit);

  if (!hasValidQuantity) {
    return "quantity unspecified";
  }
  return unit ? `${item.quantity} ${unit}` : String(item.quantity);
}

function formatDayCount(days, unitLabel) {
  const abs = Math.abs(days);
  return `${abs} ${unitLabel}${abs === 1 ? "" : "s"}`;
}

function formatUsableItemStatus(item) {
  const details = [];
  const status = sanitizeDisplayText(item?.expiryStatus);
  const expiryDate = sanitizeDisplayText(item?.expiryDate);
  const days = item?.daysRemaining;
  const hasDays = typeof days === "number" && Number.isFinite(days);

  if (status === "expiring_soon") {
    details.push("expiring soon");
    if (hasDays) {
      details.push(
        days === 0
          ? "expires today"
          : `${formatDayCount(days, "day")} remaining`
      );
    }
    if (expiryDate) {
      details.push(expiryDate);
    }
  } else if (status === "fresh") {
    details.push("fresh");
    if (expiryDate) {
      details.push(`expires ${expiryDate}`);
    }
  } else if (status === "no_expiry") {
    details.push("no expiry date");
  } else if (status) {
    details.push(status.replace(/_/g, " "));
  }

  if (item?.isLowStock === true) {
    details.push("low stock");
  }

  return details.length > 0 ? ` (${details.join(", ")})` : "";
}

function formatExpiredItemStatus(item) {
  const details = ["expired"];
  const expiryDate = sanitizeDisplayText(item?.expiryDate);
  const days = item?.daysRemaining;
  const hasDays = typeof days === "number" && Number.isFinite(days);

  if (hasDays && days < 0) {
    details.push(`${formatDayCount(days, "day")} ago`);
  }
  if (expiryDate) {
    details.push(expiryDate);
  }

  return ` (${details.join(", ")})`;
}

function buildZeroRecommendationFallbackReply(
  kitchenContext,
  { includePantry = true } = {}
) {
  const usableStock = Array.isArray(kitchenContext?.pantry?.usableStock)
    ? kitchenContext.pantry.usableStock
    : [];
  const expiredItems = Array.isArray(kitchenContext?.pantry?.expiredItems)
    ? kitchenContext.pantry.expiredItems
    : [];
  const contextUsed =
    kitchenContext?.contextUsed && typeof kitchenContext.contextUsed === "object"
      ? kitchenContext.contextUsed
      : {};
  const allergies = Array.isArray(kitchenContext?.preferences?.allergies)
    ? kitchenContext.preferences.allergies
    : [];
  const allergiesEnforcedCount =
    Number.isInteger(contextUsed.allergiesEnforcedCount) &&
    contextUsed.allergiesEnforcedCount > 0
      ? contextUsed.allergiesEnforcedCount
      : allergies.length;

  const lines = [
    "I couldn't find any validated matching PantryAI recipes based on your current pantry and active filters.",
    "",
  ];

  if (!includePantry) {
    lines.push(
      "Pantry item details were omitted from this request because pantry context is disabled."
    );
  } else {
    if (usableStock.length > 0) {
      lines.push("Verified usable pantry items:");
      for (const item of usableStock) {
        const name = sanitizeDisplayText(item?.name) || "Unnamed item";
        lines.push(
          `- ${name}: ${formatQuantityUnit(item)}${formatUsableItemStatus(item)}`
        );
      }
      if (contextUsed.pantryItemsTruncated > 0) {
        lines.push(
          `- (${contextUsed.pantryItemsTruncated} additional usable pantry item(s) omitted due to context limits.)`
        );
      }
    } else {
      lines.push("Verified usable pantry items: none currently listed.");
    }

    lines.push("");

    if (expiredItems.length > 0) {
      lines.push("Expired items (do not use for cooking):");
      for (const item of expiredItems) {
        const name = sanitizeDisplayText(item?.name) || "Unnamed item";
        lines.push(
          `- ${name}: ${formatQuantityUnit(item)}${formatExpiredItemStatus(item)}`
        );
      }
      if (contextUsed.expiredItemsTruncated > 0) {
        lines.push(
          `- (${contextUsed.expiredItemsTruncated} additional expired item(s) omitted due to context limits.)`
        );
      }
    } else if (contextUsed.expiredItemsCount > 0) {
      lines.push(
        `Expired items: ${contextUsed.expiredItemsCount} expired item(s) recorded and excluded from cooking suggestions.`
      );
    } else {
      lines.push("Expired items: none currently listed.");
    }
  }

  if (allergiesEnforcedCount > 0) {
    lines.push(
      "",
      "Declared allergy exclusions are enforced during PantryAI recipe validation, though recipe metadata cannot guarantee the absence of cross-contamination."
    );
  }

  lines.push(
    "",
    "To find a validated matching recipe, you may need to add more pantry ingredients or review your active dietary filters. I have not invented a recipe or assumed any unverified ingredients, quantities, stock sufficiency, or meal suitability."
  );

  return lines.join("\n");
}

module.exports = {
  GENERATION_MODE,
  isPersonalizedRecipeRequest,
  shouldUseZeroRecommendationFallback,
  buildZeroRecommendationFallbackReply,
};
