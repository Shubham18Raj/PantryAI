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
process.env.TRUST_PROXY = "0";

const mongoose = require("mongoose");
const config = require("../../src/config/env");
const { connectDB } = require("../../src/config/db");
const User = require("../../src/models/User");
const Session = require("../../src/models/Session");
const SessionLock = require("../../src/models/SessionLock");
const { REFRESH_TOKEN_COOKIE_NAME } = require("../../src/utils/refreshToken");
const {
  cleanupDeletingAccount,
  runDeletingAccountRecoverySweep,
} = require("../../src/services/accountCleanupService");

function loadFreshApp({ trustProxy } = {}) {
  const prevTrustProxy = process.env.TRUST_PROXY;
  if (trustProxy !== undefined) {
    process.env.TRUST_PROXY = String(trustProxy);
  }

  const toClear = [
    "../../src/config/env",
    "../../src/middleware/rateLimiters",
    "../../src/routes/authRoutes",
    "../../src/app",
  ];
  for (const rel of toClear) {
    delete require.cache[require.resolve(rel)];
  }
  const freshApp = require("../../src/app");

  if (trustProxy !== undefined) {
    process.env.TRUST_PROXY = prevTrustProxy;
  }
  return freshApp;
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

async function request(baseUrl, pathname, { method = "GET", body, cookie, token, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (body !== undefined) {
    reqHeaders["content-type"] = "application/json";
  }
  if (cookie) {
    reqHeaders.cookie = `${REFRESH_TOKEN_COOKIE_NAME}=${cookie}`;
  }
  if (token) {
    reqHeaders.authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await response.json();
  return {
    status: response.status,
    headers: response.headers,
    body: data,
    refreshCookie: extractRefreshCookie(response),
  };
}

describe("User Profile & Account Management Integration Tests (pantryai_test)", () => {
  before(async () => {
    assert.ok(config.isTest, "Integration tests must run with NODE_ENV=test");
    assert.match(
      config.mongodbTestUri,
      /\/pantryai_test(\?|$)/,
      "Refusing to run integration tests against a non-test database"
    );
    await connectDB();
    await Promise.all([
      User.syncIndexes(),
      Session.syncIndexes(),
      SessionLock.syncIndexes(),
    ]);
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

  it("updates profile fields partially without wiping allergies and rejects privileged keys", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Alice",
          email: "alice-profile@example.com",
          password: "StrongPassword123!",
        },
      });
      const { accessToken } = reg.body.data;

      // Seed full preferences
      const p1 = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "PUT",
        token: accessToken,
        body: {
          name: "Alice Chef",
          preferences: {
            diet: ["VEGETARIAN"],
            cuisines: ["Indian", "italian"],
            allergies: ["Peanuts", "SHELLFISH"],
            excludedIngredients: ["Cilantro"],
          },
        },
      });
      assert.equal(p1.status, 200);
      assert.equal(p1.body.data.user.name, "Alice Chef");
      assert.deepEqual(p1.body.data.user.preferences, {
        diet: ["vegetarian"],
        cuisines: ["indian", "italian"],
        allergies: ["peanuts", "shellfish"],
        excludedIngredients: ["cilantro"],
      });
      assert.equal("passwordHash" in p1.body.data.user, false);
      assert.equal("tokenVersion" in p1.body.data.user, false);
      assert.equal("accountStatus" in p1.body.data.user, false);

      // Update only cuisines -> allergies and other fields MUST be preserved
      const p2 = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "PUT",
        token: accessToken,
        body: {
          preferences: { cuisines: ["Japanese"] },
        },
      });
      assert.equal(p2.status, 200);
      assert.equal(p2.body.data.user.name, "Alice Chef");
      assert.deepEqual(p2.body.data.user.preferences.cuisines, ["japanese"]);
      assert.deepEqual(p2.body.data.user.preferences.allergies, ["peanuts", "shellfish"]);
      assert.deepEqual(p2.body.data.user.preferences.diet, ["vegetarian"]);
      assert.deepEqual(p2.body.data.user.preferences.excludedIngredients, ["cilantro"]);

      // Explicit empty array clears allergies
      const p3 = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "PUT",
        token: accessToken,
        body: { preferences: { allergies: [] } },
      });
      assert.equal(p3.status, 200);
      assert.deepEqual(p3.body.data.user.preferences.allergies, []);

      // Reject empty body and mass-assignment attempts
      for (const badBody of [
        {},
        { preferences: {} },
        { name: "Hacker", role: "admin" },
        { email: "other@example.com" },
        { accountStatus: "deleting" },
        { tokenVersion: 99 },
      ]) {
        const res = await request(srv.baseUrl, "/api/v1/auth/me", {
          method: "PUT",
          token: accessToken,
          body: badBody,
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, "VALIDATION_ERROR");
      }

      // Reject unauthenticated and deleting account
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/me", { method: "PUT", body: { name: "X" } })).status,
        401
      );

      await User.updateOne(
        { _id: reg.body.data.user.id },
        { $set: { accountStatus: "deleting", deletionStartedAt: new Date() } }
      );
      assert.equal(
        (
          await request(srv.baseUrl, "/api/v1/auth/me", {
            method: "PUT",
            token: accessToken,
            body: { name: "Should Fail" },
          })
        ).status,
        401
      );
    } finally {
      await srv.close();
    }
  });

  it("changes password, revokes all sessions with password_changed, increments tokenVersion, and immediately invalidates old access JWTs", async () => {
    const srv = await startServer(loadFreshApp());
    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Bob",
          email: "bob-pw@example.com",
          password: "OldStrongPassword123!",
        },
      });
      const login2 = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "bob-pw@example.com",
          password: "OldStrongPassword123!",
        },
      });

      const oldJwt1 = reg.body.data.accessToken;
      const oldJwt2 = login2.body.data.accessToken;
      const oldCookie1 = reg.refreshCookie.value;
      const oldCookie2 = login2.refreshCookie.value;

      // Wrong current password -> 401 INVALID_CURRENT_PASSWORD
      const wrong = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: oldJwt1,
        body: {
          currentPassword: "WrongPassword123!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(wrong.status, 401);
      assert.equal(wrong.body.code, "INVALID_CURRENT_PASSWORD");

      // Same password -> 400 VALIDATION_ERROR
      const same = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: oldJwt1,
        body: {
          currentPassword: "OldStrongPassword123!",
          newPassword: "OldStrongPassword123!",
        },
      });
      assert.equal(same.status, 400);
      assert.equal(same.body.code, "VALIDATION_ERROR");

      // Valid password change
      const ok = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: oldJwt1,
        cookie: oldCookie1,
        body: {
          currentPassword: "OldStrongPassword123!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.success, true);
      assert.equal(isClearedCookie(ok.refreshCookie), true);

      // Both old access JWTs are IMMEDIATELY invalid due to tokenVersion increment
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/me", { token: oldJwt1 })).status,
        401
      );
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/me", {
          method: "PUT",
          token: oldJwt2,
          body: { name: "Blocked" },
        })).status,
        401
      );

      // All sessions revoked with reason "password_changed"
      const sessions = await Session.find({ userId: reg.body.data.user.id }).lean();
      assert.equal(sessions.length, 2);
      assert.ok(sessions.every((s) => s.revocationReason === "password_changed" && s.revokedAt instanceof Date));

      // Old refresh cookie cannot refresh
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/refresh", {
          method: "POST",
          cookie: oldCookie2,
        })).status,
        401
      );

      // Old password fails login; new password succeeds with incremented tokenVersion
      const oldLogin = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "bob-pw@example.com",
          password: "OldStrongPassword123!",
        },
      });
      assert.equal(oldLogin.status, 401);
      assert.equal(oldLogin.body.code, "INVALID_CREDENTIALS");

      const newLogin = await request(srv.baseUrl, "/api/v1/auth/login", {
        method: "POST",
        body: {
          email: "bob-pw@example.com",
          password: "NewStrongPassword123!",
        },
      });
      assert.equal(newLogin.status, 200);

      const userAfter = await User.findById(reg.body.data.user.id).lean();
      assert.equal(userAfter.tokenVersion, 1);

      // New access JWT works
      const meAfter = await request(srv.baseUrl, "/api/v1/auth/me", {
        token: newLogin.body.data.accessToken,
      });
      assert.equal(meAfter.status, 200);
    } finally {
      await srv.close();
    }
  });

  it("keeps sessions revoked and clears cookie if User.updateOne fails after revocation during password change", async () => {
    const srv = await startServer(loadFreshApp());
    const origUpdateOne = User.updateOne.bind(User);
    const origLog = console.error;
    console.error = () => {};

    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Partial PW",
          email: "partial-pw@example.com",
          password: "OldStrongPassword123!",
        },
      });
      const userId = reg.body.data.user.id;

      User.updateOne = async () => {
        throw new Error("simulated password update failure");
      };

      const res = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: reg.body.data.accessToken,
        cookie: reg.refreshCookie.value,
        body: {
          currentPassword: "OldStrongPassword123!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(res.status, 500);
      assert.equal(isClearedCookie(res.refreshCookie), true);

      const activeSessions = await Session.countDocuments({ userId, revokedAt: null });
      assert.equal(activeSessions, 0, "Revoked sessions must not be restored");
    } finally {
      User.updateOne = origUpdateOne;
      console.error = origLog;
      await srv.close();
    }
  });

  it("prevents old-password login from creating a session when password changes concurrently", async () => {
    const srv = await startServer(loadFreshApp());
    const { createSession } = require("../../src/services/refreshTokenService");
    const origFindOneUser = User.findOne.bind(User);

    try {
      const reg = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Race PW",
          email: "race-pw@example.com",
          password: "OldStrongPassword123!",
        },
      });
      const userId = reg.body.data.user.id;
      const oldUserDoc = await User.findById(userId)
        .select("tokenVersion +passwordHash")
        .lean();

      // Simulate concurrent password change finishing right before old login creates its session
      const changeRes = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: reg.body.data.accessToken,
        body: {
          currentPassword: "OldStrongPassword123!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(changeRes.status, 200);

      // Stale login attempt carrying pre-change passwordHash and tokenVersion must fail closed
      await assert.rejects(
        () =>
          createSession(userId, undefined, {
            expectedPasswordHash: oldUserDoc.passwordHash,
            expectedTokenVersion: oldUserDoc.tokenVersion,
          }),
        (err) => err.statusCode === 401 && err.code === "INVALID_CREDENTIALS"
      );

      assert.equal(
        await Session.countDocuments({ userId, revokedAt: null }),
        0
      );
    } finally {
      User.findOne = origFindOneUser;
      await srv.close();
    }
  });

  it("enforces separate per-user (multi-IP) and per-IP password-confirmation rate limiters after auth", async () => {
    const srv = await startServer(loadFreshApp({ trustProxy: 1 }));
    try {
      // Unauthenticated request returns 401 without consuming limiter
      const unauth = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        headers: { "x-forwarded-for": "203.0.113.10" },
        body: {
          currentPassword: "x",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(unauth.status, 401);

      const u1 = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.1" },
        body: {
          name: "User One",
          email: "u1-limit@example.com",
          password: "StrongPassword123!",
        },
      });
      const u2 = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.2" },
        body: {
          name: "User Two",
          email: "u2-limit@example.com",
          password: "StrongPassword123!",
        },
      });
      const u3 = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.3" },
        body: {
          name: "User Three",
          email: "u3-limit@example.com",
          password: "StrongPassword123!",
        },
      });

      // 10 attempts for User 1 from 10 DIFFERENT IPs -> 11th must hit per-user 429
      for (let i = 0; i < 10; i += 1) {
        const res = await request(srv.baseUrl, "/api/v1/auth/password", {
          method: "PATCH",
          token: u1.body.data.accessToken,
          headers: { "x-forwarded-for": `203.0.113.${20 + i}` },
          body: {
            currentPassword: "WrongPassword!",
            newPassword: "NewStrongPassword123!",
          },
        });
        assert.equal(res.status, 401);
      }

      const u1Limited = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: u1.body.data.accessToken,
        headers: { "x-forwarded-for": "203.0.113.99" },
        body: {
          currentPassword: "WrongPassword!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(u1Limited.status, 429);
      assert.equal(u1Limited.body.code, "RATE_LIMIT_EXCEEDED");

      // User 2 on the SAME IP (203.0.113.99) is NOT blocked by User 1's per-user limit
      const u2Ok = await request(srv.baseUrl, "/api/v1/auth/password", {
        method: "PATCH",
        token: u2.body.data.accessToken,
        headers: { "x-forwarded-for": "203.0.113.99" },
        body: {
          currentPassword: "WrongPassword!",
          newPassword: "NewStrongPassword123!",
        },
      });
      assert.equal(u2Ok.status, 401);

      // Exhaust per-IP limit (20 total on 192.0.2.50 across User 2 & User 3 & User 1):
      // Send 9 for User 2 + 10 for User 3 + 1 for User 1? (User 1 is user-limited, so register User 4!)
      const u4 = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.4" },
        body: {
          name: "User Four",
          email: "u4-limit@example.com",
          password: "StrongPassword123!",
        },
      });

      const sharedIp = "192.0.2.50";
      // 9 attempts for u2 + 10 for u3 + 1 for u4 = 20 total on sharedIp
      for (let i = 0; i < 9; i += 1) {
        assert.equal(
          (
            await request(srv.baseUrl, "/api/v1/auth/me", {
              method: "DELETE",
              token: u2.body.data.accessToken,
              headers: { "x-forwarded-for": sharedIp },
              body: { password: "WrongPassword!" },
            })
          ).status,
          401
        );
      }
      for (let i = 0; i < 10; i += 1) {
        assert.equal(
          (
            await request(srv.baseUrl, "/api/v1/auth/me", {
              method: "DELETE",
              token: u3.body.data.accessToken,
              headers: { "x-forwarded-for": sharedIp },
              body: { password: "WrongPassword!" },
            })
          ).status,
          401
        );
      }
      assert.equal(
        (
          await request(srv.baseUrl, "/api/v1/auth/me", {
            method: "DELETE",
            token: u4.body.data.accessToken,
            headers: { "x-forwarded-for": sharedIp },
            body: { password: "WrongPassword!" },
          })
        ).status,
        401
      );
      // 21st request on sharedIp hits per-IP limit (429) even with a fresh user!
      const ipLimited = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "DELETE",
        token: u4.body.data.accessToken,
        headers: { "x-forwarded-for": sharedIp },
        body: { password: "WrongPassword!" },
      });
      assert.equal(ipLimited.status, 429);
      assert.equal(ipLimited.body.code, "RATE_LIMIT_EXCEEDED");
    } finally {
      await srv.close();
    }
  });

  it("deletes account, preserves other users, handles wrong password and interrupted cleanup retry", async () => {
    const srv = await startServer(loadFreshApp());
    const origDeleteMany = Session.deleteMany.bind(Session);
    const origLog = console.error;
    console.error = () => {};

    try {
      const victim = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Victim",
          email: "victim@example.com",
          password: "StrongPassword123!",
        },
      });
      const bystander = await request(srv.baseUrl, "/api/v1/auth/register", {
        method: "POST",
        body: {
          name: "Bystander",
          email: "bystander@example.com",
          password: "StrongPassword123!",
        },
      });

      // Wrong password -> 401 INVALID_CREDENTIALS, cookie not cleared
      const badPw = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "DELETE",
        token: victim.body.data.accessToken,
        cookie: victim.refreshCookie.value,
        body: { password: "WrongPassword!" },
      });
      assert.equal(badPw.status, 401);
      assert.equal(badPw.body.code, "INVALID_CREDENTIALS");
      assert.equal(badPw.refreshCookie, null);

      // Interrupted cleanup leaves account locked in "deleting", clears cookie, and retry completes
      Session.deleteMany = async () => {
        throw new Error("simulated cleanup outage");
      };

      const interrupted = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "DELETE",
        token: victim.body.data.accessToken,
        cookie: victim.refreshCookie.value,
        body: { password: "StrongPassword123!" },
      });
      assert.equal(interrupted.status, 500);
      assert.equal(isClearedCookie(interrupted.refreshCookie), true);

      const lockedUser = await User.findById(victim.body.data.user.id).lean();
      assert.equal(lockedUser.accountStatus, "deleting");
      assert.ok(lockedUser.deletionStartedAt instanceof Date);

      // Old JWT is immediately rejected while account is locked in "deleting"
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/me", {
          token: victim.body.data.accessToken,
        })).status,
        401
      );

      // Restore DB and retry cleanup idempotently (including concurrent cleanup calls)
      Session.deleteMany = origDeleteMany;
      const cleanupResults = await Promise.all([
        cleanupDeletingAccount(victim.body.data.user.id),
        cleanupDeletingAccount(victim.body.data.user.id),
      ]);
      const statuses = cleanupResults.map((r) => r.status).sort();
      assert.deepEqual(statuses, ["already_deleted", "deleted"]);

      assert.equal(await User.findById(victim.body.data.user.id).lean(), null);
      assert.equal(await Session.countDocuments({ userId: victim.body.data.user.id }), 0);

      // Bystander is completely untouched
      assert.equal(
        (await request(srv.baseUrl, "/api/v1/auth/me", {
          token: bystander.body.data.accessToken,
        })).status,
        200
      );
      assert.equal(await Session.countDocuments({ userId: bystander.body.data.user.id }), 1);

      // Refuses to clean up an active account
      const refuse = await cleanupDeletingAccount(bystander.body.data.user.id);
      assert.equal(refuse.status, "refused_not_deleting");
      assert.ok(await User.findById(bystander.body.data.user.id).lean());

      // Confirm no unauthenticated cleanup HTTP endpoint exists
      const noCleanup = await request(srv.baseUrl, "/api/v1/auth/cleanup", {
        method: "POST",
        body: { userId: bystander.body.data.user.id },
      });
      assert.equal(noCleanup.status, 404);
      assert.equal(noCleanup.body.code, "ROUTE_NOT_FOUND");

      // Normal end-to-end DELETE /me for bystander
      const delOk = await request(srv.baseUrl, "/api/v1/auth/me", {
        method: "DELETE",
        token: bystander.body.data.accessToken,
        cookie: bystander.refreshCookie.value,
        body: { password: "StrongPassword123!" },
      });
      assert.equal(delOk.status, 200);
      assert.deepEqual(delOk.body.data, { deleted: true });
      assert.equal(isClearedCookie(delOk.refreshCookie), true);
      assert.equal(await User.findById(bystander.body.data.user.id).lean(), null);
    } finally {
      Session.deleteMany = origDeleteMany;
      console.error = origLog;
      await srv.close();
    }
  });

  it("prevents overlapping recovery sweeps and isolates per-account failures", async () => {
    const staleUser1 = await User.create({
      name: "Stale 1",
      email: "stale1@example.com",
      passwordHash: "hash",
      accountStatus: "deleting",
      deletionStartedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const recentUser = await User.create({
      name: "Recent",
      email: "recent@example.com",
      passwordHash: "hash",
      accountStatus: "deleting",
      deletionStartedAt: new Date(),
    });
    const activeUser = await User.create({
      name: "Active",
      email: "active@example.com",
      passwordHash: "hash",
      accountStatus: "active",
    });

    const origDeleteMany = Session.deleteMany.bind(Session);
    let releaseFirst;
    const gate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    let firstEntered;
    const enteredPromise = new Promise((resolve) => {
      firstEntered = resolve;
    });

    Session.deleteMany = async (...args) => {
      firstEntered();
      await gate;
      return origDeleteMany(...args);
    };

    try {
      const sweep1 = runDeletingAccountRecoverySweep({ olderThanMs: 60_000 });
      await enteredPromise;

      // Second overlapping call MUST skip immediately
      const sweep2 = await runDeletingAccountRecoverySweep({ olderThanMs: 60_000 });
      assert.equal(sweep2.skipped, true);
      assert.equal(sweep2.reason, "sweep_in_progress");

      releaseFirst();
      const summary = await sweep1;
      assert.equal(summary.skipped, false);
      assert.equal(summary.processed, 1);
      assert.equal(summary.deleted, 1);
    } finally {
      Session.deleteMany = origDeleteMany;
    }

    assert.equal(await User.findById(staleUser1._id).lean(), null);
    assert.ok(await User.findById(recentUser._id).lean());
    assert.ok(await User.findById(activeUser._id).lean());
  });

  it("isolates per-account recovery failures, aborts cleanup on lost lock, and blocks stale password deletion", async () => {
    const {
      deleteAccountAndData,
    } = require("../../src/services/accountCleanupService");

    // 1. Recovery sweep isolates a failing account and still cleans the next one
    const failUser = await User.create({
      name: "Fail Sweep",
      email: "failsweep@example.com",
      passwordHash: "hash",
      accountStatus: "deleting",
      deletionStartedAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const okUser = await User.create({
      name: "Ok Sweep",
      email: "oksweep@example.com",
      passwordHash: "hash",
      accountStatus: "deleting",
      deletionStartedAt: new Date(Date.now() - 9 * 60 * 1000),
    });

    const origDeleteMany = Session.deleteMany.bind(Session);
    const origLog = console.error;
    console.error = () => {};
    Session.deleteMany = async (filter, ...rest) => {
      if (filter && String(filter.userId) === String(failUser._id)) {
        throw new Error("per-account failure");
      }
      return origDeleteMany(filter, ...rest);
    };

    try {
      const summary = await runDeletingAccountRecoverySweep({ olderThanMs: 60_000 });
      assert.equal(summary.processed, 2);
      assert.equal(summary.deleted, 1);
      assert.equal(summary.failed, 1);
    } finally {
      Session.deleteMany = origDeleteMany;
      console.error = origLog;
    }
    assert.ok(await User.findById(failUser._id).lean());
    assert.equal(await User.findById(okUser._id).lean(), null);

    // 2. cleanupDeletingAccount aborts before destructive delete when lock is lost
    const origFindOneLock = SessionLock.collection.findOne.bind(SessionLock.collection);
    let deleteAttempted = false;
    Session.deleteMany = async (...args) => {
      deleteAttempted = true;
      return origDeleteMany(...args);
    };
    SessionLock.collection.findOne = async () => null;

    try {
      await assert.rejects(
        () => cleanupDeletingAccount(failUser._id),
        (err) => err.code === "SESSION_LOCK_LOST"
      );
      assert.equal(deleteAttempted, false);
    } finally {
      SessionLock.collection.findOne = origFindOneLock;
      Session.deleteMany = origDeleteMany;
    }
    assert.ok(await User.findById(failUser._id).lean());

    // 3. deleteAccountAndData rejects when passwordHash changed concurrently
    const active = await User.create({
      name: "Stale Delete",
      email: "staledel@example.com",
      passwordHash: "new-password-hash",
      accountStatus: "active",
    });
    const staleOutcome = await deleteAccountAndData(active._id, "old-password-hash");
    assert.equal(staleOutcome.status, "invalid_credentials");
    assert.equal((await User.findById(active._id).lean()).accountStatus, "active");
  });
});
