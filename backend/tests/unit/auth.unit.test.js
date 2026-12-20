const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const crypto = require("node:crypto");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET =
  process.env.JWT_SECRET || crypto.randomBytes(48).toString("base64url");
process.env.JWT_ISSUER = "pantryai-api";
process.env.JWT_AUDIENCE = "pantryai-client";
process.env.FRONTEND_URL = "http://localhost:5173";
process.env.COOKIE_SECURE = "false";

const mongoose = require("mongoose");
const jwtLib = require("jsonwebtoken");

const {
  REFRESH_TOKEN_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  MAX_ACTIVE_SESSIONS,
  generateRefreshToken,
  generateSessionFamilyId,
  isValidRefreshTokenFormat,
  hashRefreshToken,
  getRefreshCookieBaseOptions,
  clearRefreshTokenCookie,
  parseCookieHeader,
  extractRefreshTokenState,
  extractRefreshTokenFromRequest,
} = require("../../src/utils/refreshToken");
const Session = require("../../src/models/Session");
const User = require("../../src/models/User");
const { hashPassword, verifyPassword } = require("../../src/utils/password");
const { generateAccessToken, verifyAccessToken } = require("../../src/utils/jwt");
const {
  registerSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  deleteAccountSchema,
} = require("../../src/validators/authValidators");
const { verifyCsrfOrigin, extractRequestOrigin } = require("../../src/middleware/csrfProtection");
const { authorizeRoles } = require("../../src/middleware/authorizeRoles");
const {
  createRateLimiter,
  authPasswordUserLimiter,
} = require("../../src/middleware/rateLimiters");
const errorHandler = require("../../src/middleware/errorHandler");
const notFound = require("../../src/middleware/notFound");

describe("refreshToken utils & cookies", () => {
  it("generates unique 256-bit base64url tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateRefreshToken();
    const t2 = generateRefreshToken();

    assert.notEqual(t1, t2);
    assert.equal(isValidRefreshTokenFormat(t1), true);
    assert.equal(isValidRefreshTokenFormat(t2), true);

    const h1 = hashRefreshToken(t1);
    const h1Again = hashRefreshToken(t1);
    const h2 = hashRefreshToken(t2);

    assert.match(h1, /^[a-f0-9]{64}$/);
    assert.equal(h1, h1Again);
    assert.notEqual(h1, h2);
    assert.notEqual(h1, t1);
  });

  it("rejects malformed refresh tokens when hashing", () => {
    for (const invalid of ["", "short", "has spaces".padEnd(43, "a"), null, undefined, 123]) {
      assert.equal(isValidRefreshTokenFormat(invalid), false);
      assert.throws(() => hashRefreshToken(invalid), TypeError);
    }
  });

  it("generates valid UUID session family IDs and enforces 7d TTL / max 5 sessions", () => {
    const f1 = generateSessionFamilyId();
    const f2 = generateSessionFamilyId();
    assert.match(f1, /^[0-9a-f-]{36}$/i);
    assert.notEqual(f1, f2);
    assert.equal(REFRESH_TOKEN_TTL_MS, 7 * 24 * 60 * 60 * 1000);
    assert.equal(MAX_ACTIVE_SESSIONS, 5);
  });

  it("configures HttpOnly, SameSite=Lax, Path=/api/v1/auth cookie defaults and Max-Age=0 clearing", () => {
    const opts = getRefreshCookieBaseOptions();
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.sameSite, "lax");
    assert.equal(opts.path, "/api/v1/auth");
    assert.equal(opts.secure, false);

    let captured;
    clearRefreshTokenCookie({
      append: (headerName, value) => {
        captured = { headerName, value };
      },
    });
    assert.equal(captured.headerName, "Set-Cookie");
    assert.match(captured.value, /^refreshToken=;/);
    assert.match(captured.value, /Path=\/api\/v1\/auth/);
    assert.match(captured.value, /Max-Age=0/);
    assert.match(captured.value, /Expires=Thu, 01 Jan 1970 00:00:00 GMT/);
    assert.match(captured.value, /HttpOnly/);
    assert.match(captured.value, /SameSite=Lax/);
  });

  it("parses Cookie headers safely and rejects duplicate refreshToken cookies", () => {
    const parsed = parseCookieHeader("__proto__=evil; refreshToken=abc%2Bdef; other=1");
    assert.equal(Object.getPrototypeOf(parsed), null);
    assert.equal(parsed.refreshToken, "abc+def");
    assert.equal(parsed.other, "1");

    const token1 = generateRefreshToken();
    const token2 = generateRefreshToken();

    const okState = extractRefreshTokenState({
      get: () => `foo=bar; ${REFRESH_TOKEN_COOKIE_NAME}=${token1}`,
    });
    assert.deepEqual(okState, { status: "ok", token: token1 });

    const dupState = extractRefreshTokenState({
      get: () => `${REFRESH_TOKEN_COOKIE_NAME}=${token1}; ${REFRESH_TOKEN_COOKIE_NAME}=${token2}`,
    });
    assert.deepEqual(dupState, { status: "duplicate", token: null });
    assert.equal(
      extractRefreshTokenFromRequest({
        get: () => `${REFRESH_TOKEN_COOKIE_NAME}=${token1}; ${REFRESH_TOKEN_COOKIE_NAME}=${token2}`,
      }),
      null
    );

    assert.deepEqual(extractRefreshTokenState({ get: () => undefined }), {
      status: "missing",
      token: null,
    });
  });
});

describe("Session and User model schema", () => {
  it("declares unique tokenHash, active-eviction, family, and TTL indexes on Session", () => {
    const indexes = Session.schema.indexes();
    assert.ok(
      indexes.some(([keys, opts]) => keys.tokenHash === 1 && opts.unique === true)
    );
    assert.ok(
      indexes.some(
        ([keys, opts]) =>
          keys.userId === 1 &&
          keys.revokedAt === 1 &&
          keys.createdAt === 1 &&
          keys.tokenHash === 1 &&
          opts.name === "session_user_active_eviction_idx"
      )
    );
    assert.ok(
      indexes.some(
        ([keys, opts]) =>
          keys.userId === 1 &&
          keys.familyId === 1 &&
          opts.name === "session_user_family_idx"
      )
    );
    assert.ok(
      indexes.some(
        ([keys, opts]) =>
          keys.expiresAt === 1 && opts.expireAfterSeconds === 0
      )
    );
  });

  it("removes embedded refreshTokens from User schema and still strips legacy field in toJSON", () => {
    assert.equal(User.schema.path("refreshTokens"), undefined);
    const doc = new User({
      name: "Alice",
      email: "alice@example.com",
      passwordHash: "hash-placeholder",
    });
    const json = doc.toJSON();
    assert.equal("passwordHash" in json, false);
    assert.equal("refreshTokens" in json, false);
  });
});

describe("env fail-closed validation (NODE_ENV, COOKIE_SECURE, TRUST_PROXY)", () => {
  const envPath = path.resolve(__dirname, "../../src/config/env.js");

  it("fails closed when NODE_ENV is missing or invalid", () => {
    const missing = spawnSync(process.execPath, [envPath], {
      env: { JWT_SECRET: crypto.randomBytes(48).toString("base64url") },
      encoding: "utf8",
    });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /NODE_ENV/);

    const invalid = spawnSync(process.execPath, [envPath], {
      env: {
        NODE_ENV: "staging",
        JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
      },
      encoding: "utf8",
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /NODE_ENV/);
  });

  it("rejects COOKIE_SECURE=false when NODE_ENV=production and defaults to true", () => {
    const insecure = spawnSync(process.execPath, [envPath], {
      env: {
        NODE_ENV: "production",
        JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
        COOKIE_SECURE: "false",
      },
      encoding: "utf8",
    });
    assert.equal(insecure.status, 1);
    assert.match(insecure.stderr, /COOKIE_SECURE/);

    const ok = spawnSync(
      process.execPath,
      [
        "-e",
        `const c = require(${JSON.stringify(envPath)}); if (c.cookieSecure !== true) process.exit(2);`,
      ],
      {
        env: {
          NODE_ENV: "production",
          JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
        },
        encoding: "utf8",
      }
    );
    assert.equal(ok.status, 0);
  });

  it("validates TRUST_PROXY as a bounded integer hop count (rejects boolean true)", () => {
    for (const badProxy of ["true", "-1", "11", "1.5", "all"]) {
      const res = spawnSync(process.execPath, [envPath], {
        env: {
          NODE_ENV: "development",
          JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
          TRUST_PROXY: badProxy,
        },
        encoding: "utf8",
      });
      assert.equal(res.status, 1, `Expected TRUST_PROXY=${badProxy} to fail`);
      assert.match(res.stderr, /TRUST_PROXY/);
    }

    const valid = spawnSync(
      process.execPath,
      [
        "-e",
        `const c = require(${JSON.stringify(envPath)}); if (c.trustProxy !== 1) process.exit(2);`,
      ],
      {
        env: {
          NODE_ENV: "production",
          JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
          TRUST_PROXY: "1",
        },
        encoding: "utf8",
      }
    );
    assert.equal(valid.status, 0);
  });
});

describe("csrfProtection middleware", () => {
  const runCsrf = (headers, middleware = verifyCsrfOrigin) => {
    let status;
    let body;
    let nextCalled = false;
    const req = {
      get: (name) => headers[name.toLowerCase()],
    };
    const res = {
      status(s) {
        status = s;
        return res;
      },
      json(b) {
        body = b;
        return res;
      },
    };
    middleware(req, res, () => {
      nextCalled = true;
    });
    return { status, body, nextCalled };
  };

  it("extracts HTTP/HTTPS origins only", () => {
    assert.equal(extractRequestOrigin("http://localhost:5173/auth/refresh"), "http://localhost:5173");
    assert.equal(extractRequestOrigin("https://pantry.example.com"), "https://pantry.example.com");
    assert.equal(extractRequestOrigin("ftp://localhost:5173"), null);
    assert.equal(extractRequestOrigin("not-a-url"), null);
  });

  it("enforces Origin precedence over Referer and rejects mismatches with 403", () => {
    assert.equal(runCsrf({ origin: "http://localhost:5173" }).nextCalled, true);
    assert.equal(runCsrf({ referer: "http://localhost:5173/dashboard" }).nextCalled, true);
    assert.equal(runCsrf({}).nextCalled, true); // Allowed only when NODE_ENV !== production

    // Mismatched Origin MUST NOT be bypassed by a matching Referer
    const badOriginGoodRef = runCsrf({
      origin: "https://evil.example.com",
      referer: "http://localhost:5173/dashboard",
    });
    assert.equal(badOriginGoodRef.status, 403);
    assert.equal(badOriginGoodRef.body.code, "CSRF_ORIGIN_MISMATCH");

    const badReferer = runCsrf({ referer: "https://evil.example.com/attack" });
    assert.equal(badReferer.status, 403);
    assert.equal(badReferer.body.code, "CSRF_ORIGIN_MISMATCH");
  });

  it("rejects missing Origin and Referer when NODE_ENV=production", () => {
    const script = `
      const { verifyCsrfOrigin } = require(${JSON.stringify(path.resolve(__dirname, "../../src/middleware/csrfProtection.js"))});
      let status, body;
      const res = { status(s) { status = s; return res; }, json(b) { body = b; return res; } };
      verifyCsrfOrigin({ get: () => undefined }, res, () => { process.exit(2); });
      if (status !== 403 || body.code !== "CSRF_ORIGIN_REQUIRED") process.exit(3);
    `;
    const result = spawnSync(process.execPath, ["-e", script], {
      env: {
        NODE_ENV: "production",
        JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
        FRONTEND_URL: "https://pantry.example.com",
      },
      encoding: "utf8",
    });
    assert.equal(result.status, 0);
  });
});

describe("password, jwt, validators, RBAC, and production error suppression", () => {
  it("hashes and verifies passwords with Argon2id without trimming", async () => {
    const pw = "  UniquePassphrase!2026  ";
    const hash = await hashPassword(pw);
    assert.match(hash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
    assert.equal(await verifyPassword(pw, hash), true);
    assert.equal(await verifyPassword(pw.trim(), hash), false);
    assert.equal(await verifyPassword("wrong", hash), false);
  });

  it("issues and verifies HS256 access tokens with minimal claims including tokenVersion", async () => {
    const oid = new mongoose.Types.ObjectId();
    const token = await generateAccessToken(oid);
    const decoded = await verifyAccessToken(token);
    assert.equal(decoded.sub, oid.toHexString());
    assert.equal(decoded.tokenUse, "access");
    assert.equal(decoded.tokenVersion, 0);
    assert.equal(decoded.exp - decoded.iat, 900);

    const tokenV3 = await generateAccessToken(oid, 3);
    const decodedV3 = await verifyAccessToken(tokenV3);
    assert.equal(decodedV3.tokenVersion, 3);

    for (const badVersion of [-1, 1.5, "0", null]) {
      await assert.rejects(() => generateAccessToken(oid, badVersion), TypeError);
    }

    const missingVersion = jwtLib.sign({ tokenUse: "access" }, process.env.JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "15m",
      issuer: process.env.JWT_ISSUER,
      audience: process.env.JWT_AUDIENCE,
      subject: oid.toHexString(),
    });
    await assert.rejects(
      () => verifyAccessToken(missingVersion),
      (err) => err.code === "INVALID_ACCESS_TOKEN"
    );

    const negativeVersion = jwtLib.sign(
      { tokenUse: "access", tokenVersion: -1 },
      process.env.JWT_SECRET,
      {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: process.env.JWT_ISSUER,
        audience: process.env.JWT_AUDIENCE,
        subject: oid.toHexString(),
      }
    );
    await assert.rejects(
      () => verifyAccessToken(negativeVersion),
      (err) => err.code === "INVALID_ACCESS_TOKEN"
    );

    const wrongUse = jwtLib.sign(
      { tokenUse: "refresh", tokenVersion: 0 },
      process.env.JWT_SECRET,
      {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: process.env.JWT_ISSUER,
        audience: process.env.JWT_AUDIENCE,
        subject: oid.toHexString(),
      }
    );
    await assert.rejects(
      () => verifyAccessToken(wrongUse),
      (err) => err.code === "INVALID_ACCESS_TOKEN"
    );

    const wrongAlg = jwtLib.sign(
      { tokenUse: "access", tokenVersion: 0 },
      process.env.JWT_SECRET,
      {
        algorithm: "HS384",
        expiresIn: "15m",
        issuer: process.env.JWT_ISSUER,
        audience: process.env.JWT_AUDIENCE,
        subject: oid.toHexString(),
      }
    );
    await assert.rejects(
      () => verifyAccessToken(wrongAlg),
      (err) => err.code === "INVALID_ACCESS_TOKEN"
    );

    const wrongSecret = jwtLib.sign(
      { tokenUse: "access", tokenVersion: 0 },
      "x".repeat(48),
      {
        algorithm: "HS256",
        expiresIn: "15m",
        issuer: process.env.JWT_ISSUER,
        audience: process.env.JWT_AUDIENCE,
        subject: oid.toHexString(),
      }
    );
    await assert.rejects(
      () => verifyAccessToken(wrongSecret),
      (err) => err.code === "INVALID_ACCESS_TOKEN"
    );
  });

  it("validates register, login, profile update, change password, and delete account schemas strictly", () => {
    const reg = registerSchema.safeParse({
      name: "  Alice  ",
      email: "  ALICE@EXAMPLE.COM  ",
      password: "  LongPassword123!  ",
    });
    assert.equal(reg.success, true);
    assert.equal(reg.data.name, "Alice");
    assert.equal(reg.data.email, "alice@example.com");
    assert.equal(reg.data.password, "  LongPassword123!  ");

    assert.equal(registerSchema.safeParse({ name: "A", email: "a@b.com", password: " ".repeat(12) }).success, false);
    assert.equal(registerSchema.safeParse({ name: "A", email: "a@b.com", password: "ValidPassword123", role: "admin" }).success, false);
    assert.equal(loginSchema.safeParse({ email: "a@b.com", password: "short" }).success, true);
    assert.equal(loginSchema.safeParse({ email: "a@b.com", password: "x", extra: true }).success, false);

    // updateProfileSchema
    const prof = updateProfileSchema.safeParse({
      name: "  Chef Alice  ",
      preferences: {
        diet: ["VEGAN", "vegan", " Gluten-Free "],
        cuisines: [" Indian ", "indian"],
        allergies: [" Peanuts ", "PEANUTS"],
        excludedIngredients: [" Cilantro "],
      },
    });
    assert.equal(prof.success, true);
    assert.equal(prof.data.name, "Chef Alice");
    assert.deepEqual(prof.data.preferences.diet, ["vegan", "gluten-free"]);
    assert.deepEqual(prof.data.preferences.cuisines, ["indian"]);
    assert.deepEqual(prof.data.preferences.allergies, ["peanuts"]);
    assert.deepEqual(prof.data.preferences.excludedIngredients, ["cilantro"]);
    assert.equal(updateProfileSchema.safeParse({}).success, false);
    assert.equal(updateProfileSchema.safeParse({ preferences: {} }).success, false);
    assert.equal(updateProfileSchema.safeParse({ name: "Alice", role: "admin" }).success, false);
    assert.equal(updateProfileSchema.safeParse({ email: "new@example.com" }).success, false);
    assert.equal(updateProfileSchema.safeParse({ preferences: { diet: ["keto"] } }).success, false);
    assert.equal(updateProfileSchema.safeParse({ preferences: { allergies: [] } }).success, true);

    // changePasswordSchema
    const cp = changePasswordSchema.safeParse({
      currentPassword: "  OldPassword123!  ",
      newPassword: "  NewPassword123!  ",
    });
    assert.equal(cp.success, true);
    assert.equal(cp.data.currentPassword, "  OldPassword123!  ");
    assert.equal(cp.data.newPassword, "  NewPassword123!  ");
    assert.equal(
      changePasswordSchema.safeParse({
        currentPassword: "SamePassword123!",
        newPassword: "SamePassword123!",
      }).success,
      false
    );
    assert.equal(
      changePasswordSchema.safeParse({
        currentPassword: "OldPassword123!",
        newPassword: "short",
      }).success,
      false
    );
    assert.equal(
      changePasswordSchema.safeParse({
        currentPassword: "OldPassword123!",
        newPassword: "NewPassword123!",
        extra: true,
      }).success,
      false
    );

    // deleteAccountSchema
    assert.equal(deleteAccountSchema.safeParse({ password: "x" }).success, true);
    assert.equal(deleteAccountSchema.safeParse({}).success, false);
    assert.equal(deleteAccountSchema.safeParse({ password: "" }).success, false);
    assert.equal(deleteAccountSchema.safeParse({ password: "x", extra: 1 }).success, false);

    // authPasswordUserLimiter fails closed when req.user is missing
    let ulStatus;
    let ulBody;
    const ulRes = {
      status(s) {
        ulStatus = s;
        return ulRes;
      },
      json(b) {
        ulBody = b;
        return ulRes;
      },
    };
    authPasswordUserLimiter({}, ulRes, () => {
      throw new Error("should not call next");
    });
    assert.equal(ulStatus, 401);
    assert.equal(ulBody.code, "AUTHENTICATION_REQUIRED");
  });

  it("enforces role checks, standardized errors, and production stack suppression", () => {
    assert.throws(() => authorizeRoles("invalid-role"), TypeError);
    assert.equal(typeof createRateLimiter({ windowMs: 1000, limit: 2, message: "limit" }), "function");

    let forwarded;
    notFound({}, {}, (err) => {
      forwarded = err;
    });
    assert.equal(forwarded.statusCode, 404);
    assert.equal(forwarded.code, "ROUTE_NOT_FOUND");

    let status;
    let body;
    const res = {
      headersSent: false,
      status(s) {
        status = s;
        return res;
      },
      json(b) {
        body = b;
        return res;
      },
    };
    errorHandler(forwarded, { method: "GET", originalUrl: "/x" }, res, () => {});
    assert.equal(status, 404);
    assert.equal(body.code, "ROUTE_NOT_FOUND");

    const prodScript = `
      const eh = require(${JSON.stringify(path.resolve(__dirname, "../../src/middleware/errorHandler.js"))});
      console.error = () => {};
      let status, body;
      const res = { headersSent: false, status(s) { status = s; return res; }, json(b) { body = b; return res; } };
      eh(new Error("secret-internal-detail"), { method: "GET", originalUrl: "/boom" }, res, () => {});
      if (status !== 500 || "stack" in body || JSON.stringify(body).includes("secret-internal-detail")) process.exit(2);
    `;
    const prodRes = spawnSync(process.execPath, ["-e", prodScript], {
      env: {
        NODE_ENV: "production",
        JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
      },
      encoding: "utf8",
    });
    assert.equal(prodRes.status, 0);
  });
});
