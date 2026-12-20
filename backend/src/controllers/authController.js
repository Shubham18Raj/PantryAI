const User = require("../models/User");
const {
  registerSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  deleteAccountSchema,
} = require("../validators/authValidators");
const { hashPassword, verifyPassword } = require("../utils/password");
const { generateAccessToken } = require("../utils/jwt");
const {
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
  extractRefreshTokenState,
} = require("../utils/refreshToken");
const {
  withUserSessionLock,
  assertLockOwned,
  revokeAllActiveSessions,
  createSession,
  rotateSession,
  rollbackRotation,
  revokeSessionByToken,
} = require("../services/refreshTokenService");
const { deleteAccountAndData } = require("../services/accountCleanupService");

// Precomputed Argon2id digest (m=65536, t=3, p=1) from a discarded random value.
// Used on nonexistent/missing-hash lookups so login timing stays comparable.
const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=1$oqHN23Upy8EH+eA8FbuOFQ$rEnV2yGccbI5J/iMSNMQF/24tGxXaYdFCh18kf1BkIc";

const DEFAULT_PREFERENCES = Object.freeze({
  diet: [],
  cuisines: [],
  allergies: [],
  excludedIngredients: [],
});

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

function sendInvalidCurrentPassword(res) {
  return res.status(401).json({
    success: false,
    message: "Current password is incorrect.",
    code: "INVALID_CURRENT_PASSWORD",
  });
}

function sendAuthenticationFailed(res) {
  return res.status(401).json({
    success: false,
    message: "Authentication failed.",
    code: "AUTHENTICATION_FAILED",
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

function formatProfileUser(user) {
  const prefs = user.preferences || DEFAULT_PREFERENCES;
  return {
    ...formatAuthUser(user),
    preferences: {
      diet: prefs.diet || [],
      cuisines: prefs.cuisines || [],
      allergies: prefs.allergies || [],
      excludedIngredients: prefs.excludedIngredients || [],
    },
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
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
    const accessToken = await generateAccessToken(
      user._id,
      user.tokenVersion ?? 0
    );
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
      .select("name email role accountStatus tokenVersion +passwordHash")
      .lean();

    const hashToVerify =
      user && typeof user.passwordHash === "string" && user.passwordHash.length > 0
        ? user.passwordHash
        : DUMMY_PASSWORD_HASH;

    const isPasswordValid = await verifyPassword(password, hashToVerify);

    if (!user || !isPasswordValid || user.accountStatus !== "active") {
      return sendInvalidCredentials(res);
    }

    const tokenVersion = user.tokenVersion ?? 0;

    // Generate access token BEFORE creating the refresh session so a signing failure
    // never persists an unused session in MongoDB. createSession revalidates both
    // passwordHash and tokenVersion inside the user session lock to close the
    // login/password-change race.
    const accessToken = await generateAccessToken(user._id, tokenVersion);
    const session = await createSession(user._id, undefined, {
      expectedPasswordHash: user.passwordHash,
      expectedTokenVersion: tokenVersion,
    });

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
      accessToken = await generateAccessToken(
        result.userId,
        result.tokenVersion
      );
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
      return sendAuthenticationFailed(res);
    }

    return res.status(200).json({
      success: true,
      message: "Profile retrieved successfully.",
      data: {
        user: formatProfileUser(user),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function updateMe(req, res, next) {
  try {
    const validated = updateProfileSchema.parse(req.body);

    // Dot-path $set preserves omitted preferences fields (never wipes allergies)
    const updateFields = {};
    if (validated.name !== undefined) {
      updateFields.name = validated.name;
    }
    if (validated.preferences) {
      for (const field of [
        "diet",
        "cuisines",
        "allergies",
        "excludedIngredients",
      ]) {
        if (validated.preferences[field] !== undefined) {
          updateFields[`preferences.${field}`] = validated.preferences[field];
        }
      }
    }

    const updatedUser = await User.findOneAndUpdate(
      { _id: req.user.id, accountStatus: "active" },
      { $set: updateFields },
      { returnDocument: "after", runValidators: true }
    )
      .select("name email role accountStatus preferences createdAt updatedAt")
      .lean();

    if (!updatedUser) {
      return sendAuthenticationFailed(res);
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      data: {
        user: formatProfileUser(updatedUser),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function changePassword(req, res, next) {
  let sessionsRevoked = false;

  try {
    const { currentPassword, newPassword } = changePasswordSchema.parse(
      req.body
    );

    const user = await User.findById(req.user.id)
      .select("accountStatus tokenVersion +passwordHash")
      .lean();

    if (!user || user.accountStatus !== "active") {
      return sendAuthenticationFailed(res);
    }

    const isCurrentValid = await verifyPassword(
      currentPassword,
      user.passwordHash
    );
    if (!isCurrentValid) {
      return sendInvalidCurrentPassword(res);
    }

    const newPasswordHash = await hashPassword(newPassword);

    const outcome = await withUserSessionLock(req.user.id, async (lock) => {
      const now = new Date();

      await assertLockOwned(lock);

      const latest = await User.findById(req.user.id)
        .select("accountStatus tokenVersion +passwordHash")
        .lean();

      if (!latest || latest.accountStatus !== "active") {
        return { status: "inactive" };
      }

      if (latest.passwordHash !== user.passwordHash) {
        return { status: "hash_changed" };
      }

      // Mandatory ordering: revoke all active sessions BEFORE updating passwordHash
      // and incrementing tokenVersion. Never restore revoked sessions on failure.
      await revokeAllActiveSessions(
        req.user.id,
        now,
        "password_changed",
        lock
      );
      sessionsRevoked = true;

      await assertLockOwned(lock);

      const updated = await User.updateOne(
        {
          _id: req.user.id,
          accountStatus: "active",
          passwordHash: user.passwordHash,
        },
        {
          $set: { passwordHash: newPasswordHash },
          $inc: { tokenVersion: 1 },
        }
      );

      if (updated.modifiedCount !== 1) {
        return { status: "update_failed" };
      }

      return { status: "updated" };
    });

    if (outcome.status === "inactive") {
      return sendAuthenticationFailed(res);
    }

    if (outcome.status === "hash_changed") {
      return sendInvalidCurrentPassword(res);
    }

    if (outcome.status === "update_failed") {
      clearRefreshTokenCookie(res);
      return sendInvalidCurrentPassword(res);
    }

    clearRefreshTokenCookie(res);

    return res.status(200).json({
      success: true,
      message: "Password changed successfully. Please sign in again.",
      data: {},
    });
  } catch (error) {
    if (sessionsRevoked) {
      // Sessions are already revoked and must NOT be restored; clear the dead cookie
      clearRefreshTokenCookie(res);
    }
    return next(error);
  }
}

async function deleteAccount(req, res, next) {
  try {
    const { password } = deleteAccountSchema.parse(req.body);

    const user = await User.findById(req.user.id)
      .select("accountStatus +passwordHash")
      .lean();

    if (!user || user.accountStatus !== "active") {
      return sendAuthenticationFailed(res);
    }

    const isPasswordValid = await verifyPassword(password, user.passwordHash);
    if (!isPasswordValid) {
      return sendInvalidCredentials(res);
    }

    const result = await deleteAccountAndData(req.user.id, user.passwordHash);
    if (result.status !== "deleted") {
      return sendInvalidCredentials(res);
    }

    clearRefreshTokenCookie(res);

    return res.status(200).json({
      success: true,
      message: "Account deleted successfully.",
      data: {
        deleted: true,
      },
    });
  } catch (error) {
    if (error && error.deletionLocked) {
      clearRefreshTokenCookie(res);
    }
    return next(error);
  }
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  getMe,
  updateMe,
  changePassword,
  deleteAccount,
};
