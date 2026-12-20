const config = require("../config/env");

function extractRequestOrigin(headerValue) {
  if (typeof headerValue !== "string" || headerValue.trim().length === 0) {
    return null;
  }

  try {
    const parsed = new URL(headerValue);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

function verifyCsrfOrigin(req, res, next) {
  const originHeader = req.get("origin");
  const refererHeader = req.get("referer");

  if (originHeader !== undefined) {
    const requestOrigin = extractRequestOrigin(originHeader);
    if (requestOrigin !== config.frontendUrl) {
      return res.status(403).json({
        success: false,
        message: "Cross-site request rejected.",
        code: "CSRF_ORIGIN_MISMATCH",
      });
    }

    return next();
  }

  if (refererHeader !== undefined) {
    const requestOrigin = extractRequestOrigin(refererHeader);
    if (requestOrigin !== config.frontendUrl) {
      return res.status(403).json({
        success: false,
        message: "Cross-site request rejected.",
        code: "CSRF_ORIGIN_MISMATCH",
      });
    }

    return next();
  }

  // Non-browser test/API clients omit Origin and Referer; permit only outside production
  if (!config.isProduction) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: "Origin header is required for this request.",
    code: "CSRF_ORIGIN_REQUIRED",
  });
}

module.exports = {
  verifyCsrfOrigin,
  extractRequestOrigin,
};
