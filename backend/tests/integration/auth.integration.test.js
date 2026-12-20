const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET && Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32
    ? process.env.JWT_SECRET
    : crypto.randomBytes(48).toString("base64url");
process.env.JWT_ISSUER = process.env.JWT_ISSUER || "pantryai-api";
process.env.JWT_AUDIENCE = process.env.JWT_AUDIENCE || "pantryai-client";
process.env.FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
process.env.COOKIE_SECURE = "false";

const mongoose = require("mongoose");
const jwtLib = require("jsonwebtoken");
const config = require("../../src/config/env");
const { connectDB } = require("../../src/config/db");
const User = require("../../src/models/User");
const Session = require("../../src/models/Session");
const SessionLock = require("../../src/models/SessionLock");
const {
  createSession,
  rotateSession,
  revokeSessionByToken,
  rollbackRotation,
  enforceActiveSessionLimit,
  revokeAllActiveSessions,
  revokeFamilySessions,
  acquireUserSessionLock,
  renewUserSessionLock,
  releaseUserSessionLock,
  assertLockOwned,
  withUserSessionLock,
} = require("../../src/services/refreshTokenService");
const {
  REFRESH_TOKEN_COOKIE_NAME,
  hashRefreshToken,
} = require("../../src/utils/refreshToken");

function loadFreshApp() {
  const toClear = [
    "../../src/middleware/rateLimiters",
    "../../src/routes/authRoutes",
    "../../src/app",
  ];
  for (const rel of toClear) {
    delete require.cache[require.resolve(rel)];
  }
  return require("../../src/app");
}

function getSetCookieHeaders(response) {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

function extractRefreshCookie(response) {
  const headers = getSetCookieHeaders(response);
  const header = headers.find((h) => h.startsWith(`${REFRESH_TOKEN_COOKIE_NAME}=`));
  if (!header) {
    return null;
  }
  const [nameValue, ...attrs] = header.split(";").map((part) => part.trim());
  const value = nameValue.slice(`${REFRESH_TOKEN_COOKIE_NAME}=`.length);
  return { raw: header, value, attrs };
}

function isClearedCookie(cookie) {
  if (!cookie) return false;
  const lower = cookie.raw.toLowerCase();
  return (
    cookie.value === "" &&
    lower.includes("max-age=0") &&
    lower.includes("expires=thu, 01 jan 1970")
  );
}

async function startServer(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function request(baseUrl, pathname, { method = "GET", body, cookie, rawCookieHeader, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (body !== undefined) {
    reqHeaders["content-type"] = "application/json";
  }
  if (rawCookieHeader !== undefined) {
    reqHeaders.cookie = rawCookieHeader;
  } else if (cookie) {
    reqHeaders.cookie = `${REFRESH_TOKEN_COOKIE_NAME}=${cookie}`;
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  return {
    status: response.status,
    headers: response.headers,
    body: data,
    refreshCookie: extractRefreshCookie(response),
  };
}

describe("Auth API Integration Tests (MongoDB pantryai_test, Session collection)", () => {
  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    assert.match(
      config.mongodbTestUri,
      /\/pantryai_test(\?|$)/,
      "Refusing to run integration tests against a non-test database"
    );
    await connectDB();
    await Promise.all([Session.syncIndexes(), SessionLock.syncIndexes()]);
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
    ]);
  });

  after(async () => {
    await Promise.all([
      User.deleteMany({}),
      Session.deleteMany({}),
      SessionLock.deleteMany({}),
    ]);
    await mongoose.disconnect();
  });

  it("creates unique, active-eviction, family, and TTL indexes on the Session collection", async () => {
    const indexes = await Session.collection.indexes();
    const tokenHashIdx = indexes.find((idx) => idx.key && idx.key.tokenHash === 1);
    const ttlIdx = indexes.find((idx) => idx.key && idx.key.expiresAt === 1);
    const activeIdx = indexes.find((idx) => idx.name === "session_user_active_eviction_idx");
    const familyIdx = indexes.find((idx) => idx.name === "session_user_family_idx");

    assert.ok(tokenHashIdx && tokenHashIdx.unique === true);
    assert.ok(ttlIdx && ttlIdx.expireAfterSeconds === 0);
    assert.ok(activeIdx);
    assert.ok(familyIdx);

    const lockIndexes = await SessionLock.collection.indexes();
    const lockTtlIdx = lockIndexes.find((idx) => idx.key && idx.key.expiresAt === 1);
    assert.ok(lockTtlIdx && lockTtlIdx.expireAfterSeconds === 0);
  });

  it("registers, logs in, stores only SHA-256 hashes in sessions, and sets hardened cookie", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "  Alice Chef  ",
          email: "  ALICE@Example.COM  ",
          password: "StrongPassword123!",
        },
      });

      assert.equal(reg.status, 201);
      assert.equal(reg.body.success, true);
      assert.equal(reg.body.data.user.email, "alice@example.com");
      assert.equal(reg.body.data.user.role, "user");
      assert.equal("passwordHash" in reg.body.data.user, false);
      assert.equal("refreshTokens" in reg.body.data.user, false);
      assert.ok(reg.refreshCookie && reg.refreshCookie.value.length === 43);

      const lowerAttrs = reg.refreshCookie.attrs.map((a) => a.toLowerCase());
      assert.ok(lowerAttrs.includes("httponly"));
      assert.ok(lowerAttrs.includes("samesite=lax"));
      assert.ok(lowerAttrs.includes("path=/api/v1/auth"));
      assert.ok(lowerAttrs.includes("max-age=604800"));

      const sessions = await Session.find({ userId: reg.body.data.user.id }).lean();
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].tokenHash, hashRefreshToken(reg.refreshCookie.value));
      assert.notEqual(sessions[0].tokenHash, reg.refreshCookie.value);
      assert.equal(sessions[0].revokedAt, null);

      const rawUser = await User.collection.findOne({
        _id: new mongoose.Types.ObjectId(reg.body.data.user.id),
      });
      assert.equal("refreshTokens" in rawUser, false);

      const dup = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Alice Two",
          email: "alice@example.com",
          password: "StrongPassword123!",
        },
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.code, "EMAIL_ALREADY_EXISTS");

      const loginRes = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "alice@example.com", password: "StrongPassword123!" },
      });
      assert.equal(loginRes.status, 200);
      assert.notEqual(loginRes.refreshCookie.value, reg.refreshCookie.value);
      assert.equal(await Session.countDocuments({ userId: reg.body.data.user.id }), 2);
    } finally {
      await srv.close();
    }
  });

  it("rotates refresh tokens atomically and detects rotated-token reuse", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Carol",
          email: "carol@example.com",
          password: "StrongPassword123!",
        },
      });
      const session1Token = reg.refreshCookie.value;

      const login2 = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "carol@example.com", password: "StrongPassword123!" },
      });
      const session2Token = login2.refreshCookie.value;

      const rotated = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: session1Token,
        headers: { origin: config.frontendUrl },
      });
      assert.equal(rotated.status, 200);
      const session1RotatedToken = rotated.refreshCookie.value;

      const oldDoc = await Session.findOne({ tokenHash: hashRefreshToken(session1Token) }).lean();
      const newDoc = await Session.findOne({ tokenHash: hashRefreshToken(session1RotatedToken) }).lean();
      assert.equal(oldDoc.revocationReason, "rotated");
      assert.equal(oldDoc.replacedByHash, hashRefreshToken(session1RotatedToken));
      assert.equal(newDoc.familyId, oldDoc.familyId);
      assert.equal(newDoc.revokedAt, null);

      const replay = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: session1Token,
      });
      assert.equal(replay.status, 401);
      assert.equal(replay.body.code, "TOKEN_REUSE_DETECTED");
      assert.equal(isClearedCookie(replay.refreshCookie), true);

      const afterReplay1 = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: session1RotatedToken,
      });
      const afterReplay2 = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: session2Token,
      });
      assert.equal(afterReplay1.status, 401);
      assert.equal(afterReplay2.status, 401);
    } finally {
      await srv.close();
    }
  });

  it("detects sequential replay of a logged-out (unexpired) token and revokes all active sessions", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Replay Logout",
          email: "replay-logout@example.com",
          password: "StrongPassword123!",
        },
      });
      const sessionA = reg.refreshCookie.value;

      const loginB = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "replay-logout@example.com", password: "StrongPassword123!" },
      });
      const sessionB = loginB.refreshCookie.value;

      const out = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
        cookie: sessionA,
      });
      assert.equal(out.status, 200);
      assert.equal(isClearedCookie(out.refreshCookie), true);

      // Session B is healthy immediately after ordinary logout of A
      const healthyB = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: sessionB,
      });
      assert.equal(healthyB.status, 200);
      const sessionB2 = healthyB.refreshCookie.value;

      // Now replay logged-out token A sequentially -> must trigger reuse detection and revoke B2
      const replay = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: sessionA,
      });
      assert.equal(replay.status, 401);
      assert.equal(replay.body.code, "TOKEN_REUSE_DETECTED");
      assert.equal(isClearedCookie(replay.refreshCookie), true);

      const afterReplayB2 = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: sessionB2,
      });
      assert.equal(afterReplayB2.status, 401);
    } finally {
      await srv.close();
    }
  });

  it("handles concurrent refresh requests atomically", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Race User",
          email: "race@example.com",
          password: "StrongPassword123!",
        },
      });
      const sharedToken = reg.refreshCookie.value;

      const results = await Promise.all([
        request(srv.baseUrl, "/api/v1/auth/refresh", {
          method: "POST",
          cookie: sharedToken,
        }),
        request(srv.baseUrl, "/api/v1/auth/refresh", {
          method: "POST",
          cookie: sharedToken,
        }),
      ]);

      const successes = results.filter((r) => r.status === 200);
      const failures = results.filter((r) => r.status === 401);

      assert.equal(successes.length, 1);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].body.code, "TOKEN_REUSE_DETECTED");
      assert.equal(isClearedCookie(failures[0].refreshCookie), true);

      const activeCount = await Session.countDocuments({
        userId: reg.body.data.user.id,
        revokedAt: null,
      });
      assert.equal(activeCount, 0);
    } finally {
      await srv.close();
    }
  });

  it("handles concurrent refresh and logout without leaving the family alive or kicking unrelated devices", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      for (let round = 0; round < 5; round += 1) {
        await Promise.all([User.deleteMany({}), Session.deleteMany({})]);
        const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
          method: "POST",
          body: {
            name: "Concurrent RL",
            email: `crl-${round}@example.com`,
            password: "StrongPassword123!",
          },
        });
        const deviceA = reg.refreshCookie.value;

        const loginB = await request(srv.baseUrl, "/api/v1/auth/login", {
          method: "POST",
          body: { email: `crl-${round}@example.com`, password: "StrongPassword123!" },
        });
        const deviceB = loginB.refreshCookie.value;

        const [refRes, outRes] = await Promise.all([
          request(srv.baseUrl, "/api/v1/auth/refresh", {
            method: "POST",
            cookie: deviceA,
          }),
          request(srv.baseUrl, "/api/v1/auth/logout", {
            method: "POST",
            cookie: deviceA,
          }),
        ]);

        assert.equal(outRes.status, 200);
        assert.equal(isClearedCookie(outRes.refreshCookie), true);
        assert.ok(refRes.status === 200 || refRes.status === 401);
        assert.notEqual(refRes.body.code, "TOKEN_REUSE_DETECTED");

        // Device A's entire family must have 0 active sessions regardless of who won
        const docA = await Session.findOne({ tokenHash: hashRefreshToken(deviceA) }).lean();
        const activeInFamilyA = await Session.countDocuments({
          userId: reg.body.data.user.id,
          familyId: docA.familyId,
          revokedAt: null,
        });
        assert.equal(activeInFamilyA, 0);

        // Unrelated Device B must remain active
        const refreshB = await request(srv.baseUrl, "/api/v1/auth/refresh", {
          method: "POST",
          cookie: deviceB,
        });
        assert.equal(refreshB.status, 200);
      }
    } finally {
      await srv.close();
    }
  });

  it("enforces max 5 active sessions under concurrent logins with deterministic eviction", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Concurrent Login",
          email: "concurrent-login@example.com",
          password: "StrongPassword123!",
        },
      });
      const initialToken = reg.refreshCookie.value;

      const loginResults = await Promise.all(
        Array.from({ length: 8 }, () =>
          request(srv.baseUrl, "/api/v1/auth/login", {
            method: "POST",
            body: {
              email: "concurrent-login@example.com",
              password: "StrongPassword123!",
            },
          })
        )
      );

      for (const res of loginResults) {
        assert.equal(res.status, 200);
      }

      const activeSessions = await Session.find({
        userId: reg.body.data.user.id,
        revokedAt: null,
      })
        .sort({ createdAt: 1, tokenHash: 1 })
        .lean();
      assert.equal(activeSessions.length, 5);

      // Evicted initial token must return INVALID_REFRESH_TOKEN (not TOKEN_REUSE_DETECTED)
      const evictedRes = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: initialToken,
      });
      assert.equal(evictedRes.status, 401);
      assert.equal(evictedRes.body.code, "INVALID_REFRESH_TOKEN");

      // Active sessions remain untouched after evicted token attempt
      assert.equal(
        await Session.countDocuments({ userId: reg.body.data.user.id, revokedAt: null }),
        5
      );
    } finally {
      await srv.close();
    }
  });

  it("cleans up expired tokens and never triggers false-positive reuse for expired revoked tokens", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Expiry User",
          email: "expiry@example.com",
          password: "StrongPassword123!",
        },
      });
      const expiredToken = reg.refreshCookie.value;

      const login2 = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "expiry@example.com", password: "StrongPassword123!" },
      });
      const activeToken = login2.refreshCookie.value;

      // Mark first token BOTH revoked AND expired
      await Session.updateOne(
        { tokenHash: hashRefreshToken(expiredToken) },
        {
          $set: {
            revokedAt: new Date(Date.now() - 120_000),
            revocationReason: "rotated",
            expiresAt: new Date(Date.now() - 60_000),
          },
        }
      );

      const expiredRes = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: expiredToken,
      });
      assert.equal(expiredRes.status, 401);
      assert.equal(expiredRes.body.code, "REFRESH_TOKEN_EXPIRED");
      assert.equal(isClearedCookie(expiredRes.refreshCookie), true);

      // Expired document must be deleted from MongoDB
      const deletedDoc = await Session.findOne({ tokenHash: hashRefreshToken(expiredToken) }).lean();
      assert.equal(deletedDoc, null);

      // Unrelated active session must NOT have been revoked
      const activeStillWorks = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: activeToken,
      });
      assert.equal(activeStillWorks.status, 200);
    } finally {
      await srv.close();
    }
  });

  it("rejects duplicate refreshToken cookies on /refresh and /logout", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Dup Cookie",
          email: "dupcookie@example.com",
          password: "StrongPassword123!",
        },
      });
      const t1 = reg.refreshCookie.value;
      const t2 = crypto.randomBytes(32).toString("base64url");
      const rawCookieHeader = `${REFRESH_TOKEN_COOKIE_NAME}=${t1}; ${REFRESH_TOKEN_COOKIE_NAME}=${t2}`;

      const dupRefresh = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        rawCookieHeader,
      });
      assert.equal(dupRefresh.status, 401);
      assert.equal(dupRefresh.body.code, "INVALID_REFRESH_TOKEN");
      assert.equal(isClearedCookie(dupRefresh.refreshCookie), true);

      const dupLogout = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
        rawCookieHeader,
      });
      assert.equal(dupLogout.status, 400);
      assert.equal(dupLogout.body.code, "INVALID_REFRESH_COOKIE");
      assert.equal(isClearedCookie(dupLogout.refreshCookie), true);
    } finally {
      await srv.close();
    }
  });

  it("sets the Secure cookie flag when COOKIE_SECURE=true (production behavior)", async () => {
    const originalEnv = process.env.NODE_ENV;
    const originalSecure = process.env.COOKIE_SECURE;
    const envResolved = require.resolve("../../src/config/env");
    const rtResolved = require.resolve("../../src/utils/refreshToken");
    const ctrlResolved = require.resolve("../../src/controllers/authController");
    const routesResolved = require.resolve("../../src/routes/authRoutes");
    const appResolved = require.resolve("../../src/app");
    const csrfResolved = require.resolve("../../src/middleware/csrfProtection");

    try {
      process.env.NODE_ENV = "production";
      process.env.COOKIE_SECURE = "true";
      for (const id of [envResolved, rtResolved, ctrlResolved, routesResolved, appResolved, csrfResolved]) {
        delete require.cache[id];
      }

      const prodApp = require("../../src/app");
      const srv = await startServer(prodApp);
      try {
        const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
          method: "POST",
          body: {
            name: "Prod Cookie",
            email: "prodcookie@example.com",
            password: "StrongPassword123!",
          },
        });
        assert.equal(reg.status, 201);
        const lowerAttrs = reg.refreshCookie.attrs.map((a) => a.toLowerCase());
        assert.ok(lowerAttrs.includes("secure"));
        assert.ok(lowerAttrs.includes("httponly"));
        assert.ok(lowerAttrs.includes("samesite=lax"));
        assert.ok(lowerAttrs.includes("path=/api/v1/auth"));

        // Production must reject /refresh missing Origin and Referer
        const noOrigin = await request(srv.baseUrl, "/api/v1/auth/refresh", {
          method: "POST",
          cookie: reg.refreshCookie.value,
        });
        assert.equal(noOrigin.status, 403);
        assert.equal(noOrigin.body.code, "CSRF_ORIGIN_REQUIRED");
      } finally {
        await srv.close();
      }
    } finally {
      process.env.NODE_ENV = originalEnv;
      process.env.COOKIE_SECURE = originalSecure;
      for (const id of [envResolved, rtResolved, ctrlResolved, routesResolved, appResolved, csrfResolved]) {
        delete require.cache[id];
      }
    }
  });

  it("handles JWT issuance failures without persisting unused sessions or breaking rotation", async () => {
    const srv = await startServer(loadFreshApp());
    const origSign = jwtLib.sign;
    try {
      // 1. Register & login succeed normally first to create one user + session
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Fail Handling",
          email: "failhandling@example.com",
          password: "StrongPassword123!",
        },
      });
      assert.equal(reg.status, 201);
      const userId = reg.body.data.user.id;
      const validToken = reg.refreshCookie.value;

      // 2. Force jwt.sign to fail during login -> zero new Session created
      jwtLib.sign = (...args) => {
        const cb = args[args.length - 1];
        if (typeof cb === "function") return cb(new Error("signing boom"));
        throw new Error("signing boom");
      };

      const failLogin = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "failhandling@example.com", password: "StrongPassword123!" },
      });
      assert.equal(failLogin.status, 500);
      assert.equal(await Session.countDocuments({ userId }), 1);

      // 3. Force jwt.sign to fail during refresh -> rollback restores parent session
      const failRefresh = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: validToken,
      });
      assert.equal(failRefresh.status, 500);

      jwtLib.sign = origSign;

      // Original token MUST still be usable after rollback!
      const recoveredRefresh = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: validToken,
      });
      assert.equal(recoveredRefresh.status, 200);
      assert.ok(recoveredRefresh.body.data.accessToken);
    } finally {
      jwtLib.sign = origSign;
      await srv.close();
    }
  });

  it("rolls back parent session when child Session.create fails during rotation", async () => {
    const srv = await startServer(loadFreshApp());
    const origCreate = Session.create.bind(Session);
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Rollback User",
          email: "rollback@example.com",
          password: "StrongPassword123!",
        },
      });
      const token = reg.refreshCookie.value;

      Session.create = async () => {
        throw new Error("simulated session write failure");
      };

      const failed = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: token,
      });
      assert.equal(failed.status, 500);

      Session.create = origCreate;

      const recovered = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: token,
      });
      assert.equal(recovered.status, 200);
    } finally {
      Session.create = origCreate;
      await srv.close();
    }
  });

  it("protects GET /api/v1/auth/me against malformed, invalid, expired, and deleting-account tokens", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Profile User",
          email: "profile@example.com",
          password: "StrongPassword123!",
        },
      });

      const ok = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: `Bearer ${reg.body.data.accessToken}` },
      });
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.body.data.user.preferences, {
        diet: [],
        cuisines: [],
        allergies: [],
        excludedIngredients: [],
      });
      assert.equal("passwordHash" in ok.body.data.user, false);
      assert.equal("refreshTokens" in ok.body.data.user, false);
      assert.equal("accountStatus" in ok.body.data.user, false);

      const badHeader = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: "Basic abc123" },
      });
      assert.equal(badHeader.status, 401);

      const malformedJwt = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: "Bearer not-a-jwt" },
      });
      assert.equal(malformedJwt.status, 401);
      assert.equal(malformedJwt.body.code, "INVALID_ACCESS_TOKEN");

      const wrongUse = jwtLib.sign({ tokenUse: "refresh" }, config.jwtSecret, {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        subject: reg.body.data.user.id,
      });
      const wrongUseRes = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: `Bearer ${wrongUse}` },
      });
      assert.equal(wrongUseRes.status, 401);
      assert.equal(wrongUseRes.body.code, "INVALID_ACCESS_TOKEN");

      const expiredJwt = jwtLib.sign({ tokenUse: "access" }, config.jwtSecret, {
        algorithm: "HS256",
        expiresIn: -10,
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        subject: reg.body.data.user.id,
      });
      const expRes = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: `Bearer ${expiredJwt}` },
      });
      assert.equal(expRes.status, 401);
      assert.equal(expRes.body.code, "ACCESS_TOKEN_EXPIRED");

      await User.updateOne(
        { _id: reg.body.data.user.id },
        { $set: { accountStatus: "deleting", deletionStartedAt: new Date() } }
      );
      const delMe = await request(srv.baseUrl, "/api/v1/auth/me", {
        headers: { authorization: `Bearer ${reg.body.data.accessToken}` },
      });
      assert.equal(delMe.status, 401);
    } finally {
      await srv.close();
    }
  });

  it("enforces Origin precedence over Referer on CSRF checks", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const mismatch = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        headers: {
          origin: "https://attacker.example.com",
          referer: `${config.frontendUrl}/dashboard`,
        },
      });
      assert.equal(mismatch.status, 403);
      assert.equal(mismatch.body.code, "CSRF_ORIGIN_MISMATCH");

      const badLogout = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
        headers: { referer: "https://attacker.example.com/page" },
      });
      assert.equal(badLogout.status, 403);
      assert.equal(badLogout.body.code, "CSRF_ORIGIN_MISMATCH");
    } finally {
      await srv.close();
    }
  });

  it("enforces separate registration, login, and session rate limiters", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      // Exhaust /login (10 attempts)
      for (let i = 0; i < 10; i += 1) {
        const res = await request(srv.baseUrl, "/api/v1/auth/login", {
          method: "POST",
          body: { email: "missing@example.com", password: "WrongPassword123!" },
        });
        assert.equal(res.status, 401);
      }
      const loginLimited = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "missing@example.com", password: "WrongPassword123!" },
      });
      assert.equal(loginLimited.status, 429);
      assert.equal(loginLimited.body.code, "RATE_LIMIT_EXCEEDED");

      // /register MUST NOT be blocked by /login limiter
      const regAfterLoginLimit = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Fresh Reg",
          email: "freshreg@example.com",
          password: "StrongPassword123!",
        },
      });
      assert.equal(regAfterLoginLimit.status, 201);

      // Exhaust remaining /register quota (9 more -> total 10, then 11th is 429)
      for (let i = 0; i < 9; i += 1) {
        const res = await request(srv.baseUrl, "/api/v1/auth/register", {
          method: "POST",
          body: {
            name: "Dup",
            email: "freshreg@example.com",
            password: "StrongPassword123!",
          },
        });
        assert.equal(res.status, 409);
      }
      const regLimited = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Dup",
          email: "freshreg@example.com",
          password: "StrongPassword123!",
        },
      });
      assert.equal(regLimited.status, 429);
      assert.equal(regLimited.body.code, "RATE_LIMIT_EXCEEDED");

      // Session limiter allows 30 requests on /refresh + /logout then returns 429
      for (let i = 0; i < 30; i += 1) {
        const res = await request(srv.baseUrl, "/api/v1/auth/logout", {
          method: "POST",
        });
        assert.equal(res.status, 200);
      }
      const sessionLimited = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
      });
      assert.equal(sessionLimited.status, 429);
      assert.equal(sessionLimited.body.code, "RATE_LIMIT_EXCEEDED");
    } finally {
      await srv.close();
    }
  });

  it("serializes 12 concurrent session admissions to at most 5 active sessions deterministically", async () => {
    const user = await User.create({
      name: "Lock Stress",
      email: "lockstress@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const created = await Promise.all(
      Array.from({ length: 12 }, () => createSession(user._id))
    );
    assert.equal(created.length, 12);

    const activeSessions = await Session.find({
      userId: user._id,
      revokedAt: null,
    })
      .sort({ createdAt: 1, tokenHash: 1 })
      .lean();
    assert.equal(activeSessions.length, 5);

    const evictedCount = await Session.countDocuments({
      userId: user._id,
      revocationReason: "evicted",
    });
    assert.equal(evictedCount, 7);

    // Confirm retained sessions are strictly the 5 newest by (createdAt, tokenHash)
    const allSorted = await Session.find({ userId: user._id })
      .sort({ createdAt: 1, tokenHash: 1 })
      .lean();
    const expectedActiveIds = allSorted.slice(-5).map((s) => String(s._id));
    assert.deepEqual(
      activeSessions.map((s) => String(s._id)),
      expectedActiveIds
    );
  });

  it("keeps active sessions <= 5 under concurrent login/create and refresh admissions", async () => {
    const user = await User.create({
      name: "Mixed Admissions",
      email: "mixed@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const seeds = [];
    for (let i = 0; i < 5; i += 1) {
      seeds.push(await createSession(user._id));
    }

    const mixedOps = [
      ...Array.from({ length: 6 }, () => createSession(user._id)),
      ...seeds.slice(0, 3).map((s) => rotateSession(s.token)),
    ];
    await Promise.all(mixedOps);

    const activeCount = await Session.countDocuments({
      userId: user._id,
      revokedAt: null,
    });
    assert.ok(activeCount <= 5, `Expected <= 5 active sessions, got ${activeCount}`);
    assert.equal(activeCount, 5);
  });

  it("handles logout before parent claim, during claim-to-insert gap, and immediately after insert", async () => {
    const user = await User.create({
      name: "Interleaving User",
      email: "interleave@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    // Case 1: Logout commits before refresh acquires the lock (parent claim)
    const devA1 = await createSession(user._id);
    const devB = await createSession(user._id);

    let releaseHolder;
    const lockHeld = new Promise((resolve) => {
      releaseHolder = resolve;
    });
    let holderAcquired;
    const holderReady = new Promise((resolve) => {
      holderAcquired = resolve;
    });

    const holder = withUserSessionLock(user._id, async () => {
      holderAcquired();
      await lockHeld;
      // Logout executes inside the lock before rotateSession can claim parent
      await Session.updateMany(
        { userId: user._id, familyId: devA1.familyId, revokedAt: null },
        { $set: { revokedAt: new Date(), revocationReason: "logout" } }
      );
    });

    await holderReady;
    const refreshWhileLocked = rotateSession(devA1.token);
    await new Promise((r) => setTimeout(r, 30));
    releaseHolder();
    await holder;

    const resCase1 = await refreshWhileLocked;
    assert.equal(resCase1.status, "invalid");
    assert.equal(
      await Session.countDocuments({ userId: user._id, familyId: devA1.familyId, revokedAt: null }),
      0
    );
    // Unrelated device B stays active
    assert.equal((await rotateSession(devB.token)).status, "rotated");

    // Case 2: Logout arrives right after parent claim and before child insertion
    const devA2 = await createSession(user._id);
    const devC = await createSession(user._id);
    const origCreate = Session.create.bind(Session);
    let logoutPromise;

    Session.create = async (...args) => {
      // Trigger logout while rotateSession holds the lock between parent claim & child insert
      if (!logoutPromise) {
        logoutPromise = revokeSessionByToken(devA2.token);
        await new Promise((r) => setTimeout(r, 25));
      }
      return origCreate(...args);
    };

    try {
      const rotRes = await rotateSession(devA2.token);
      assert.equal(rotRes.status, "rotated");
      const outRes = await logoutPromise;
      assert.equal(outRes.revoked, true);
    } finally {
      Session.create = origCreate;
    }

    // Both parent and newly inserted child in devA2's family must be revoked
    assert.equal(
      await Session.countDocuments({ userId: user._id, familyId: devA2.familyId, revokedAt: null }),
      0
    );
    // Unrelated device C stays active
    assert.equal((await rotateSession(devC.token)).status, "rotated");

    // Case 3: Logout immediately after child insertion kills the child via familyId
    const devA3 = await createSession(user._id);
    const rotA3 = await rotateSession(devA3.token);
    assert.equal(rotA3.status, "rotated");
    const outA3 = await revokeSessionByToken(devA3.token);
    assert.equal(outA3.revoked, true);
    assert.equal(
      await Session.countDocuments({ userId: user._id, familyId: devA3.familyId, revokedAt: null }),
      0
    );
  });

  it("refuses rollback after concurrent logout, eviction, or reuse revocation", async () => {
    const user = await User.create({
      name: "Rollback Guard",
      email: "rbguard@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    for (const reason of ["logout", "evicted", "reuse_detected"]) {
      const s = await createSession(user._id);
      const rot = await rotateSession(s.token);
      assert.equal(rot.status, "rotated");

      // Independently revoke child before rollback runs
      await Session.updateOne(
        { _id: rot.sessionId },
        { $set: { revokedAt: new Date(), revocationReason: reason } }
      );

      const rb = await rollbackRotation({
        userId: user._id,
        parentSessionId: rot.parentSessionId,
        childSessionId: rot.sessionId,
        childTokenHash: rot.tokenHash,
      });
      assert.equal(rb.rolledBack, false, `Expected rollback refused after ${reason}`);

      const parentAfter = await Session.findById(rot.parentSessionId).lean();
      const childAfter = await Session.findById(rot.sessionId).lean();
      assert.equal(parentAfter.revocationReason, "rotated");
      assert.ok(childAfter, `Child must not be deleted after ${reason}`);
      assert.equal(childAfter.revocationReason, reason);
    }

    // Also refuse rollback if parent itself was altered/evicted
    const s2 = await createSession(user._id);
    const rot2 = await rotateSession(s2.token);
    await Session.updateOne(
      { _id: rot2.parentSessionId },
      { $set: { revocationReason: "evicted" } }
    );
    const rbParent = await rollbackRotation({
      userId: user._id,
      parentSessionId: rot2.parentSessionId,
      childSessionId: rot2.sessionId,
      childTokenHash: rot2.tokenHash,
    });
    assert.equal(rbParent.rolledBack, false);
    assert.equal(rbParent.reason, "parent_changed");
    assert.ok(await Session.findById(rot2.sessionId).lean());
  });

  it("renews the MongoDB session lease during a long-running operation", async () => {
    const user = await User.create({
      name: "Lease Renew",
      email: "leaserenew@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    let observedRenewals = 0;
    let observedLost = true;

    await withUserSessionLock(
      user._id,
      async (lock) => {
        await new Promise((r) => setTimeout(r, 220));
        await assertLockOwned(lock);
        observedRenewals = lock.renewalCount;
        observedLost = lock.lost;

        // While renewed lock is held, another acquirer must time out
        await assert.rejects(
          () =>
            acquireUserSessionLock(user._id, {
              leaseTtlMs: 120,
              acquireTimeoutMs: 60,
            }),
          (err) => err.statusCode === 503 && err.code === "SESSION_LOCK_TIMEOUT"
        );
      },
      { leaseTtlMs: 120, renewIntervalMs: 35 }
    );

    assert.equal(observedLost, false);
    assert.ok(observedRenewals >= 2, `Expected >= 2 renewals, got ${observedRenewals}`);
  });

  it("detects lease expiry/theft and prevents a stale worker from releasing or mutating sessions", async () => {
    const user = await User.create({
      name: "Stale Worker",
      email: "staleworker@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });
    const session = await createSession(user._id);

    // Worker A acquires a short lease
    const lockA = await acquireUserSessionLock(user._id, { leaseTtlMs: 60 });
    await new Promise((r) => setTimeout(r, 90));

    // Worker B steals the expired lease
    const lockB = await acquireUserSessionLock(user._id, { leaseTtlMs: 5000 });
    assert.notEqual(lockA.ownerId, lockB.ownerId);

    // Worker A attempts renewal -> must detect ownership loss
    const renewedA = await renewUserSessionLock(lockA);
    assert.equal(renewedA, false);
    assert.equal(lockA.lost, true);

    // Worker A releasing must NOT clear Worker B's lock
    await releaseUserSessionLock(lockA);
    await assertLockOwned(lockB);

    // Stale Worker A cannot perform ANY protected session mutation
    await assert.rejects(
      () => assertLockOwned(lockA),
      (err) => err.code === "SESSION_LOCK_LOST"
    );
    await assert.rejects(
      () => enforceActiveSessionLimit(user._id, new Date(), lockA),
      (err) => err.code === "SESSION_LOCK_LOST"
    );
    await assert.rejects(
      () => revokeAllActiveSessions(user._id, new Date(), "reuse_detected", lockA),
      (err) => err.code === "SESSION_LOCK_LOST"
    );
    await assert.rejects(
      () => revokeFamilySessions(user._id, session.familyId, new Date(), "logout", lockA),
      (err) => err.code === "SESSION_LOCK_LOST"
    );

    // Verify Worker B's session was completely untouched
    const stillActive = await Session.findById(session.sessionId).lean();
    assert.equal(stillActive.revokedAt, null);

    await releaseUserSessionLock(lockB);
  });

  it("handles refresh rollback refusal (401) and rollback DB error (503) explicitly", async () => {
    const srv = await startServer(loadFreshApp());
    const origSign = jwtLib.sign;
    const origDeleteOne = Session.deleteOne.bind(Session);
    const origLog = console.error;
    console.error = () => {};

    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Rollback Ctrl",
          email: "rbctrl@example.com",
          password: "StrongPassword123!",
        },
      });
      const token = reg.refreshCookie.value;

      // Case 1: jwt.sign fails AND child was revoked concurrently before rollback runs
      jwtLib.sign = (...args) => {
        const cb = args[args.length - 1];
        // Simulate concurrent logout revoking the newly created child before rollback
        Session.updateMany(
          { userId: reg.body.data.user.id, revokedAt: null },
          { $set: { revokedAt: new Date(), revocationReason: "logout" } }
        ).then(() => cb(new Error("jwt fail")));
      };

      const refused = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: token,
      });
      assert.equal(refused.status, 401);
      assert.equal(refused.body.code, "INVALID_REFRESH_TOKEN");
      assert.equal(isClearedCookie(refused.refreshCookie), true);

      // Case 2: jwt.sign fails AND rollback DB operation throws -> 503 REFRESH_ROLLBACK_FAILED
      jwtLib.sign = origSign;
      const login2 = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: { email: "rbctrl@example.com", password: "StrongPassword123!" },
      });
      const token2 = login2.refreshCookie.value;

      jwtLib.sign = (...args) => {
        const cb = args[args.length - 1];
        cb(new Error("jwt fail 2"));
      };
      Session.deleteOne = async () => {
        throw new Error("rollback db boom");
      };

      const rollbackFail = await request(srv.baseUrl, "/api/v1/auth/refresh", {
        method: "POST",
        cookie: token2,
      });
      assert.equal(rollbackFail.status, 503);
      assert.equal(rollbackFail.body.code, "REFRESH_ROLLBACK_FAILED");
    } finally {
      jwtLib.sign = origSign;
      Session.deleteOne = origDeleteOne;
      console.error = origLog;
      await srv.close();
    }
  });

  it("preserves the refresh cookie when logout fails due to a temporary MongoDB error", async () => {
    const srv = await startServer(loadFreshApp());
    const origUpdateMany = Session.updateMany.bind(Session);
    const origLog = console.error;
    console.error = () => {};

    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Logout DB Fail",
          email: "logoutdbfail@example.com",
          password: "StrongPassword123!",
        },
      });
      const token = reg.refreshCookie.value;

      Session.updateMany = async () => {
        throw new Error("simulated MongoDB outage during logout");
      };

      const failedLogout = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
        cookie: token,
      });
      assert.equal(failedLogout.status, 500);
      assert.equal(failedLogout.refreshCookie, null);

      // Session remains revocable when DB recovers and client retries logout
      Session.updateMany = origUpdateMany;
      const retryLogout = await request(srv.baseUrl, "/api/v1/auth/logout", {
        method: "POST",
        cookie: token,
      });
      assert.equal(retryLogout.status, 200);
      assert.equal(isClearedCookie(retryLogout.refreshCookie), true);
    } finally {
      Session.updateMany = origUpdateMany;
      console.error = origLog;
      await srv.close();
    }
  });

  it("compensates createSession() admission failure by removing only the newly created session", async () => {
    const user = await User.create({
      name: "Create Comp",
      email: "createcomp@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const existing = await createSession(user._id);
    const origFind = Session.find.bind(Session);
    const boom = new Error("enforceActiveSessionLimit boom");
    let failedOnce = false;

    Session.find = (...args) => {
      if (!failedOnce) {
        failedOnce = true;
        throw boom;
      }
      return origFind(...args);
    };

    try {
      await assert.rejects(
        () => createSession(user._id),
        (err) => err === boom
      );
    } finally {
      Session.find = origFind;
    }

    const remaining = await Session.find({ userId: user._id }).lean();
    assert.equal(remaining.length, 1);
    assert.equal(String(remaining[0]._id), String(existing.sessionId));
    assert.equal(remaining[0].revokedAt, null);
  });

  it("compensates rotateSession() admission failure by deleting the child and restoring the parent", async () => {
    const user = await User.create({
      name: "Rotate Comp",
      email: "rotatecomp@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent = await createSession(user._id);
    const unrelated = await createSession(user._id);
    const origFind = Session.find.bind(Session);
    const boom = new Error("rotation enforce limit boom");
    let failedOnce = false;

    Session.find = (...args) => {
      if (!failedOnce) {
        failedOnce = true;
        throw boom;
      }
      return origFind(...args);
    };

    try {
      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err === boom
      );
    } finally {
      Session.find = origFind;
    }

    // Only original parent and unrelated session should exist; child was removed
    const allDocs = await Session.find({ userId: user._id }).lean();
    assert.equal(allDocs.length, 2);

    const parentDoc = await Session.findById(parent.sessionId).lean();
    assert.equal(parentDoc.revokedAt, null);
    assert.equal(parentDoc.revocationReason, null);
    assert.equal(parentDoc.replacedByHash, null);

    // Parent must still be usable for a subsequent rotation; unrelated stays active
    assert.equal((await rotateSession(parent.token)).status, "rotated");
    assert.equal((await Session.findById(unrelated.sessionId).lean()).revokedAt, null);
  });

  it("refuses rotateSession() compensation when the child changed before compensation ran", async () => {
    const user = await User.create({
      name: "Rotate Comp Refuse",
      email: "rotatecomprefuse@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent = await createSession(user._id);
    const origFind = Session.find.bind(Session);
    const origLog = console.error;
    console.error = () => {};
    const boom = new Error("enforce limit failed after child logout");
    let failedOnce = false;

    Session.find = (filter, ...rest) => {
      if (!failedOnce && filter && filter.userId && filter.revokedAt === null) {
        failedOnce = true;
        return {
          sort() {
            return {
              select() {
                return {
                  lean: async () => {
                    // Simulate child revoked with "logout" before compensation runs
                    await Session.updateMany(
                      { userId: user._id, revokedAt: null },
                      { $set: { revokedAt: new Date(), revocationReason: "logout" } }
                    );
                    throw boom;
                  },
                };
              },
            };
          },
        };
      }
      return origFind(filter, ...rest);
    };

    try {
      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err === boom
      );
    } finally {
      Session.find = origFind;
      console.error = origLog;
    }

    // Both parent ("rotated") and child ("logout") must remain intact
    const docs = await Session.find({ userId: user._id }).lean();
    assert.equal(docs.length, 2);
    const parentDoc = docs.find((d) => String(d._id) === String(parent.sessionId));
    const childDoc = docs.find((d) => String(d._id) !== String(parent.sessionId));
    assert.equal(parentDoc.revocationReason, "rotated");
    assert.equal(childDoc.revocationReason, "logout");
  });

  it("refuses compensation on createSession() and rotateSession() after lock ownership loss", async () => {
    const user = await User.create({
      name: "Lost Lock Comp",
      email: "lostlockcomp@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const origFindOneLock = SessionLock.collection.findOne.bind(SessionLock.collection);
    const origDeleteOne = Session.deleteOne.bind(Session);
    const origUpdateOne = Session.updateOne.bind(Session);
    let deleteCalls = 0;
    let updateCalls = 0;
    let loseAfterCalls = 2;
    let calls = 0;

    Session.deleteOne = (...args) => {
      deleteCalls += 1;
      return origDeleteOne(...args);
    };
    Session.updateOne = (...args) => {
      updateCalls += 1;
      return origUpdateOne(...args);
    };

    // createSession(): assertLockOwned succeeds before user check (1) and create (2),
    // then fails inside enforceActiveSessionLimit (3)
    SessionLock.collection.findOne = async (...args) => {
      calls += 1;
      if (calls > loseAfterCalls) {
        return null;
      }
      return origFindOneLock(...args);
    };

    try {
      await assert.rejects(
        () => createSession(user._id),
        (err) => err.code === "SESSION_LOCK_LOST"
      );
      assert.equal(deleteCalls, 0, "createSession must not delete when lock was lost");

      // Prepare an active parent for rotateSession() test with real lock checks
      // (clear simulated test lock since the previous lost-lock worker refused to release it)
      SessionLock.collection.findOne = origFindOneLock;
      await Promise.all([
        Session.deleteMany({ userId: user._id }),
        SessionLock.deleteMany({ _id: user._id }),
      ]);
      const parent = await createSession(user._id);

      // rotateSession() checks lock before: current read (1), claim (2), create (3),
      // then loses ownership before enforceActiveSessionLimit (4)
      calls = 0;
      loseAfterCalls = 3;
      SessionLock.collection.findOne = async (...args) => {
        calls += 1;
        if (calls > loseAfterCalls) {
          return null;
        }
        return origFindOneLock(...args);
      };

      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err.code === "SESSION_LOCK_LOST"
      );
      assert.equal(deleteCalls, 0, "rotateSession must not delete child when lock was lost");
      assert.equal(updateCalls, 0, "rotateSession must not restore parent when lock was lost");
    } finally {
      SessionLock.collection.findOne = origFindOneLock;
      Session.deleteOne = origDeleteOne;
      Session.updateOne = origUpdateOne;
    }
  });

  it("refuses lease renewal after local expiry without sending a DB renewal write", async () => {
    const user = await User.create({
      name: "Expired Renew",
      email: "expiredrenew@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const lock = await acquireUserSessionLock(user._id, { leaseTtlMs: 40 });
    await new Promise((r) => setTimeout(r, 70));

    const origFindOneAndUpdate = SessionLock.collection.findOneAndUpdate.bind(
      SessionLock.collection
    );
    let dbWriteAttempted = false;
    SessionLock.collection.findOneAndUpdate = async (...args) => {
      dbWriteAttempted = true;
      return origFindOneAndUpdate(...args);
    };

    try {
      const ok = await renewUserSessionLock(lock);
      assert.equal(ok, false);
      assert.equal(lock.lost, true);
      assert.equal(lock.lossError.code, "SESSION_LOCK_LOST");
      assert.equal(dbWriteAttempted, false);
    } finally {
      SessionLock.collection.findOneAndUpdate = origFindOneAndUpdate;
      await releaseUserSessionLock(lock);
    }
  });

  it("throws SESSION_LOCK_LOST if an operation completes after lease expiry", async () => {
    const user = await User.create({
      name: "Expired Complete",
      email: "expiredcomplete@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    let capturedLock;
    await assert.rejects(
      () =>
        withUserSessionLock(
          user._id,
          async (lock) => {
            capturedLock = lock;
            // Simulate a stall past expiry without calling assertLockOwned()
            lock.expiresAtMs = Date.now() - 1;
            return "should-not-succeed";
          },
          { leaseTtlMs: 5000, renewIntervalMs: 5000 }
        ),
      (err) => err.statusCode === 503 && err.code === "SESSION_LOCK_LOST"
    );

    assert.equal(capturedLock.lost, true);
  });

  it("Test A: compensates when Session.create commits the child before throwing an acknowledgement error", async () => {
    const user = await User.create({
      name: "Ambiguous Insert A",
      email: "ambiguous-a@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent = await createSession(user._id);
    const unrelated = await createSession(user._id);
    const origCreate = Session.create.bind(Session);
    const origLog = console.error;
    console.error = () => {};
    const ackError = new Error("simulated network acknowledgement error");
    let insertedChildId;

    Session.create = async (...args) => {
      const created = await origCreate(...args);
      insertedChildId = created._id;
      throw ackError;
    };

    try {
      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err === ackError
      );
    } finally {
      Session.create = origCreate;
      console.error = origLog;
    }

    assert.ok(insertedChildId, "Child must have been inserted before throwing");

    // Child must be deleted and parent restored (never both active!)
    const childAfter = await Session.findById(insertedChildId).lean();
    assert.equal(childAfter, null);

    const parentAfter = await Session.findById(parent.sessionId).lean();
    assert.equal(parentAfter.revokedAt, null);
    assert.equal(parentAfter.revocationReason, null);
    assert.equal(parentAfter.replacedByHash, null);

    // Unrelated session untouched
    const unrelatedAfter = await Session.findById(unrelated.sessionId).lean();
    assert.equal(unrelatedAfter.revokedAt, null);

    // Restored parent remains usable for a subsequent rotation
    assert.equal((await rotateSession(parent.token)).status, "rotated");
  });

  it("Test B: fails closed without restoring parent or deleting child when recovery lookup fails", async () => {
    const user = await User.create({
      name: "Ambiguous Insert B",
      email: "ambiguous-b@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent = await createSession(user._id);
    const origCreate = Session.create.bind(Session);
    const origFindOne = Session.findOne.bind(Session);
    const origDeleteOne = Session.deleteOne.bind(Session);
    const origUpdateOne = Session.updateOne.bind(Session);
    const origLog = console.error;
    console.error = () => {};

    const insertErr = new Error("simulated ambiguous insert error");
    const lookupErr = new Error("simulated child lookup timeout");
    let insertedChildId;
    let inRecovery = false;
    let deleteAttempted = false;
    let restoreAttempted = false;

    Session.findOne = (filter, ...rest) => {
      // Fail ONLY the post-insert recovery lookup inside the catch path
      if (inRecovery) {
        return {
          lean: async () => {
            throw lookupErr;
          },
        };
      }
      return origFindOne(filter, ...rest);
    };

    Session.create = async (...args) => {
      const created = await origCreate(...args);
      insertedChildId = created._id;
      inRecovery = true;
      throw insertErr;
    };

    Session.deleteOne = (...args) => {
      deleteAttempted = true;
      return origDeleteOne(...args);
    };

    Session.updateOne = (...args) => {
      restoreAttempted = true;
      return origUpdateOne(...args);
    };

    try {
      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err === insertErr
      );
    } finally {
      Session.create = origCreate;
      Session.findOne = origFindOne;
      Session.deleteOne = origDeleteOne;
      Session.updateOne = origUpdateOne;
      console.error = origLog;
    }

    assert.equal(deleteAttempted, false);
    assert.equal(restoreAttempted, false);

    // Parent must remain rotated and child untouched
    const parentAfter = await Session.findById(parent.sessionId).lean();
    assert.equal(parentAfter.revocationReason, "rotated");
    assert.ok(parentAfter.revokedAt instanceof Date);
    assert.ok(await Session.findById(insertedChildId).lean());
  });

  it("Test C: refuses compensation when ambiguously inserted child was changed or revoked", async () => {
    const user = await User.create({
      name: "Ambiguous Insert C",
      email: "ambiguous-c@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent1 = await createSession(user._id);
    const parent2 = await createSession(user._id);
    const origCreate = Session.create.bind(Session);
    const origLog = console.error;
    console.error = () => {};

    try {
      // Sub-case 1: Child was revoked with "logout" before throwing
      const err1 = new Error("ack error after child logout");
      let child1Id;
      Session.create = async (...args) => {
        const created = await origCreate(...args);
        child1Id = created._id;
        await Session.updateOne(
          { _id: created._id },
          { $set: { revokedAt: new Date(), revocationReason: "logout" } }
        );
        throw err1;
      };

      await assert.rejects(
        () => rotateSession(parent1.token),
        (err) => err === err1
      );

      const child1After = await Session.findById(child1Id).lean();
      assert.ok(child1After, "Revoked child must not be deleted");
      assert.equal(child1After.revocationReason, "logout");
      const parent1After = await Session.findById(parent1.sessionId).lean();
      assert.equal(parent1After.revocationReason, "rotated");
      assert.ok(parent1After.revokedAt instanceof Date);

      // Sub-case 2: Child familyId was mutated (same unique tokenHash!) before throwing
      const err2 = new Error("ack error after child family mismatch");
      let child2Id;
      Session.create = async (...args) => {
        const created = await origCreate(...args);
        child2Id = created._id;
        await Session.updateOne(
          { _id: created._id },
          { $set: { familyId: "different-family-id" } }
        );
        throw err2;
      };

      await assert.rejects(
        () => rotateSession(parent2.token),
        (err) => err === err2
      );

      const child2After = await Session.findById(child2Id).lean();
      assert.ok(child2After, "Mismatched child must not be deleted");
      assert.equal(child2After.familyId, "different-family-id");
      const parent2After = await Session.findById(parent2.sessionId).lean();
      assert.equal(parent2After.revocationReason, "rotated");
      assert.ok(parent2After.revokedAt instanceof Date);
    } finally {
      Session.create = origCreate;
      console.error = origLog;
    }
  });

  it("refuses restoring parent in Case A recovery when parent familyId changed", async () => {
    const user = await User.create({
      name: "Family Changed Parent",
      email: "familychanged@example.com",
      passwordHash: "non-empty-placeholder-hash",
    });

    const parent = await createSession(user._id);
    const origCreate = Session.create.bind(Session);
    const insertErr = new Error("simulated create failure before insert");

    Session.create = async () => {
      // Simulate parent familyId changing before restoreParentIfUnchanged runs
      await Session.updateOne(
        { _id: parent.sessionId },
        { $set: { familyId: "mutated-family-id" } }
      );
      throw insertErr;
    };

    try {
      await assert.rejects(
        () => rotateSession(parent.token),
        (err) => err === insertErr
      );
    } finally {
      Session.create = origCreate;
    }

    const parentAfter = await Session.findById(parent.sessionId).lean();
    assert.equal(parentAfter.familyId, "mutated-family-id");
    assert.equal(parentAfter.revocationReason, "rotated");
    assert.ok(parentAfter.revokedAt instanceof Date);
    assert.ok(parentAfter.replacedByHash);
  });
});
