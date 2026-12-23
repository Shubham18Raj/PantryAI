const { aiConfig, AI_LIMITS, AI_SAFETY_NOTICE } = require("../../config/aiConfig");
const ollamaClient = require("./ollamaClient");
const { buildKitchenContext } = require("./kitchenContextService");
const {
  buildCookingSystemPrompt,
  buildKitchenSystemPrompt,
} = require("./prompts");
const {
  GENERATION_MODE,
  shouldUseZeroRecommendationFallback,
  buildZeroRecommendationFallbackReply,
} = require("./recipeGroundingFallback");

// Character-based compaction (not exact token counting): preserves newest messages
// in chronological order and drops oldest messages first when budget is exceeded.
function compactConversationHistory(
  conversationHistory,
  {
    maxMessages = AI_LIMITS.MAX_HISTORY_MESSAGES_WITH_CONTEXT,
    maxTotalChars = AI_LIMITS.MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT,
  } = {}
) {
  if (!Array.isArray(conversationHistory) || conversationHistory.length === 0) {
    return [];
  }

  const keptReversed = [];
  let usedChars = 0;

  for (let i = conversationHistory.length - 1; i >= 0; i -= 1) {
    if (keptReversed.length >= maxMessages) {
      break;
    }
    const entry = conversationHistory[i];
    if (!entry || typeof entry.content !== "string") {
      continue;
    }
    const entryLength = entry.content.length;
    if (usedChars + entryLength > maxTotalChars) {
      break;
    }
    keptReversed.push({
      role: entry.role,
      content: entry.content,
    });
    usedChars += entryLength;
  }

  return keptReversed.reverse();
}

function extractSafeContextSummary(contextUsed) {
  if (!contextUsed || typeof contextUsed !== "object") {
    return null;
  }
  return {
    pantryItemsIncluded: contextUsed.pantryItemsIncluded ?? 0,
    pantryItemsTruncated: contextUsed.pantryItemsTruncated ?? 0,
    expiredItemsCount: contextUsed.expiredItemsCount ?? 0,
    expiredItemsTruncated: contextUsed.expiredItemsTruncated ?? 0,
    expiringSoonCount: contextUsed.expiringSoonCount ?? 0,
    allergiesEnforcedCount: contextUsed.allergiesEnforcedCount ?? 0,
    recommendedRecipesIncluded: contextUsed.recommendedRecipesIncluded ?? 0,
    plannedMealsIncluded: contextUsed.plannedMealsIncluded ?? 0,
    shoppingListToBuyCount: contextUsed.shoppingListToBuyCount ?? 0,
  };
}

function createAiService({
  config = aiConfig,
  client = ollamaClient,
  contextLoader = buildKitchenContext,
  fetchImpl,
} = {}) {
  async function getStatus() {
    if (!config.enabled) {
      return {
        enabled: false,
        provider: config.provider,
        ollamaAvailable: false,
        model: config.model,
        modelInstalled: false,
        message: "AI assistant features are currently disabled.",
      };
    }

    const health = await client.checkHealth({
      baseUrl: config.baseUrl,
      model: config.model,
      timeoutMs: config.healthTimeoutMs,
      fetchImpl,
    });

    if (!health.reachable) {
      return {
        enabled: true,
        provider: config.provider,
        ollamaAvailable: false,
        model: config.model,
        modelInstalled: false,
        message: "The local AI service is currently unavailable.",
      };
    }

    if (!health.modelInstalled) {
      return {
        enabled: true,
        provider: config.provider,
        ollamaAvailable: true,
        model: config.model,
        modelInstalled: false,
        message: "The configured AI model is not installed.",
      };
    }

    return {
      enabled: true,
      provider: config.provider,
      ollamaAvailable: true,
      model: config.model,
      modelInstalled: true,
      message: "AI assistant is ready.",
    };
  }

  async function chat({
    userId,
    message,
    conversationHistory = [],
    context = {},
    now = new Date(),
  }) {
    if (!config.enabled) {
      throw client.createAiError(
        "AI_DISABLED",
        503,
        "AI assistant features are currently disabled."
      );
    }

    const useKitchenContext = context?.useKitchenContext !== false;
    const includePantry = context?.includePantry !== false;
    const includeRecipes = context?.includeRecipes !== false;
    const startedAt = Date.now();
    let systemPrompt;
    let effectiveHistory;
    let safeContextUsed = null;

    if (useKitchenContext) {
      if (!userId) {
        throw new TypeError("Authenticated userId is required for kitchen-aware AI chat.");
      }

      const kitchenContext = await contextLoader({
        userId,
        options: context,
        now,
      });
      safeContextUsed = extractSafeContextSummary(kitchenContext?.contextUsed);

      if (
        shouldUseZeroRecommendationFallback({
          useKitchenContext,
          includeRecipes,
          kitchenContext,
          message,
        })
      ) {
        return {
          reply: buildZeroRecommendationFallbackReply(kitchenContext, {
            includePantry,
          }),
          model: null,
          provider: "pantryai",
          metadata: {
            finishReason: GENERATION_MODE.DETERMINISTIC_FALLBACK,
            durationMs: Math.max(0, Date.now() - startedAt),
            historyMessagesUsed: 0,
            contextUsed: safeContextUsed,
            safetyNotice: config.safetyNotice || AI_SAFETY_NOTICE,
            generationMode: GENERATION_MODE.DETERMINISTIC_FALLBACK,
          },
        };
      }

      systemPrompt = buildKitchenSystemPrompt(kitchenContext, {
        maxContextChars:
          config.contextLimits?.MAX_CONTEXT_CHARS ?? undefined,
      });

      const limits = config.limits || AI_LIMITS;
      effectiveHistory = compactConversationHistory(conversationHistory, {
        maxMessages:
          limits.MAX_HISTORY_MESSAGES_WITH_CONTEXT ??
          AI_LIMITS.MAX_HISTORY_MESSAGES_WITH_CONTEXT,
        maxTotalChars:
          limits.MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT ??
          AI_LIMITS.MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT,
      });
    } else {
      systemPrompt = buildCookingSystemPrompt();
      effectiveHistory = conversationHistory.map((entry) => ({
        role: entry.role,
        content: entry.content,
      }));
    }

    const messages = [
      { role: "system", content: systemPrompt },
      ...effectiveHistory,
      { role: "user", content: message },
    ];

    const result = await client.chat({
      baseUrl: config.baseUrl,
      model: config.model,
      messages,
      timeoutMs: config.timeoutMs,
      numCtx: config.numCtx,
      fetchImpl,
    });

    return {
      reply: result.reply,
      model: result.model,
      provider: config.provider,
      metadata: {
        finishReason: result.finishReason,
        durationMs: result.durationMs,
        historyMessagesUsed: effectiveHistory.length,
        contextUsed: safeContextUsed,
        safetyNotice: config.safetyNotice || AI_SAFETY_NOTICE,
        generationMode: GENERATION_MODE.LLM,
      },
    };
  }

  return {
    getStatus,
    chat,
  };
}

const defaultAiService = createAiService();

module.exports = {
  compactConversationHistory,
  createAiService,
  getAiStatus: () => defaultAiService.getStatus(),
  sendChatMessage: (input) => defaultAiService.chat(input),
};
