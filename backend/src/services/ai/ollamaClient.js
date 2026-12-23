const { stripThinkingTraces } = require("./prompts");

function createAiError(code, statusCode, message) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function normalizeModelName(name) {
  return typeof name === "string" ? name.trim().toLowerCase() : "";
}

function isModelInstalled(installedModels, targetModel) {
  const target = normalizeModelName(targetModel);
  if (!target || !Array.isArray(installedModels)) {
    return false;
  }
  return installedModels.some((entry) => {
    const candidate = normalizeModelName(entry?.name || entry?.model);
    if (!candidate) return false;
    return candidate === target || candidate === `${target}:latest`;
  });
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw createAiError(
        "AI_TIMEOUT",
        504,
        "The AI service took too long to respond. Please try again."
      );
    }
    throw createAiError(
      "OLLAMA_UNAVAILABLE",
      503,
      "The local AI service is currently unavailable."
    );
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonSafely(response, fallbackErrorCode, fallbackMessage) {
  try {
    return await response.json();
  } catch {
    throw createAiError(fallbackErrorCode, 502, fallbackMessage);
  }
}

async function listModels({
  baseUrl,
  timeoutMs,
  fetchImpl = globalThis.fetch,
}) {
  const response = await fetchWithTimeout(
    `${baseUrl}/api/tags`,
    { method: "GET", headers: { accept: "application/json" } },
    timeoutMs,
    fetchImpl
  );

  if (!response.ok) {
    throw createAiError(
      "OLLAMA_UNAVAILABLE",
      503,
      "The local AI service is currently unavailable."
    );
  }

  const payload = await parseJsonSafely(
    response,
    "AI_GENERATION_FAILED",
    "Received an invalid response from the AI service."
  );

  if (!payload || !Array.isArray(payload.models)) {
    throw createAiError(
      "AI_GENERATION_FAILED",
      502,
      "Received an invalid response from the AI service."
    );
  }

  return payload.models;
}

async function checkHealth({
  baseUrl,
  model,
  timeoutMs,
  fetchImpl = globalThis.fetch,
}) {
  try {
    const models = await listModels({ baseUrl, timeoutMs, fetchImpl });
    return {
      reachable: true,
      modelInstalled: isModelInstalled(models, model),
      installedModelCount: models.length,
    };
  } catch {
    return {
      reachable: false,
      modelInstalled: false,
      installedModelCount: 0,
    };
  }
}

async function chat({
  baseUrl,
  model,
  messages,
  timeoutMs,
  numCtx,
  fetchImpl = globalThis.fetch,
}) {
  const startedAt = Date.now();
  const requestBody = {
    model,
    messages,
    stream: false,
    think: false,
  };

  if (Number.isInteger(numCtx) && numCtx > 0) {
    requestBody.options = { num_ctx: numCtx };
  }

  const response = await fetchWithTimeout(
    `${baseUrl}/api/chat`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(requestBody),
    },
    timeoutMs,
    fetchImpl
  );

  if (!response.ok) {
    if (response.status === 404) {
      throw createAiError(
        "MODEL_NOT_FOUND",
        503,
        "The configured AI model is not installed."
      );
    }
    throw createAiError(
      "AI_GENERATION_FAILED",
      502,
      "The AI service failed to generate a response."
    );
  }

  const payload = await parseJsonSafely(
    response,
    "AI_GENERATION_FAILED",
    "Received an invalid response from the AI service."
  );

  const rawContent = payload?.message?.content;
  if (typeof rawContent !== "string") {
    throw createAiError(
      "AI_GENERATION_FAILED",
      502,
      "Received an invalid response from the AI service."
    );
  }

  const reply = stripThinkingTraces(rawContent);
  if (!reply) {
    throw createAiError(
      "AI_GENERATION_FAILED",
      502,
      "The AI service returned an empty response."
    );
  }

  return {
    reply,
    model: typeof payload.model === "string" && payload.model.trim()
      ? payload.model.trim()
      : model,
    finishReason:
      typeof payload.done_reason === "string" ? payload.done_reason : null,
    durationMs: Date.now() - startedAt,
  };
}

module.exports = {
  createAiError,
  isModelInstalled,
  listModels,
  checkHealth,
  chat,
};
