const env = require("./env");

const AI_LIMITS = Object.freeze({
  MAX_MESSAGE_LENGTH: 1500,
  MAX_HISTORY_MESSAGES: 12,
  MAX_HISTORY_MESSAGE_LENGTH: 2000,
  MAX_HISTORY_TOTAL_CHARS: 8000,
  // Conservative character-based budget used when kitchen context is attached
  // (not exact token counting; leaves headroom inside OLLAMA_NUM_CTX).
  MAX_HISTORY_MESSAGES_WITH_CONTEXT: 8,
  MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT: 3000,
});

const AI_CONTEXT_LIMITS = Object.freeze({
  MAX_PANTRY_ITEMS: 35,
  MAX_RECOMMENDED_RECIPES: 5,
  MAX_PLANNED_MEALS: 10,
  MAX_SHOPPING_ITEMS: 8,
  MAX_LABEL_LENGTH: 80,
  MAX_CONTEXT_CHARS: 5000,
  MAX_PREFERENCE_TAGS: 20,
  DEFAULT_EXPIRING_SOON_DAYS: 7,
});

const AI_SAFETY_NOTICE =
  "Declared recipe allergen metadata cannot guarantee the absence of cross-contamination. Always verify product labels, food freshness, and safe cooking temperatures.";

const aiConfig = Object.freeze({
  enabled: env.aiEnabled,
  provider: "ollama",
  baseUrl: env.ollamaBaseUrl,
  model: env.ollamaModel,
  numCtx: env.ollamaNumCtx,
  timeoutMs: env.aiTimeoutMs,
  healthTimeoutMs: env.ollamaHealthTimeoutMs,
  limits: AI_LIMITS,
  contextLimits: AI_CONTEXT_LIMITS,
  safetyNotice: AI_SAFETY_NOTICE,
});

module.exports = {
  aiConfig,
  AI_LIMITS,
  AI_CONTEXT_LIMITS,
  AI_SAFETY_NOTICE,
};
