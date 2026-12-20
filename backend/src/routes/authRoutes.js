const express = require("express");
const {
  register,
  login,
  refresh,
  logout,
  getMe,
  updateMe,
  changePassword,
  deleteAccount,
} = require("../controllers/authController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrfOrigin } = require("../middleware/csrfProtection");
const {
  authRegisterLimiter,
  authLoginLimiter,
  authSessionLimiter,
  authPasswordIpLimiter,
  authPasswordUserLimiter,
} = require("../middleware/rateLimiters");

const router = express.Router();

router.post("/register", authRegisterLimiter, register);
router.post("/login", authLoginLimiter, login);
router.post("/refresh", authSessionLimiter, verifyCsrfOrigin, refresh);
router.post("/logout", authSessionLimiter, verifyCsrfOrigin, logout);
router.get("/me", authenticate, getMe);
router.put("/me", authenticate, updateMe);
router.patch(
  "/password",
  authenticate,
  authPasswordIpLimiter,
  authPasswordUserLimiter,
  changePassword
);
router.delete(
  "/me",
  authenticate,
  authPasswordIpLimiter,
  authPasswordUserLimiter,
  deleteAccount
);

module.exports = router;
