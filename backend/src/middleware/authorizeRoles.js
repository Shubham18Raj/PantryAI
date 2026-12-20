const User = require("../models/User");

const VALID_ROLES = new Set(User.schema.path("role").enumValues);

function authorizeRoles(...allowedRoles) {
  if (allowedRoles.length === 0) {
    throw new TypeError("authorizeRoles requires at least one allowed role.");
  }

  for (const role of allowedRoles) {
    if (typeof role !== "string" || !VALID_ROLES.has(role)) {
      throw new TypeError("authorizeRoles received an invalid role.");
    }
  }

  const allowedRoleSet = new Set(allowedRoles);

  return function roleAuthorization(req, res, next) {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
        code: "AUTHENTICATION_REQUIRED",
      });
    }

    if (
      typeof req.user.role !== "string" ||
      !allowedRoleSet.has(req.user.role)
    ) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
        code: "FORBIDDEN",
      });
    }

    return next();
  };
}

module.exports = {
  authorizeRoles,
};
