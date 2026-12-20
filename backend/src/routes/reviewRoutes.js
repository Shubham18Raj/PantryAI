const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const { createRateLimiter } = require("../middleware/rateLimiters");
const {
  listRecipeReviews,
  getMyReview,
  createReview,
  updateReview,
  deleteReview,
} = require("../controllers/reviewController");

const router = express.Router();

const reviewWriteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 30, // Max 30 review write requests per authenticated user per window
  message: "Too many review requests, please try again later.",
  keyGenerator: (req) => req.user.id,
});

// Register specific /recipe/:recipeId paths before /:id
router.get("/recipe/:recipeId/me", authenticate, getMyReview);
router.get("/recipe/:recipeId", listRecipeReviews);
router.post("/recipe/:recipeId", authenticate, reviewWriteLimiter, createReview);
router.patch("/:id", authenticate, reviewWriteLimiter, updateReview);
router.delete("/:id", authenticate, reviewWriteLimiter, deleteReview);

module.exports = router;
