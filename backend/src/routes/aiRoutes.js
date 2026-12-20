const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const { createRateLimiter } = require("../middleware/rateLimiters");
const { getStatus, chat } = require("../controllers/aiController");

const router = express.Router();

const aiChatLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20, // Max 20 AI chat requests per authenticated user per window
  message: "Too many AI chat requests, please try again later.",
  keyGenerator: (req) => req.user.id,
});

// All AI endpoints require authentication
router.use(authenticate);

router.get("/status", getStatus);
router.post("/chat", aiChatLimiter, chat);

module.exports = router;
