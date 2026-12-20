const env = require("./env");

const AI_LIMITS = Object.freeze({
  MAX_MESSAGE_LENGTH: 1500,
  MAX_HISTORY_MESSAGES: 12,
  MAX_HISTORY_MESSAGE_LENGTH: 2000,
  MAX_HISTORY_TOTAL_CHARS: 8000,
});

const aiConfig = Object.freeze({
  enabled: env.aiEnabled,
  provider: "ollama",
  baseUrl: env.ollamaBaseUrl,
  model: env.ollamaModel,
  timeoutMs: env.aiTimeoutMs,
  healthTimeoutMs: env.ollamaHealthTimeoutMs,
  limits: AI_LIMITS,
});

module.exports = {
  aiConfig,
  AI_LIMITS,
};
