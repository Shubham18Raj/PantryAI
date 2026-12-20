const { aiConfig } = require("../../config/aiConfig");
const ollamaClient = require("./ollamaClient");
const { buildCookingSystemPrompt } = require("./prompts");

function createAiService({
  config = aiConfig,
  client = ollamaClient,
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

  async function chat({ message, conversationHistory = [] }) {
    if (!config.enabled) {
      throw client.createAiError(
        "AI_DISABLED",
        503,
        "AI assistant features are currently disabled."
      );
    }

    const messages = [
      { role: "system", content: buildCookingSystemPrompt() },
      ...conversationHistory.map((entry) => ({
        role: entry.role,
        content: entry.content,
      })),
      { role: "user", content: message },
    ];

    const result = await client.chat({
      baseUrl: config.baseUrl,
      model: config.model,
      messages,
      timeoutMs: config.timeoutMs,
      fetchImpl,
    });

    return {
      reply: result.reply,
      model: result.model,
      provider: config.provider,
      metadata: {
        finishReason: result.finishReason,
        durationMs: result.durationMs,
        historyMessagesUsed: conversationHistory.length,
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
  createAiService,
  getAiStatus: () => defaultAiService.getStatus(),
  sendChatMessage: (input) => defaultAiService.chat(input),
};
