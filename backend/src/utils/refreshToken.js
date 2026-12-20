const crypto = require("node:crypto");
const config = require("../config/env");

const REFRESH_TOKEN_COOKIE_NAME = "refreshToken";
const REFRESH_TOKEN_BYTE_LENGTH = 32; // 256 bits of CSPRNG entropy
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_ACTIVE_SESSIONS = 5;
const REFRESH_TOKEN_FORMAT_REGEX = /^[A-Za-z0-9_-]{43}$/;

function generateRefreshToken() {
  return crypto.randomBytes(REFRESH_TOKEN_BYTE_LENGTH).toString("base64url");
}

function generateSessionFamilyId() {
  return crypto.randomUUID();
}

function isValidRefreshTokenFormat(token) {
  return typeof token === "string" && REFRESH_TOKEN_FORMAT_REGEX.test(token);
}

function hashRefreshToken(token) {
  if (!isValidRefreshTokenFormat(token)) {
    throw new TypeError("Invalid refresh token format.");
  }

  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function getRefreshCookieBaseOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/api/v1/auth",
  };
}

function setRefreshTokenCookie(res, token) {
  res.cookie(REFRESH_TOKEN_COOKIE_NAME, token, {
    ...getRefreshCookieBaseOptions(),
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

function clearRefreshTokenCookie(res) {
  // Emit both Max-Age=0 and epoch Expires explicitly because Express res.cookie()
  // overwrites options.expires with Date.now() + maxAge when maxAge is set.
  const { secure, sameSite, path } = getRefreshCookieBaseOptions();
  const sameSiteValue =
    sameSite.charAt(0).toUpperCase() + sameSite.slice(1).toLowerCase();
  const parts = [
    `${REFRESH_TOKEN_COOKIE_NAME}=`,
    `Path=${path}`,
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    `SameSite=${sameSiteValue}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  res.append("Set-Cookie", parts.join("; "));
}

function parseCookieHeaderWithMeta(cookieHeader) {
  const cookies = Object.create(null);
  const duplicates = new Set();

  if (typeof cookieHeader !== "string" || cookieHeader.length === 0) {
    return { cookies, duplicates };
  }

  const pairs = cookieHeader.split(";");

  for (const pair of pairs) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const rawName = pair.slice(0, separatorIndex).trim();
    const rawValue = pair.slice(separatorIndex + 1).trim();
    if (rawName.length === 0) {
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(cookies, rawName)) {
      duplicates.add(rawName);
      continue;
    }

    try {
      cookies[rawName] = decodeURIComponent(rawValue);
    } catch {
      cookies[rawName] = rawValue;
    }
  }

  return { cookies, duplicates };
}

function parseCookieHeader(cookieHeader) {
  return parseCookieHeaderWithMeta(cookieHeader).cookies;
}

function extractRefreshTokenState(req) {
  const cookieHeader =
    typeof req.get === "function"
      ? req.get("cookie")
      : req.headers && req.headers.cookie;

  const { cookies, duplicates } = parseCookieHeaderWithMeta(cookieHeader);

  if (duplicates.has(REFRESH_TOKEN_COOKIE_NAME)) {
    return { status: "duplicate", token: null };
  }

  const token = cookies[REFRESH_TOKEN_COOKIE_NAME];
  if (typeof token !== "string" || token.length === 0) {
    return { status: "missing", token: null };
  }

  return { status: "ok", token };
}

function extractRefreshTokenFromRequest(req) {
  const state = extractRefreshTokenState(req);
  return state.status === "ok" ? state.token : null;
}

module.exports = {
  REFRESH_TOKEN_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  MAX_ACTIVE_SESSIONS,
  generateRefreshToken,
  generateSessionFamilyId,
  isValidRefreshTokenFormat,
  hashRefreshToken,
  getRefreshCookieBaseOptions,
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
  parseCookieHeader,
  parseCookieHeaderWithMeta,
  extractRefreshTokenState,
  extractRefreshTokenFromRequest,
};
