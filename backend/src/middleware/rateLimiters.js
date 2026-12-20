const { rateLimit } = require("express-rate-limit");

function createRateLimiter({ windowMs, limit, message }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
      success: false,
      message,
      code: "RATE_LIMIT_EXCEEDED",
    },
  });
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

module.exports = {
  createRateLimiter,
  authRegisterLimiter,
  authLoginLimiter,
  authSessionLimiter,
};
