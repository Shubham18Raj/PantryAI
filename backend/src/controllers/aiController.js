const { aiChatBodySchema } = require("../validators/aiValidators");
const { getAiStatus, sendChatMessage } = require("../services/ai/aiService");

const SAFE_AI_ERROR_RESPONSES = Object.freeze({
  AI_DISABLED: Object.freeze({
    statusCode: 503,
    message: "AI assistant features are currently disabled.",
  }),
  OLLAMA_UNAVAILABLE: Object.freeze({
    statusCode: 503,
    message: "The local AI service is currently unavailable.",
  }),
  MODEL_NOT_FOUND: Object.freeze({
    statusCode: 503,
    message: "The configured AI model is not installed.",
  }),
  AI_TIMEOUT: Object.freeze({
    statusCode: 504,
    message: "The AI service took too long to respond. Please try again.",
  }),
  AI_GENERATION_FAILED: Object.freeze({
    statusCode: 502,
    message: "The AI service failed to generate a response.",
  }),
});

async function getStatus(req, res, next) {
  try {
    const status = await getAiStatus();
    return res.status(200).json({
      success: true,
      message: "AI status retrieved successfully.",
      data: status,
    });
  } catch (error) {
    return next(error);
  }
}

async function chat(req, res, next) {
  try {
    const parsed = aiChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid AI chat request.",
        code: "INVALID_AI_REQUEST",
        errors: parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    const result = await sendChatMessage({
      message: parsed.data.message,
      conversationHistory: parsed.data.conversationHistory,
    });

    return res.status(200).json({
      success: true,
      message: "AI response generated successfully.",
      data: result,
    });
  } catch (error) {
    const safeError =
      error && typeof error.code === "string"
        ? SAFE_AI_ERROR_RESPONSES[error.code]
        : null;

    if (safeError) {
      // Log only non-sensitive operational metadata (never chat contents, credentials, or tokens)
      console.error(
        `[AI] ${req.method} ${req.originalUrl} failed (${error.code}, status=${safeError.statusCode})`
      );
      return res.status(safeError.statusCode).json({
        success: false,
        message: safeError.message,
        code: error.code,
      });
    }

    return next(error);
  }
}

module.exports = {
  getStatus,
  chat,
};
