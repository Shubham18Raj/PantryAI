const { verifyAccessToken } = require("../utils/jwt");
const User = require("../models/User");

const BEARER_PREFIX = "Bearer ";

function sendUnauthorized(res, message, code) {
  return res.status(401).json({
    success: false,
    message,
    code,
  });
}

function extractBearerToken(req) {
  const authHeader = req.get("authorization");
  if (typeof authHeader !== "string" || !authHeader.startsWith(BEARER_PREFIX)) {
    return null;
  }

  const token = authHeader.slice(BEARER_PREFIX.length);
  if (token.length === 0 || /\s/.test(token)) {
    return null;
  }

  return token;
}

async function authenticate(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) {
    return sendUnauthorized(
      res,
      "Authentication required.",
      "AUTHENTICATION_REQUIRED"
    );
  }

  let decoded;
  try {
    decoded = await verifyAccessToken(token);
  } catch (error) {
    if (error && error.statusCode === 401 && typeof error.code === "string") {
      return sendUnauthorized(res, error.message, error.code);
    }

    return next(error);
  }

  try {
    const user = await User.findById(decoded.sub)
      .select("name email role accountStatus tokenVersion")
      .lean();

    const currentTokenVersion = user ? (user.tokenVersion ?? 0) : null;

    if (
      !user ||
      user.accountStatus !== "active" ||
      decoded.tokenVersion !== currentTokenVersion
    ) {
      return sendUnauthorized(
        res,
        "Authentication failed.",
        "AUTHENTICATION_FAILED"
      );
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  authenticate,
};
