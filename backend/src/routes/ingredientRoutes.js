const express = require("express");
const {
  listIngredients,
  searchIngredients,
  getIngredientById,
} = require("../controllers/ingredientController");

const router = express.Router();

// Register literal paths before /:id so /search is never captured as an ID param
router.get("/search", searchIngredients);
router.get("/", listIngredients);
router.get("/:id", getIngredientById);

module.exports = router;
