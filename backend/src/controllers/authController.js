const User = require("../models/User");
const { registerSchema, loginSchema } = require("../validators/authValidators");
const { hashPassword, verifyPassword } = require("../utils/password");
const { generateAccessToken } = require("../utils/jwt");
const {
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
  extractRefreshTokenState,
} = require("../utils/refreshToken");
const {
  createSession,
  rotateSession,
  rollbackRotation,
  revokeSessionByToken,
} = require("../services/refreshTokenService");

// Precomputed Argon2id digest (m=65536, t=3, p=1) from a discarded random value.
// Used on nonexistent/missing-hash lookups so login timing stays comparable.
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=1$oqHN23Upy8EH+eA8FbuOFQ$rEnV2yGccbI5J/iMSNMQF/24tGxXaYdFCh18kf1BkIc";

function sendEmailExists(res) {
  return res.status(409).json({
    success: false,
    message: "An account with this email already exists.",
    code: "EMAIL_ALREADY_EXISTS",
  });
}

function sendInvalidCredentials(res) {
  return res.status(401).json({
    success: false,
    message: "Invalid email or password.",
    code: "INVALID_CREDENTIALS",
  });
}

function sendRefreshError(res, message, code) {
  clearRefreshTokenCookie(res);
  return res.status(401).json({
    success: false,
    message,
    code,
  });
}

function formatAuthUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

async function register(req, res, next) {
  try {
    const { name, email, password } = registerSchema.parse(req.body);

    const existingUser = await User.findOne({ email }).select("_id").lean();
    if (existingUser) {
      return sendEmailExists(res);
    }

    const passwordHash = await hashPassword(password);

    const user = await User.create({
      name,
      email,
      passwordHash,
    });

    // Generate access token BEFORE creating the refresh session so a signing failure
    // never persists an unused session in MongoDB.
    const accessToken = await generateAccessToken(user._id);
    const session = await createSession(user._id);

    setRefreshTokenCookie(res, session.token);

    return res.status(201).json({
      success: true,
      message: "Account created successfully.",
      data: {
        user: formatAuthUser(user),
        accessToken,
      },
    });
  } catch (error) {
    if (error && error.code === 11000) {
      return sendEmailExists(res);
    }

    return next(error);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await User.findOne({ email })
      .select("name email role accountStatus +passwordHash")
      .lean();

    const hashToVerify =
      user && typeof user.passwordHash === "string" && user.passwordHash.length > 0
        ? user.passwordHash
        : DUMMY_PASSWORD_HASH;

    const isPasswordValid = await verifyPassword(password, hashToVerify);

    if (!user || !isPasswordValid || user.accountStatus !== "active") {
      return sendInvalidCredentials(res);
    }

    // Generate access token BEFORE creating the refresh session so a signing failure
    // never persists an unused session in MongoDB.
    const accessToken = await generateAccessToken(user._id);
    const session = await createSession(user._id);

    setRefreshTokenCookie(res, session.token);

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      data: {
        user: formatAuthUser(user),
        accessToken,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function refresh(req, res, next) {
  try {
    const cookieState = extractRefreshTokenState(req);
    if (cookieState.status === "duplicate") {
      return sendRefreshError(
        res,
        "Invalid refresh token.",
        "INVALID_REFRESH_TOKEN"
      );
    }

    if (cookieState.status === "missing") {
      return sendRefreshError(
        res,
        "Refresh token is required.",
        "REFRESH_TOKEN_REQUIRED"
      );
    }

    const result = await rotateSession(cookieState.token);

    if (result.status === "reused") {
      return sendRefreshError(
        res,
        "Refresh token reuse detected. All sessions have been revoked.",
        "TOKEN_REUSE_DETECTED"
      );
    }

    if (result.status === "expired") {
      return sendRefreshError(
        res,
        "Refresh token has expired.",
        "REFRESH_TOKEN_EXPIRED"
      );
    }

    if (result.status !== "rotated") {
      return sendRefreshError(
        res,
        "Invalid refresh token.",
        "INVALID_REFRESH_TOKEN"
      );
    }

    let accessToken;
    try {
      accessToken = await generateAccessToken(result.userId);
    } catch (error) {
      let rollbackOutcome = { rolledBack: false, reason: "rollback_error" };
      try {
        rollbackOutcome = await rollbackRotation({
          userId: result.userId,
          parentSessionId: result.parentSessionId,
          childSessionId: result.sessionId,
          childTokenHash: result.tokenHash,
        });
      } catch (rollbackError) {
        console.error(
          "[Auth] Refresh rollback error after access-token failure:",
          rollbackError && rollbackError.code
            ? rollbackError.code
            : rollbackError && rollbackError.name
        );
      }

      if (!rollbackOutcome.rolledBack) {
        console.error(
          `[Auth] Refresh rollback was not applied (reason: ${rollbackOutcome.reason}).`
        );

        if (
          rollbackOutcome.reason === "child_changed" ||
          rollbackOutcome.reason === "parent_changed" ||
          rollbackOutcome.reason === "inactive_user"
        ) {
          clearRefreshTokenCookie(res);
          const sessionError = new Error("Invalid refresh token.");
          sessionError.statusCode = 401;
          sessionError.code = "INVALID_REFRESH_TOKEN";
          return next(sessionError);
        }

        const rollbackError = new Error(
          "Unable to complete token refresh. Please try again."
        );
        rollbackError.statusCode = 503;
        rollbackError.code = "REFRESH_ROLLBACK_FAILED";
        return next(rollbackError);
      }

      return next(error);
    }

    setRefreshTokenCookie(res, result.token);

    return res.status(200).json({
      success: true,
      message: "Access token refreshed successfully.",
      data: {
        accessToken,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const cookieState = extractRefreshTokenState(req);
    if (cookieState.status === "duplicate") {
      clearRefreshTokenCookie(res);
      return res.status(400).json({
        success: false,
        message: "Duplicate refresh token cookies are not allowed.",
        code: "INVALID_REFRESH_COOKIE",
      });
    }

    if (cookieState.status === "ok") {
      await revokeSessionByToken(cookieState.token);
    }

    clearRefreshTokenCookie(res);

    return res.status(200).json({
      success: true,
      message: "Logged out successfully.",
      data: {},
    });
  } catch (error) {
    // Do NOT clear the refresh cookie on server/database errors so the client
    // retains its cookie and can safely retry logout once the outage clears.
    return next(error);
  }
}

async function getMe(req, res, next) {
  try {
    const user = await User.findById(req.user.id)
      .select("name email role accountStatus preferences createdAt updatedAt")
      .lean();

    if (!user || user.accountStatus !== "active") {
      return res.status(401).json({
        success: false,
        message: "Authentication failed.",
        code: "AUTHENTICATION_FAILED",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profile retrieved successfully.",
      data: {
        user: {
          ...formatAuthUser(user),
          preferences: user.preferences || {
            diet: [],
            cuisines: [],
            allergies: [],
            excludedIngredients: [],
          },
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
      },
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  getMe,
};