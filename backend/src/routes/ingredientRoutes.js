const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  listIngredients,
  searchIngredients,
  getIngredientById,
  getIngredientSubstitutions,
} = require("../controllers/ingredientController");

const router = express.Router();

// Register literal paths before /:id so /search is never captured as an ID param
router.get("/search", searchIngredients);
router.get("/", listIngredients);
router.get("/:id/substitutions", authenticate, getIngredientSubstitutions);
router.get("/:id", getIngredientById);

module.exports = router;
