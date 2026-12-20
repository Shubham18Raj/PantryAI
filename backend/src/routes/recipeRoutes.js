const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  listRecipes,
  searchRecipes,
  recommendRecipes,
  getRecipeById,
  getRecipeAvailability,
} = require("../controllers/recipeController");

const router = express.Router();

// Register literal paths before /:id so /search and /recommend are never captured as an ID param
router.get("/search", searchRecipes);
router.get("/recommend", authenticate, recommendRecipes);
router.get("/", listRecipes);
router.get("/:id/availability", authenticate, getRecipeAvailability);
router.get("/:id", getRecipeById);

module.exports = router;
