const { rateLimit, ipKeyGenerator } = require("express-rate-limit");

function createRateLimiter({ windowMs, limit, message, keyGenerator }) {
  const options = {
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      message,
      code: "RATE_LIMIT_EXCEEDED",
    },
  };

  if (keyGenerator) {
    options.keyGenerator = keyGenerator;
  }

  return rateLimit(options);
}

// Separate limiters so failed logins cannot block registrations (and vice versa)
const authRegisterLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10, // Max 10 registration attempts per IP per window
  message: "Too many registration attempts, please try again later.",
});

const authLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10, // Max 10 login attempts per IP per window
  message: "Too many login attempts, please try again later.",
});

// Separate limiter for cookie-based session endpoints (/refresh, /logout)
const authSessionLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 30, // Max 30 session requests per IP per window
  message: "Too many session requests, please try again later.",
});

// Password-confirmation limiters (run AFTER authenticate on PATCH /password and DELETE /me)
const authPasswordIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20, // Max 20 password-confirmation requests per IP per window
  message: "Too many password verification attempts, please try again later.",
  keyGenerator: (req) => ipKeyGenerator(req.ip),
});

function authPasswordUserLimiter(req, res, next) {
  if (!req.user || typeof req.user.id !== "string" || req.user.id.length === 0) {
    return res.status(401).json({
      success: false,
      message: "Authentication required.",
      code: "AUTHENTICATION_REQUIRED",
    });
  }

  return passwordUserRateLimiter(req, res, next);
}

const passwordUserRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10, // Max 10 password-confirmation attempts per authenticated account per window
  message: "Too many password verification attempts, please try again later.",
  keyGenerator: (req) => req.user.id,
});

module.exports = {
  createRateLimiter,
  authRegisterLimiter,
  authLoginLimiter,
  authSessionLimiter,
  authPasswordIpLimiter,
  authPasswordUserLimiter,
};
