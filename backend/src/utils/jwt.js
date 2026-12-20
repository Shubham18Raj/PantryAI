const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const config = require("../config/env");

const ACCESS_TOKEN_ALGORITHM = "HS256";
const ACCESS_TOKEN_EXPIRES_IN = "15m";
const ACCESS_TOKEN_USE = "access";
const OBJECT_ID_HEX_REGEX = /^[a-f0-9]{24}$/i;

function createTokenError(message, code, statusCode = 401) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function isValidTokenVersion(tokenVersion) {
  return Number.isInteger(tokenVersion) && tokenVersion >= 0;
}

function normalizeUserId(userId) {
  if (typeof userId === "string") {
    const trimmed = userId.trim();
    return OBJECT_ID_HEX_REGEX.test(trimmed) ? trimmed : null;
  }

  if (userId instanceof mongoose.Types.ObjectId) {
    return userId.toHexString();
  }

  return null;
}

function generateAccessToken(userId, tokenVersion = 0) {
  return new Promise((resolve, reject) => {
    const subject = normalizeUserId(userId);
    if (!subject) {
      return reject(
        new TypeError("A valid user ID is required to generate an access token.")
      );
    }

    if (!isValidTokenVersion(tokenVersion)) {
      return reject(
        new TypeError(
          "A valid non-negative integer tokenVersion is required to generate an access token."
        )
      );
    }

    jwt.sign(
      { tokenUse: ACCESS_TOKEN_USE, tokenVersion },
      config.jwtSecret,
      {
        algorithm: ACCESS_TOKEN_ALGORITHM,
        expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        subject,
      },
      (error, token) => {
        if (error) {
          return reject(
            createTokenError(
              "Failed to generate access token.",
              "TOKEN_GENERATION_FAILED",
              500
            )
          );
        }

        return resolve(token);
      }
    );
  });
}

function verifyAccessToken(token) {
  return new Promise((resolve, reject) => {
    if (typeof token !== "string" || token.trim().length === 0) {
      return reject(
        createTokenError("Invalid access token.", "INVALID_ACCESS_TOKEN", 401)
      );
    }

    jwt.verify(
      token,
      config.jwtSecret,
      {
        algorithms: [ACCESS_TOKEN_ALGORITHM],
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
      },
      (error, decoded) => {
        if (error) {
          if (error.name === "TokenExpiredError") {
            return reject(
              createTokenError(
                "Access token has expired.",
                "ACCESS_TOKEN_EXPIRED",
                401
              )
            );
          }

          return reject(
            createTokenError(
              "Invalid access token.",
              "INVALID_ACCESS_TOKEN",
              401
            )
          );
        }

        if (
          !decoded ||
          typeof decoded !== "object" ||
          decoded.tokenUse !== ACCESS_TOKEN_USE ||
          typeof decoded.sub !== "string" ||
          !OBJECT_ID_HEX_REGEX.test(decoded.sub) ||
          !isValidTokenVersion(decoded.tokenVersion)
        ) {
          return reject(
            createTokenError(
              "Invalid access token.",
              "INVALID_ACCESS_TOKEN",
              401
            )
          );
        }

        return resolve(decoded);
      }
    );
  });
}

module.exports = {
  generateAccessToken,
  verifyAccessToken,
};
