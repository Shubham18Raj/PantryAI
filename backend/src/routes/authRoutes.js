const express = require("express");
const {
  register,
  login,
  refresh,
  logout,
  getMe,
} = require("../controllers/authController");
const { authenticate } = require("../middleware/authMiddleware");
const { verifyCsrfOrigin } = require("../middleware/csrfProtection");
const {
  authRegisterLimiter,
  authLoginLimiter,
  authSessionLimiter,
} = require("../middleware/rateLimiters");

const router = express.Router();

router.post("/register", authRegisterLimiter, register);
router.post("/login", authLoginLimiter, login);
router.post("/refresh", authSessionLimiter, verifyCsrfOrigin, refresh);
router.post("/logout", authSessionLimiter, verifyCsrfOrigin, logout);
router.get("/me", authenticate, getMe);

module.exports = router;
