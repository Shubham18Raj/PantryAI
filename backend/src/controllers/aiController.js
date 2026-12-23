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
  AI_CONTEXT_TOO_LARGE: Object.freeze({
    statusCode: 413,
    message:
      "Your kitchen context exceeds the AI prompt size limit. Try disabling some context sections.",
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

function getSuccessResponseMessage(metadata) {
  if (metadata?.generationMode !== "deterministic_fallback") {
    return "AI response generated successfully.";
  }

  if (metadata?.substitution?.substitutionUsed === true) {
    if (metadata.substitution.substitutionSourceRecognized === false) {
      return "Ingredient could not be uniquely resolved; deterministic clarification returned.";
    }
    if ((metadata.substitution.approvedCandidatesCount ?? 0) > 0) {
      return "Verified deterministic substitution response returned.";
    }
    return "No eligible verified substitutions found; deterministic response returned.";
  }

  return "No validated matching recipes found; deterministic pantry summary returned.";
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
      // Ownership ALWAYS comes from authenticated req.user.id, never req.body.
      userId: req.user.id,
      message: parsed.data.message,
      conversationHistory: parsed.data.conversationHistory,
      context: parsed.data.context,
    });

    return res.status(200).json({
      success: true,
      message: getSuccessResponseMessage(result?.metadata),
      data: result,
    });
  } catch (error) {
    const safeError =
      error && typeof error.code === "string"
        ? SAFE_AI_ERROR_RESPONSES[error.code]
        : null;

    if (safeError) {
      // Log only non-sensitive operational metadata (never chat contents, context, credentials, or tokens)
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
