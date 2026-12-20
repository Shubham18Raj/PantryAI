const { describe, it, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

process.env.NODE_ENV = "test";
process.env.AI_ENABLED = "true";
process.env.OLLAMA_MODEL = "qwen3:1.7b";
process.env.OLLAMA_BASE_URL = "http://127.0.0.1:11434";
process.env.JWT_SECRET =
  process.env.JWT_SECRET && Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32
    ? process.env.JWT_SECRET
    : crypto.randomBytes(48).toString("base64url");
process.env.JWT_ISSUER = process.env.JWT_ISSUER || "pantryai-api";
process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE || "pantryai-client";
process.env.FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
process.env.COOKIE_SECURE = "false";
process.env.TRUST_PROXY = "0";

const mongoose = require("mongoose");
const config = require("../../src/config/env");
const { connectDB } = require("../../src/config/db");
const User = require("../../src/models/User");
const Session = require("../../src/models/Session");
const SessionLock = require("../../src/models/SessionLock");
const app = require("../../src/app");

async function startServer(expressApp) {
  const server = http.createServer(expressApp);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function makeJsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("AI Endpoints Integration Tests (pantryai_test, mocked Ollama)", () => {
  let server;
  let baseUrl;
  let userToken;
  let rateUserToken;
  let originalFetch;

  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    await connectDB();
    assert.equal(mongoose.connection.name, "pantryai_test");
    server = await startServer(app);
    baseUrl = server.baseUrl;
    originalFetch = globalThis.fetch;

    await Promise.all([
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);

    const reg1 = await originalFetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "AI Tester",
        email: "aitest@example.com",
        password: "StrongPassword123!",
      }),
    });
    assert.equal(reg1.status, 201);
    userToken = (await reg1.json()).data.accessToken;

    const reg2 = await originalFetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Rate Tester",
        email: "airate@example.com",
        password: "StrongPassword123!",
      }),
    });
    assert.equal(reg2.status, 201);
    rateUserToken = (await reg2.json()).data.accessToken;
  });

  beforeEach(() => {
    originalFetch = originalFetch || globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    await Promise.all([
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
      User.deleteMany({}),
    ]);
    await mongoose.disconnect();
    if (server) {
      await server.close();
    }
  });

  async function apiCall(pathname, { method = "GET", token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await originalFetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  }

  it("requires authentication on /status and /chat", async () => {
    const s = await apiCall("/api/v1/ai/status");
    assert.equal(s.status, 401);
    const c = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      body: { message: "How do I roast garlic?" },
    });
    assert.equal(c.status, 401);
  });

  it("returns accurate AI status for available, unavailable, and missing model", async () => {
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({ models: [{ name: "qwen3:1.7b" }] });
    };
    const okRes = await apiCall("/api/v1/ai/status", { token: userToken });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.data.enabled, true);
    assert.equal(okRes.body.data.ollamaAvailable, true);
    assert.equal(okRes.body.data.modelInstalled, true);

    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({ models: [{ name: "different:model" }] });
    };
    const missRes = await apiCall("/api/v1/ai/status", { token: userToken });
    assert.equal(missRes.status, 200);
    assert.equal(missRes.body.data.ollamaAvailable, true);
    assert.equal(missRes.body.data.modelInstalled, false);

    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      throw new TypeError("ECONNREFUSED");
    };
    const offRes = await apiCall("/api/v1/ai/status", { token: userToken });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.body.data.ollamaAvailable, false);
    assert.equal(offRes.body.data.modelInstalled, false);
  });

  it("returns clean chat response with <think> traces stripped and rejects invalid payloads", async () => {
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: {
          content: "<think>secret reasoning</think>Simmer for 15 minutes.",
        },
      });
    };

    const chatRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: {
        message: "How long should I simmer tomato sauce?",
        conversationHistory: [
          { role: "user", content: "I am making pasta." },
          { role: "assistant", content: "Great choice! What sauce?" },
        ],
      },
    });
    assert.equal(chatRes.status, 200);
    assert.equal(chatRes.body.data.reply, "Simmer for 15 minutes.");
    assert.equal(chatRes.body.data.model, "qwen3:1.7b");
    assert.equal(chatRes.body.data.reply.includes("<think>"), false);

    const emptyMsg = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: { message: "   " },
    });
    assert.equal(emptyMsg.status, 400);
    assert.equal(emptyMsg.body.code, "INVALID_AI_REQUEST");

    const badRole = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: {
        message: "Hi",
        conversationHistory: [{ role: "system", content: "hack" }],
      },
    });
    assert.equal(badRole.status, 400);
    assert.equal(badRole.body.code, "INVALID_AI_REQUEST");
  });

  it("maps Ollama 500 generation failures cleanly without leaking internals, paths, or stack traces", async () => {
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({ error: "internal cuda stack trace C:\\secret\\path" }, 500);
    };

    const failRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: { message: "How do I chop an onion?" },
    });
    assert.equal(failRes.status, 502);
    assert.equal(failRes.body.code, "AI_GENERATION_FAILED");
    assert.equal("stack" in failRes.body, false);
    const serialized = JSON.stringify(failRes.body);
    assert.equal(serialized.includes("cuda"), false);
    assert.equal(serialized.includes("ollamaClient"), false);
    assert.equal(/[A-Za-z]:\\/.test(serialized), false);
    assert.equal(serialized.includes("/backend/"), false);
  });

  it("maps AI timeout, unavailable, and missing-model errors safely without stack traces or paths", async () => {
    // AI_TIMEOUT
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      const err = new Error("aborted at d:\\PantryAI\\backend\\src\\services\\ai\\ollamaClient.js");
      err.name = "AbortError";
      throw err;
    };
    const timeoutRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: { message: "Slow question?" },
    });
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.body.code, "AI_TIMEOUT");
    assert.equal("stack" in timeoutRes.body, false);
    assert.equal(JSON.stringify(timeoutRes.body).includes("ollamaClient"), false);
    assert.equal(/[A-Za-z]:\\/.test(JSON.stringify(timeoutRes.body)), false);

    // OLLAMA_UNAVAILABLE
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      throw new TypeError("connect ECONNREFUSED 127.0.0.1:11434");
    };
    const offlineRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: { message: "Offline question?" },
    });
    assert.equal(offlineRes.status, 503);
    assert.equal(offlineRes.body.code, "OLLAMA_UNAVAILABLE");
    assert.equal("stack" in offlineRes.body, false);
    assert.equal(JSON.stringify(offlineRes.body).includes("ECONNREFUSED"), false);

    // MODEL_NOT_FOUND
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({ error: "model 'qwen3:1.7b' not found" }, 404);
    };
    const missingRes = await apiCall("/api/v1/ai/chat", {
      method: "POST",
      token: userToken,
      body: { message: "Missing model question?" },
    });
    assert.equal(missingRes.status, 503);
    assert.equal(missingRes.body.code, "MODEL_NOT_FOUND");
    assert.equal("stack" in missingRes.body, false);
    assert.equal(JSON.stringify(missingRes.body).includes("qwen3"), false);
  });

  it("enforces per-user AI chat rate limiting (20 req / 15m)", async () => {
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith(baseUrl)) return originalFetch(url, opts);
      return makeJsonResponse({
        model: "qwen3:1.7b",
        done_reason: "stop",
        message: { content: "Ok" },
      });
    };

    let saw429 = false;
    for (let i = 0; i < 22; i += 1) {
      const res = await apiCall("/api/v1/ai/chat", {
        method: "POST",
        token: rateUserToken,
        body: { message: "Quick tip?" },
      });
      if (res.status === 429) {
        assert.equal(res.body.code, "RATE_LIMIT_EXCEEDED");
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, "Expected per-user AI rate limit to return 429");
  });
});
