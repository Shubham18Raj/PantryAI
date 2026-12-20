const express = require("express");
const {
  listRecipes,
  searchRecipes,
  getRecipeById,
} = require("../controllers/recipeController");

const router = express.Router();

// Register literal paths before /:id so /search is never captured as an ID param
router.get("/search", searchRecipes);
router.get("/", listRecipes);
router.get("/:id", getRecipeById);

module.exports = router;
